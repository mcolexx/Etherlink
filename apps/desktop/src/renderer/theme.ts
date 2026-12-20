export type ThemeId = "light" | "dark" | "light-glass" | "dark-glass";

const STORAGE_KEY = "etherlink.theme";
const DEFAULT_THEME: ThemeId = "light";

export function isThemeId(value: unknown): value is ThemeId {
  return value === "light" || value === "dark" || value === "light-glass" || value === "dark-glass";
}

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
