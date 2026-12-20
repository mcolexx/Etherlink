import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AppController } from "../src/main/controller.js";
import { DesktopSettingsStore } from "../src/main/settings.js";
import type { AppStateSnapshot } from "../src/shared/state.js";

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

async function tempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

describe("AppController idle flow", () => {
  it("starts, scans a folder, clears the review, and updates settings", async () => {
    const base = await tempDir("etherlink-desktop-controller-");
    const dataDir = path.join(base, "data");
    const source = path.join(base, "Send Me");
    const receiveDir = path.join(base, "received");
    await fs.mkdir(path.join(source, "sub"), { recursive: true });
    await fs.writeFile(path.join(source, "a.txt"), "alpha");
    await fs.writeFile(path.join(source, "sub", "b.txt"), "beta");
    const defaults = { receiveDir, launchAtLogin: false, renameInvalid: false, hideOnBlur: true };
    const settingsStore = await DesktopSettingsStore.open(dataDir, defaults);

    const states: AppStateSnapshot[] = [];
    const sleepCalls: string[] = [];
    const controller = new AppController({
      dataDir,
      defaultReceiveDir: receiveDir,
      port: 0,
      settingsStore,
      sleepInhibitor: {
        inhibit: () => {
          sleepCalls.push("acquire");
          return () => sleepCalls.push("release");
        },
      },
      listAdapters: async () => [],
      firewallCheck: async () => false,
      onState: (state) => states.push(state),
    });
    cleanups.push(() => controller.dispose());
    await controller.initialize();

    const initial = controller.getSnapshot();
    expect(initial.local.deviceName.length).toBeGreaterThan(0);
    expect(initial.protocolVersion).toBe(4);
    expect(initial.phase).toBe("failed");
    expect(initial.problem?.code).toBe("no_adapter");
    expect(initial.firewallPresent).toBe(false);
    expect(initial.settings.hideOnBlur).toBe(true);
    expect(states.length).toBeGreaterThan(0);

    const review = await controller.scanPath(source);
    expect(review.rootName).toBe("Send Me");
    expect(review.fileCount).toBe(2);
    expect(review.totalBytes).toBe(9);
    expect(review.skipped).toEqual([]);
    expect(controller.getSnapshot().phase).toBe("offered");
    expect(controller.getSnapshot().sendReview?.planId).toBe(review.planId);

    await expect(controller.updateSettings({ renameInvalid: true })).rejects.toThrow(
      /Finish the current transfer/,
    );

    const cleared = controller.clearResult();
    expect(cleared.sendReview).toBeNull();
    expect(cleared.problem).toBeNull();
    expect(cleared.phase).toBe("searching");

    const nextReceiveDir = path.join(base, "received-2");
    await controller.updateSettings({
      deviceName: "TEST-LAPTOP",
      receiveDir: nextReceiveDir,
      renameInvalid: true,
      launchAtLogin: true,
      hideOnBlur: false,
    });
    const updated = controller.getSnapshot();
    expect(updated.local.deviceName).toBe("TEST-LAPTOP");
    expect(updated.settings).toMatchObject({
      receiveDir: nextReceiveDir,
      renameInvalid: true,
      launchAtLogin: true,
      hideOnBlur: false,
    });
    expect(settingsStore.values.receiveDir).toBe(nextReceiveDir);

    const diagnostics = controller.diagnostics();
    expect(JSON.stringify(diagnostics)).not.toContain("privateKey");
    expect(sleepCalls).toEqual([]);
  });
});
