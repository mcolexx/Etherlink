import { AnimatePresence, motion } from "framer-motion";
import { useEffect } from "react";
import type { AppStateSnapshot } from "../shared/state.js";
import { HomeScreen } from "./screens/Home.js";
import { IncomingOfferScreen, SendReviewScreen } from "./screens/Offers.js";
import { PairingScreen } from "./screens/Pairing.js";
import { CompleteScreen, ProblemScreen } from "./screens/Result.js";
import { SettingsSheet } from "./screens/Settings.js";
import { TransferScreen } from "./screens/Transfer.js";
import { startBridge, useUi } from "./store.js";
import { Button, GearIcon, GlassCard, Logo, Pill } from "./ui.js";

function screenKey(state: AppStateSnapshot): string {
  if (state.phase === "offered") {
    return state.incomingOffer ? "incoming" : state.sendReview ? "review" : "offered";
  }
  return state.phase;
}

function screenFor(state: AppStateSnapshot) {
  if (state.phase === "pairing" && state.pairing) return <PairingScreen state={state} />;
  if (state.phase === "offered" && state.incomingOffer) {
    return <IncomingOfferScreen state={state} />;
  }
  if (state.phase === "offered" && state.sendReview) return <SendReviewScreen state={state} />;
  if ((state.phase === "transferring" || state.phase === "reconnecting") && state.progress) {
    return <TransferScreen state={state} />;
  }
  if (state.phase === "complete" && state.summary) return <CompleteScreen state={state} />;
  if (state.phase === "failed" && state.problem) return <ProblemScreen state={state} />;
  return <HomeScreen state={state} />;
}

function Toast() {
  const toast = useUi((store) => store.toast);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-6">
      <AnimatePresence>
        {toast && (
          <motion.div
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: 12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.97 }}
            transition={{ duration: 0.2 }}
            className="pointer-events-auto max-w-lg rounded-2xl bg-ink px-5 py-3 text-center text-sm font-medium text-white shadow-[0_14px_40px_rgba(0,0,0,0.25)]"
          >
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function App() {
  const state = useUi((store) => store.state);
  const loading = useUi((store) => store.loading);
  const loadError = useUi((store) => store.loadError);
  const settingsOpen = useUi((store) => store.settingsOpen);
  const setSettingsOpen = useUi((store) => store.setSettingsOpen);

  useEffect(() => {
    void startBridge();
  }, []);

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center px-8">
        <div className="flex flex-col items-center gap-4 text-center">
          <Logo className="h-14 w-14" />
          <div>
            <p className="text-xl font-semibold tracking-tight text-ink">EtherLink</p>
            <p className="mt-1 text-sm text-muted">Starting receiver and discovery…</p>
          </div>
        </div>
      </div>
    );
  }

  if (!state) {
    return (
      <div className="flex h-full items-center justify-center px-8">
        <GlassCard className="w-full max-w-md p-8 text-center">
          <Logo className="mx-auto h-12 w-12" />
          <h1 className="mt-4 text-xl font-semibold text-ink">EtherLink could not start</h1>
          <p className="mt-2 break-words text-sm text-muted">
            {loadError ?? "The desktop bridge did not answer."}
          </p>
          <Button variant="primary" className="mt-5" onClick={() => void startBridge()}>
            Try again
          </Button>
        </GlassCard>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-screen flex-col">
      <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-white/70 bg-white/45 px-8 backdrop-blur-xl">
        <div className="flex min-w-0 items-center gap-3">
          <Logo className="h-9 w-9 shrink-0" />
          <div className="min-w-0">
            <p className="text-[17px] leading-none font-semibold tracking-tight text-ink">
              EtherLink
            </p>
            <p className="mt-1 text-xs text-muted">Direct cable transfers · encrypted</p>
          </div>
        </div>
        <div className="flex min-w-0 items-center gap-3">
          <Pill className="hidden max-w-[280px] sm:inline-flex">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-good" />
            <span className="truncate">This laptop · {state.local.deviceName}</span>
          </Pill>
          <Button
            variant="secondary"
            className="px-4"
            onClick={() => setSettingsOpen(true)}
            aria-label="Open settings"
          >
            <GearIcon className="h-4 w-4" />
            Settings
          </Button>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={screenKey(state)}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
          >
            {screenFor(state)}
          </motion.div>
        </AnimatePresence>
      </main>

      <AnimatePresence>
        {settingsOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
          >
            <SettingsSheet state={state} onClose={() => setSettingsOpen(false)} />
          </motion.div>
        )}
      </AnimatePresence>

      <Toast />
    </div>
  );
}
