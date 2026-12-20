export const THEME_IDS = ["light", "dark", "light-glass", "dark-glass"] as const;
export type ThemeId = (typeof THEME_IDS)[number];

export interface WindowThemeTokens {
  /** Window background shown before the renderer paints. */
  backgroundColor: string;
  /** Native title bar overlay background. Matches `--el-chrome` in styles.css. */
  titleBarColor: string;
  /** Minimize and close glyph color. Matches `--el-ink` in styles.css. */
  titleBarSymbolColor: string;
}

/** Window chrome colors mirror the renderer CSS tokens in renderer/styles.css. */
export const WINDOW_THEME_TOKENS: Record<ThemeId, WindowThemeTokens> = {
  light: {
    backgroundColor: "#f2f3f5",
    titleBarColor: "#ffffff",
    titleBarSymbolColor: "#15181c",
  },
  dark: {
    backgroundColor: "#0e1114",
    titleBarColor: "#171b20",
    titleBarSymbolColor: "#eef1f4",
  },
  "light-glass": {
    backgroundColor: "#e3e9f2",
    titleBarColor: "#f7f9fd",
    titleBarSymbolColor: "#15181c",
  },
  "dark-glass": {
    backgroundColor: "#0b0f14",
    titleBarColor: "#14181e",
    titleBarSymbolColor: "#f2f5f8",
  },
};

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && (THEME_IDS as readonly string[]).includes(value);
}
