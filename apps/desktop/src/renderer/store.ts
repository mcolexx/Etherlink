import { create } from "zustand";
import type { AppStateSnapshot } from "../shared/state.js";
import { applyTheme, readStoredTheme, saveTheme, syncWindowTheme, type ThemeId } from "./theme.js";

interface UiState {
  state: AppStateSnapshot | null;
  loading: boolean;
  loadError: string | null;
  toast: string | null;
  settingsOpen: boolean;
  detailsOpen: boolean;
  theme: ThemeId;
  setState: (state: AppStateSnapshot) => void;
  showToast: (message: string) => void;
  clearToast: () => void;
  setSettingsOpen: (open: boolean) => void;
  toggleDetails: () => void;
  setTheme: (theme: ThemeId) => void;
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;

export const useUi = create<UiState>((set) => ({
  state: null,
  loading: true,
  loadError: null,
  toast: null,
  settingsOpen: false,
  detailsOpen: false,
  theme: readStoredTheme(),
  setState: (state) => set({ state, loading: false, loadError: null }),
  showToast: (message) => {
    if (toastTimer) clearTimeout(toastTimer);
    set({ toast: message });
    toastTimer = setTimeout(() => set({ toast: null }), 4500);
  },
  clearToast: () => {
    if (toastTimer) clearTimeout(toastTimer);
    set({ toast: null });
  },
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  toggleDetails: () => set((current) => ({ detailsOpen: !current.detailsOpen })),
  setTheme: (theme) => {
    applyTheme(theme);
    saveTheme(theme);
    syncWindowTheme(theme);
    set({ theme });
  },
}));

export function cleanError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/, "")
    .replace(/^Error:\s*/, "")
    .trim();
}

export async function runAction<T>(action: () => Promise<T>): Promise<T | undefined> {
  try {
    return await action();
  } catch (error) {
    useUi.getState().showToast(cleanError(error));
    return undefined;
  }
}

let unsubscribe: (() => void) | null = null;

export async function startBridge(): Promise<void> {
  try {
    unsubscribe?.();
    unsubscribe = window.etherlink.onState((state) => useUi.getState().setState(state));
    const state = await window.etherlink.getState();
    useUi.getState().setState(state);
  } catch (error) {
    useUi.setState({ loading: false, loadError: cleanError(error) });
  }
}
