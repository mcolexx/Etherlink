import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { DesktopApi } from "../shared/api.js";
import { IPC_CHANNELS } from "../shared/ipc.js";
import type { AppStateSnapshot } from "../shared/state.js";

const api: DesktopApi = {
  getState: () => ipcRenderer.invoke(IPC_CHANNELS.getState, {}),
  selectPeer: (input) => ipcRenderer.invoke(IPC_CHANNELS.selectPeer, input),
  pick: (input) => ipcRenderer.invoke(IPC_CHANNELS.pick, input),
  chooseFolder: (input = {}) => ipcRenderer.invoke(IPC_CHANNELS.chooseFolder, input),
  scanPath: (input) => ipcRenderer.invoke(IPC_CHANNELS.scanPath, input),
  sendBegin: (input) => ipcRenderer.invoke(IPC_CHANNELS.sendBegin, input),
  cancelTransfer: (input = {}) => ipcRenderer.invoke(IPC_CHANNELS.cancelTransfer, input),
  offerRespond: (input) => ipcRenderer.invoke(IPC_CHANNELS.offerRespond, input),
  pairingRespond: (input) => ipcRenderer.invoke(IPC_CHANNELS.pairingRespond, input),
  settingsUpdate: (input) => ipcRenderer.invoke(IPC_CHANNELS.settingsUpdate, input),
  trustSetAutoAccept: (input) => ipcRenderer.invoke(IPC_CHANNELS.trustSetAutoAccept, input),
  revealCompleted: (input = {}) => ipcRenderer.invoke(IPC_CHANNELS.revealCompleted, input),
  exportDiagnostics: (input = {}) => ipcRenderer.invoke(IPC_CHANNELS.exportDiagnostics, input),
  clearResult: (input = {}) => ipcRenderer.invoke(IPC_CHANNELS.clearResult, input),
  setTheme: (input) => ipcRenderer.invoke(IPC_CHANNELS.themeSet, input),
  pathForFile: (file) => webUtils.getPathForFile(file),
  onState: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, state: AppStateSnapshot) => {
      listener(state);
    };
    ipcRenderer.on(IPC_CHANNELS.stateEvent, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.stateEvent, handler);
  },
  onOpenSettings: (listener) => {
    const handler = () => listener();
    ipcRenderer.on(IPC_CHANNELS.openSettingsEvent, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.openSettingsEvent, handler);
  },
};

contextBridge.exposeInMainWorld("etherlink", api);
