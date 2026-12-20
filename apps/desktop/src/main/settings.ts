import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { DesktopSettingsView } from "../shared/state.js";

const desktopSettingsSchema = z
  .object({
    version: z.literal(1),
    receiveDir: z.string().min(1).max(4096),
    launchAtLogin: z.boolean(),
    renameInvalid: z.boolean(),
    hideOnBlur: z.boolean().default(true),
    trayHintShown: z.boolean().default(false),
  })
  .strict();

const partialSchema = z
  .object({
    receiveDir: z.string().min(1).max(4096).optional(),
    launchAtLogin: z.boolean().optional(),
    renameInvalid: z.boolean().optional(),
    hideOnBlur: z.boolean().optional(),
  })
  .strict();

interface StoredSettings extends DesktopSettingsView {
  trayHintShown: boolean;
}

/** App-level settings kept in <dataDir>/desktop-settings.json. Trust data stays in settings.json. */
export class DesktopSettingsStore {
  readonly filePath: string;
  warning: string | null = null;
  private current: StoredSettings;

  private constructor(filePath: string, current: StoredSettings) {
    this.filePath = filePath;
    this.current = current;
  }

  static async open(dataDir: string, defaults: DesktopSettingsView): Promise<DesktopSettingsStore> {
    const filePath = path.join(dataDir, "desktop-settings.json");
    await fs.mkdir(dataDir, { recursive: true });
    const fallback: StoredSettings = { ...defaults, trayHintShown: false };
    try {
      const text = await fs.readFile(filePath, "utf8");
      const parsed = desktopSettingsSchema.safeParse(JSON.parse(text));
      if (parsed.success) {
        return new DesktopSettingsStore(filePath, {
          receiveDir: parsed.data.receiveDir,
          launchAtLogin: parsed.data.launchAtLogin,
          renameInvalid: parsed.data.renameInvalid,
          hideOnBlur: parsed.data.hideOnBlur,
          trayHintShown: parsed.data.trayHintShown,
        });
      }
      const store = new DesktopSettingsStore(filePath, fallback);
      store.warning = "desktop settings file is invalid; using defaults";
      return store;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        return new DesktopSettingsStore(filePath, fallback);
      }
      const store = new DesktopSettingsStore(filePath, fallback);
      store.warning = `could not read desktop settings: ${err instanceof Error ? err.message : String(err)}`;
      return store;
    }
  }

  get values(): DesktopSettingsView {
    const { receiveDir, launchAtLogin, renameInvalid, hideOnBlur } = this.current;
    return { receiveDir, launchAtLogin, renameInvalid, hideOnBlur };
  }

  get trayHintShown(): boolean {
    return this.current.trayHintShown;
  }

  async markTrayHintShown(): Promise<void> {
    if (this.current.trayHintShown) return;
    const next: StoredSettings = { ...this.current, trayHintShown: true };
    this.current = next;
    await this.write(next);
  }

  async update(partial: Partial<DesktopSettingsView>): Promise<DesktopSettingsView> {
    const validated = partialSchema.parse(partial);
    const next: StoredSettings = { ...this.current, ...validated };
    await this.write(next);
    this.warning = null;
    return this.values;
  }

  private async write(next: StoredSettings): Promise<void> {
    const payload = JSON.stringify({ version: 1, ...next }, null, 2);
    const tempPath = `${this.filePath}.tmp-${process.pid}`;
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    await fs.writeFile(tempPath, payload, "utf8");
    await fs.rename(tempPath, this.filePath);
    this.current = next;
  }
}
