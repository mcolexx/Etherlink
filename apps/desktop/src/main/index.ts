import fs from "node:fs/promises";
import path from "node:path";
import { DEFAULT_TRANSFER_PORT } from "@etherlink/protocol";
import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, session, shell } from "electron";
import {
  type DiagnosticsResult,
  emptyPayloadSchema,
  IPC_CHANNELS,
  offerRespondSchema,
  pairingRespondSchema,
  parsePayload,
  pickSchema,
  scanPathSchema,
  selectPeerSchema,
  sendBeginSchema,
  settingsUpdateSchema,
  trustSetAutoAcceptSchema,
} from "../shared/ipc.js";
import { AppController } from "./controller.js";
import { DesktopSettingsStore } from "./settings.js";
import { electronSleepInhibitor } from "./sleep.js";

const SMOKE = process.env.ETHERLINK_SMOKE_TEST === "1";

let mainWindow: BrowserWindow | null = null;
let controller: AppController | null = null;
let disposing = false;
let smokeTimer: NodeJS.Timeout | null = null;

function dataDirFor(): string {
  const override = process.env.ETHERLINK_DATA_DIR;
  if (override && override.trim().length > 0) return path.resolve(override);
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    return path.join(process.env.LOCALAPPDATA, "EtherLink");
  }
  return path.join(app.getPath("userData"), "EtherLink");
}

function defaultReceiveDir(): string {
  const override = process.env.ETHERLINK_RECEIVE_DIR;
  if (override && override.trim().length > 0) return path.resolve(override);
  return path.join(app.getPath("downloads"), "EtherLink");
}

function portFor(): number {
  const raw = process.env.ETHERLINK_PORT;
  if (!raw) return DEFAULT_TRANSFER_PORT;
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 && value <= 65535 ? value : DEFAULT_TRANSFER_PORT;
}

function applyLaunchAtLogin(enabled: boolean): void {
  try {
    app.setLoginItemSettings({
      openAtLogin: enabled,
      path: process.execPath,
      args: app.isPackaged ? [] : [app.getAppPath()],
    });
  } catch (err) {
    console.error(`[etherlink] could not set launch at login: ${String(err)}`);
  }
}

function notifyUser(title: string, body: string): void {
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()) return;
  if (!Notification.isSupported()) return;
  try {
    new Notification({ title, body }).show();
  } catch {
    // notifications are best effort
  }
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1100,
    height: 780,
    minWidth: 960,
    minHeight: 660,
    show: false,
    backgroundColor: "#f2f3f5",
    title: "EtherLink",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });

  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event, url) => {
    if (url !== win.webContents.getURL()) event.preventDefault();
  });
  win.webContents.on("will-attach-webview", (event) => event.preventDefault());

  win.once("ready-to-show", () => {
    if (!SMOKE) win.show();
  });
  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });

  void win.loadFile(path.join(__dirname, "../renderer/index.html"));
  return win;
}

function registerIpc(appController: AppController): void {
  const handle = <T>(
    channel: string,
    schema: { safeParse: (value: unknown) => { success: boolean } } | null,
    handler: (input: T) => unknown,
  ): void => {
    ipcMain.handle(channel, async (event, raw: unknown) => {
      if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
        throw new Error("Request rejected: unknown sender");
      }
      const input = schema
        ? parsePayload(schema as Parameters<typeof parsePayload>[0], raw)
        : ({} as T);
      return handler(input as T);
    });
  };

  handle(IPC_CHANNELS.getState, emptyPayloadSchema, () => appController.getSnapshot());
  handle(IPC_CHANNELS.selectPeer, selectPeerSchema, (input) =>
    appController.selectPeer((input as { deviceId: string }).deviceId),
  );
  handle(IPC_CHANNELS.pick, pickSchema, async (input) => {
    const kind = (input as { kind: "file" | "folder" }).kind;
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: kind === "folder" ? "Choose a folder to send" : "Choose a file to send",
      properties: kind === "folder" ? ["openDirectory"] : ["openFile"],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return appController.scanPath(result.filePaths[0]!);
  });
  handle(IPC_CHANNELS.chooseFolder, emptyPayloadSchema, async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: "Choose the receive folder",
      properties: ["openDirectory", "createDirectory"],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0]!;
  });
  handle(IPC_CHANNELS.scanPath, scanPathSchema, (input) =>
    appController.scanPath((input as { path: string }).path),
  );
  handle(IPC_CHANNELS.sendBegin, sendBeginSchema, (input) =>
    appController.sendBegin((input as { planId: string }).planId),
  );
  handle(IPC_CHANNELS.cancelTransfer, emptyPayloadSchema, async () => {
    await appController.cancelTransfer();
  });
  handle(IPC_CHANNELS.offerRespond, offerRespondSchema, (input) => {
    const value = input as { sessionId: string; decision: "accept" | "decline" | "always_accept" };
    appController.offerRespond(value.sessionId, value.decision);
  });
  handle(IPC_CHANNELS.pairingRespond, pairingRespondSchema, (input) => {
    const value = input as { requestId: string; confirm: boolean };
    appController.pairingRespond(value.requestId, value.confirm);
  });
  handle(IPC_CHANNELS.settingsUpdate, settingsUpdateSchema, (input) =>
    appController.updateSettings(input as Parameters<AppController["updateSettings"]>[0]),
  );
  handle(IPC_CHANNELS.trustSetAutoAccept, trustSetAutoAcceptSchema, (input) => {
    const value = input as { deviceId: string; autoAccept: boolean };
    return appController.setTrustAutoAccept(value.deviceId, value.autoAccept);
  });
  handle(IPC_CHANNELS.revealCompleted, emptyPayloadSchema, () => {
    const target = appController.getRevealPath();
    if (target) shell.showItemInFolder(target);
  });
  handle(
    IPC_CHANNELS.exportDiagnostics,
    emptyPayloadSchema,
    async (): Promise<DiagnosticsResult> => {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const result = await dialog.showSaveDialog(mainWindow!, {
        title: "Export EtherLink diagnostics",
        defaultPath: path.join(app.getPath("documents"), `etherlink-diagnostics-${stamp}.json`),
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (result.canceled || !result.filePath) return { saved: false, path: null };
      await fs.writeFile(
        result.filePath,
        JSON.stringify(appController.diagnostics(), null, 2),
        "utf8",
      );
      return { saved: true, path: result.filePath };
    },
  );
  handle(IPC_CHANNELS.clearResult, emptyPayloadSchema, () => appController.clearResult());
}

async function startup(): Promise<void> {
  app.setAppUserModelId("com.etherlink.desktop");
  try {
    session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
      callback(false);
    });
    session.defaultSession.setPermissionCheckHandler(() => false);
  } catch {
    // permissions are denied by default in this app
  }

  const dataDir = dataDirFor();
  const defaults = {
    receiveDir: defaultReceiveDir(),
    launchAtLogin: false,
    renameInvalid: false,
  };
  const settingsStore = await DesktopSettingsStore.open(dataDir, defaults);
  const envReceive = process.env.ETHERLINK_RECEIVE_DIR;
  if (
    envReceive &&
    envReceive.trim().length > 0 &&
    settingsStore.values.receiveDir !== path.resolve(envReceive)
  ) {
    await settingsStore.update({ receiveDir: path.resolve(envReceive) });
  }

  const appController = new AppController({
    dataDir,
    defaultReceiveDir: defaults.receiveDir,
    port: portFor(),
    settingsStore,
    sleepInhibitor: electronSleepInhibitor,
    setLaunchAtLogin: applyLaunchAtLogin,
    notify: notifyUser,
    onState: (snapshot) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC_CHANNELS.stateEvent, snapshot);
      }
    },
    log: (line) => console.log(`[etherlink] ${line}`),
  });
  controller = appController;
  await appController.initialize();
  registerIpc(appController);
  mainWindow = createWindow();

  if (SMOKE) {
    let finished = false;
    const finish = async (code: number, detail: string): Promise<void> => {
      if (finished) return;
      finished = true;
      if (code === 0) console.log(detail);
      else console.error(detail);
      if (smokeTimer) clearTimeout(smokeTimer);
      await appController.dispose().catch(() => {});
      app.exit(code);
    };
    smokeTimer = setTimeout(() => {
      void finish(1, "ETHERLINK_SMOKE_FAIL timeout");
    }, 20_000);
    mainWindow.webContents.once("did-finish-load", () => {
      setTimeout(() => {
        void (async () => {
          try {
            const info = (await mainWindow!.webContents.executeJavaScript(
              `({ text: document.getElementById("root")?.innerText ?? "", title: document.title, api: typeof window.etherlink })`,
            )) as { text: string; title: string; api: string };
            const snapshot = appController.getSnapshot();
            const ok =
              info.api === "object" && info.text.includes("EtherLink") && snapshot.phase.length > 0;
            void finish(
              ok ? 0 : 1,
              `ETHERLINK_SMOKE ${JSON.stringify({
                ok,
                title: info.title,
                api: info.api,
                phase: snapshot.phase,
                textSample: info.text.slice(0, 160),
              })}`,
            );
          } catch (err) {
            void finish(1, `ETHERLINK_SMOKE_FAIL ${String(err)}`);
          }
        })();
      }, 900);
    });
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock && !SMOKE) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  app.whenReady().then(
    async () => {
      try {
        Menu.setApplicationMenu(
          Menu.buildFromTemplate([
            {
              label: "Edit",
              submenu: [
                { role: "undo" },
                { role: "redo" },
                { type: "separator" },
                { role: "cut" },
                { role: "copy" },
                { role: "paste" },
                { role: "selectAll" },
              ],
            },
          ]),
        );
        await startup();
      } catch (err) {
        console.error(`[etherlink] startup failed: ${String(err)}`);
        if (SMOKE) {
          console.error("ETHERLINK_SMOKE_FAIL startup");
          app.exit(1);
          return;
        }
        dialog.showErrorBox(
          "EtherLink could not start",
          err instanceof Error ? err.message : String(err),
        );
        app.exit(1);
      }
    },
    (err) => {
      console.error(`[etherlink] app ready failed: ${String(err)}`);
      app.exit(1);
    },
  );
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0 && controller && !disposing) {
      mainWindow = createWindow();
    }
  });
  app.on("window-all-closed", () => {
    app.quit();
  });
  app.on("before-quit", (event) => {
    if (disposing) return;
    event.preventDefault();
    disposing = true;
    void (async () => {
      if (smokeTimer) clearTimeout(smokeTimer);
      await controller?.dispose().catch(() => {});
      app.exit(0);
    })();
  });
}
