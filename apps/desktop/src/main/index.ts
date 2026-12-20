import fs from "node:fs/promises";
import path from "node:path";
import { DEFAULT_TRANSFER_PORT } from "@etherlink/protocol";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  Notification,
  screen,
  session,
  shell,
  Tray,
} from "electron";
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
  themeSetSchema,
  trustSetAutoAcceptSchema,
} from "../shared/ipc.js";
import type { ThemeId } from "../shared/theme.js";
import { WINDOW_THEME_TOKENS } from "../shared/theme.js";
import { FLYOUT_WINDOW, placeFlyout, shouldHideOnBlur } from "../shared/window.js";
import { AppController } from "./controller.js";
import { DesktopSettingsStore } from "./settings.js";
import { electronSleepInhibitor } from "./sleep.js";

const SMOKE = process.env.ETHERLINK_SMOKE_TEST === "1";

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let controller: AppController | null = null;
let appSettings: DesktopSettingsStore | null = null;
let disposing = false;
let smokeTimer: NodeJS.Timeout | null = null;
let startHidden = false;
let pendingShow = false;
let currentTheme: ThemeId = "light";
let dialogDepth = 0;
let lastBlurHideAt = 0;
let blurTimer: NodeJS.Timeout | null = null;
let pendingOpenSettings = false;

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

function assetPath(name: string): string {
  return path.join(app.getAppPath(), "assets", name);
}

function launchedHidden(): boolean {
  if (SMOKE) return true;
  if (process.argv.includes("--hidden")) return true;
  if (process.env.ETHERLINK_START_HIDDEN === "1") return true;
  try {
    const login = app.getLoginItemSettings() as { wasOpenedAtLogin?: boolean };
    if (login.wasOpenedAtLogin) return true;
  } catch {
    // not available on this platform
  }
  return false;
}

function applyLaunchAtLogin(enabled: boolean): void {
  try {
    app.setLoginItemSettings({
      openAtLogin: enabled,
      path: process.execPath,
      args: app.isPackaged ? ["--hidden"] : [app.getAppPath(), "--hidden"],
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

function showTrayHint(): void {
  if (!Notification.isSupported()) return;
  try {
    new Notification({
      title: "EtherLink is still running in the tray.",
      body: "Left-click the tray icon to open EtherLink again.",
    }).show();
  } catch {
    // notifications are best effort
  }
}

function cancelBlurHide(): void {
  if (blurTimer) {
    clearTimeout(blurTimer);
    blurTimer = null;
  }
}

function positionFlyout(win: BrowserWindow): void {
  let trayBounds = { x: 0, y: 0, width: 0, height: 0 };
  if (tray && !tray.isDestroyed()) {
    try {
      trayBounds = tray.getBounds();
    } catch {
      // keep the empty fallback
    }
  }
  const hasTrayBounds = trayBounds.width > 0 && trayBounds.height > 0;
  const display = hasTrayBounds
    ? screen.getDisplayMatching(trayBounds)
    : screen.getPrimaryDisplay();
  const { x, y } = placeFlyout({
    trayBounds,
    display: { bounds: display.bounds, workArea: display.workArea },
    width: FLYOUT_WINDOW.width,
    height: FLYOUT_WINDOW.height,
  });
  win.setBounds({ x, y, width: FLYOUT_WINDOW.width, height: FLYOUT_WINDOW.height });
}

function showFlyout(options: { openSettings?: boolean } = {}): void {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;
  cancelBlurHide();
  lastBlurHideAt = 0;
  positionFlyout(win);
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (options.openSettings) {
    if (win.webContents.isLoading()) pendingOpenSettings = true;
    else win.webContents.send(IPC_CHANNELS.openSettingsEvent);
  }
}

function bringUpWindow(options: { openSettings?: boolean } = {}): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    showFlyout(options);
    return;
  }
  if (!controller || disposing) return;
  pendingShow = true;
  if (options.openSettings) pendingOpenSettings = true;
  mainWindow = createWindow();
}

function hideToTray(win: BrowserWindow, explicit: boolean): void {
  cancelBlurHide();
  if (!win.isVisible()) return;
  win.hide();
  if (explicit && appSettings && !appSettings.trayHintShown) {
    showTrayHint();
    void appSettings.markTrayHintShown().catch(() => {});
  }
}

async function openReceiveFolder(): Promise<void> {
  const dir = appSettings?.values.receiveDir;
  if (!dir) return;
  try {
    await fs.mkdir(dir, { recursive: true });
    const error = await shell.openPath(dir);
    if (error) console.error(`[etherlink] could not open receive folder: ${error}`);
  } catch (err) {
    console.error(`[etherlink] could not open receive folder: ${String(err)}`);
  }
}

function createTray(): void {
  try {
    const created = new Tray(assetPath("tray.png"));
    created.setToolTip("EtherLink");
    created.setContextMenu(
      Menu.buildFromTemplate([
        { label: "Open EtherLink", click: () => bringUpWindow() },
        { label: "Receive folder", click: () => void openReceiveFolder() },
        { label: "Settings", click: () => bringUpWindow({ openSettings: true }) },
        { type: "separator" },
        { label: "Quit", click: () => app.quit() },
      ]),
    );
    created.on("click", () => {
      const win = mainWindow;
      if (!win || win.isDestroyed()) {
        bringUpWindow();
        return;
      }
      if (win.isVisible()) {
        hideToTray(win, false);
        return;
      }
      // With hide-on-blur, the tray click can hide the window before this handler runs.
      if (lastBlurHideAt > 0 && Date.now() - lastBlurHideAt < 450) {
        lastBlurHideAt = 0;
        return;
      }
      bringUpWindow();
    });
    tray = created;
  } catch (err) {
    console.error(`[etherlink] could not create tray: ${String(err)}`);
  }
}

async function withDialog<T>(open: () => Promise<T>): Promise<T> {
  dialogDepth++;
  try {
    return await open();
  } finally {
    dialogDepth--;
  }
}

function createWindow(): BrowserWindow {
  const tokens = WINDOW_THEME_TOKENS[currentTheme];
  const win = new BrowserWindow({
    width: FLYOUT_WINDOW.width,
    height: FLYOUT_WINDOW.height,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    minimizable: true,
    show: false,
    backgroundColor: tokens.backgroundColor,
    title: "EtherLink",
    icon: assetPath("icon.png"),
    titleBarStyle: "hidden",
    titleBarOverlay: {
      color: tokens.titleBarColor,
      symbolColor: tokens.titleBarSymbolColor,
      height: FLYOUT_WINDOW.titleBarHeight,
    },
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
  win.setResizable(false);
  win.setMaximizable(false);
  win.setFullScreenable(false);

  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event, url) => {
    if (url !== win.webContents.getURL()) event.preventDefault();
  });
  win.webContents.on("will-attach-webview", (event) => event.preventDefault());
  win.webContents.on("did-finish-load", () => {
    if (pendingOpenSettings) {
      pendingOpenSettings = false;
      win.webContents.send(IPC_CHANNELS.openSettingsEvent);
    }
  });

  win.once("ready-to-show", () => {
    if (SMOKE) return;
    if (pendingShow || !startHidden) {
      pendingShow = false;
      showFlyout();
    }
  });

  win.on("close", (event) => {
    if (disposing || SMOKE) return;
    event.preventDefault();
    hideToTray(win, true);
  });

  win.on("focus", cancelBlurHide);
  win.on("minimize", cancelBlurHide);
  win.on("blur", () => {
    if (disposing || SMOKE) return;
    cancelBlurHide();
    blurTimer = setTimeout(() => {
      blurTimer = null;
      if (!mainWindow || mainWindow !== win || win.isDestroyed()) return;
      const snapshot = controller?.getSnapshot();
      const hide = shouldHideOnBlur({
        enabled: appSettings?.values.hideOnBlur ?? false,
        dialogOpen: dialogDepth > 0,
        busy: Boolean(snapshot?.busy || snapshot?.phase === "pairing"),
        focused: win.isFocused(),
        minimized: win.isMinimized(),
        visible: win.isVisible(),
      });
      if (!hide) return;
      lastBlurHideAt = Date.now();
      win.hide();
    }, 60);
    blurTimer.unref();
  });

  win.on("closed", () => {
    cancelBlurHide();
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
    const result = await withDialog(() =>
      dialog.showOpenDialog(mainWindow!, {
        title: kind === "folder" ? "Choose a folder to send" : "Choose a file to send",
        properties: kind === "folder" ? ["openDirectory"] : ["openFile"],
      }),
    );
    if (result.canceled || result.filePaths.length === 0) return null;
    return appController.scanPath(result.filePaths[0]!);
  });
  handle(IPC_CHANNELS.chooseFolder, emptyPayloadSchema, async () => {
    const result = await withDialog(() =>
      dialog.showOpenDialog(mainWindow!, {
        title: "Choose the receive folder",
        properties: ["openDirectory", "createDirectory"],
      }),
    );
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
      const result = await withDialog(() =>
        dialog.showSaveDialog(mainWindow!, {
          title: "Export EtherLink diagnostics",
          defaultPath: path.join(app.getPath("documents"), `etherlink-diagnostics-${stamp}.json`),
          filters: [{ name: "JSON", extensions: ["json"] }],
        }),
      );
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
  handle(IPC_CHANNELS.themeSet, themeSetSchema, (input) => {
    const theme = (input as { theme: ThemeId }).theme;
    currentTheme = theme;
    const win = mainWindow;
    if (!win || win.isDestroyed()) return;
    const tokens = WINDOW_THEME_TOKENS[theme];
    try {
      win.setTitleBarOverlay({
        color: tokens.titleBarColor,
        symbolColor: tokens.titleBarSymbolColor,
        height: FLYOUT_WINDOW.titleBarHeight,
      });
      win.setBackgroundColor(tokens.backgroundColor);
    } catch (err) {
      console.error(`[etherlink] could not update title bar colors: ${String(err)}`);
    }
  });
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
    hideOnBlur: true,
  };
  const settingsStore = await DesktopSettingsStore.open(dataDir, defaults);
  appSettings = settingsStore;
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
  startHidden = launchedHidden();
  mainWindow = createWindow();
  if (!SMOKE) createTray();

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
    bringUpWindow();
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
    bringUpWindow();
  });
  app.on("window-all-closed", () => {
    // EtherLink stays in the tray until the user chooses Quit.
  });
  app.on("before-quit", (event) => {
    if (disposing) return;
    event.preventDefault();
    disposing = true;
    cancelBlurHide();
    void (async () => {
      if (smokeTimer) clearTimeout(smokeTimer);
      await controller?.dispose().catch(() => {});
      if (tray && !tray.isDestroyed()) {
        try {
          tray.destroy();
        } catch {
          // app is exiting
        }
        tray = null;
      }
      app.exit(0);
    })();
  });
}
