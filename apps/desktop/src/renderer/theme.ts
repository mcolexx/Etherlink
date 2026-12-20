import { isThemeId, type ThemeId } from "../shared/theme.js";

export { isThemeId, type ThemeId };

const STORAGE_KEY = "etherlink.theme";
const DEFAULT_THEME: ThemeId = "light";

export function readStoredTheme(): ThemeId {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return isThemeId(raw) ? raw : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

export function applyTheme(theme: ThemeId): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.dataset.glass = theme.endsWith("-glass") ? "true" : "false";
  root.style.colorScheme = theme.startsWith("dark") ? "dark" : "light";
}

export function saveTheme(theme: ThemeId): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // the theme still applies for this window
  }
}

/** Tell main the theme so the native title bar controls match it. Best effort. */
export function syncWindowTheme(theme: ThemeId): void {
  try {
    void window.etherlink.setTheme({ theme }).catch(() => {});
  } catch {
    // bridge is not ready yet; the next theme change will sync it
  }
}
