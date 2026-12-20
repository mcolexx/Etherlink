import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DesktopSettingsStore } from "../src/main/settings.js";

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) {
    try {
      await fn();
    } catch {
      // best effort
    }
  }
});

async function tempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "etherlink-desktop-settings-"));
  cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

describe("DesktopSettingsStore", () => {
  it("uses defaults when missing and persists updates", async () => {
    const dir = await tempDir();
    const defaults = {
      receiveDir: path.join(dir, "Received"),
      launchAtLogin: false,
      renameInvalid: false,
      hideOnBlur: true,
    };
    const store = await DesktopSettingsStore.open(dir, defaults);
    expect(store.warning).toBeNull();
    expect(store.values).toEqual(defaults);

    const receiveDir = path.join(dir, "Other");
    const saved = await store.update({ renameInvalid: true, receiveDir, hideOnBlur: false });
    expect(saved).toEqual({ ...defaults, receiveDir, renameInvalid: true, hideOnBlur: false });

    const reopened = await DesktopSettingsStore.open(dir, defaults);
    expect(reopened.warning).toBeNull();
    expect(reopened.values).toEqual(saved);
  });

  it("loads an older settings file and defaults the new fields", async () => {
    const dir = await tempDir();
    const receiveDir = path.join(dir, "From Old Version");
    await fs.writeFile(
      path.join(dir, "desktop-settings.json"),
      JSON.stringify({
        version: 1,
        receiveDir,
        launchAtLogin: true,
        renameInvalid: true,
      }),
      "utf8",
    );
    const defaults = {
      receiveDir: path.join(dir, "Received"),
      launchAtLogin: false,
      renameInvalid: false,
      hideOnBlur: true,
    };
    const store = await DesktopSettingsStore.open(dir, defaults);
    expect(store.warning).toBeNull();
    expect(store.values).toEqual({
      receiveDir,
      launchAtLogin: true,
      renameInvalid: true,
      hideOnBlur: true,
    });
    expect(store.trayHintShown).toBe(false);

    await store.markTrayHintShown();
    expect(store.trayHintShown).toBe(true);
    const reopened = await DesktopSettingsStore.open(dir, defaults);
    expect(reopened.trayHintShown).toBe(true);
    expect(reopened.values.hideOnBlur).toBe(true);
  });

  it("falls back to defaults without throwing when the file is corrupt", async () => {
    const dir = await tempDir();
    await fs.writeFile(path.join(dir, "desktop-settings.json"), "{not valid json", "utf8");
    const defaults = {
      receiveDir: path.join(dir, "Received"),
      launchAtLogin: false,
      renameInvalid: false,
      hideOnBlur: true,
    };
    const store = await DesktopSettingsStore.open(dir, defaults);
    expect(store.warning).toContain("could not read desktop settings");
    expect(store.values).toEqual(defaults);

    await store.update({ launchAtLogin: true });
    const reopened = await DesktopSettingsStore.open(dir, defaults);
    expect(reopened.warning).toBeNull();
    expect(reopened.values.launchAtLogin).toBe(true);
  });
});
