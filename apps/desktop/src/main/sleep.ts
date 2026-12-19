import type { SleepInhibitor } from "@etherlink/engine";
import { powerSaveBlocker } from "electron";

/** Electron powerSaveBlocker adapter for the engine's SleepInhibitor interface. */
export const electronSleepInhibitor: SleepInhibitor = {
  inhibit(_reason: string): () => void {
    const id = powerSaveBlocker.start("prevent-app-suspension");
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      try {
        if (powerSaveBlocker.isStarted(id)) powerSaveBlocker.stop(id);
      } catch {
        // app is shutting down
      }
    };
  },
};
