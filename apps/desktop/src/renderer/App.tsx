import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import { useEffect } from "react";
import type { AppStateSnapshot } from "../shared/state.js";
import { HomeScreen } from "./screens/Home.js";
import { IncomingOfferScreen, SendReviewScreen } from "./screens/Offers.js";
import { PairingScreen } from "./screens/Pairing.js";
import { CompleteScreen, ProblemScreen } from "./screens/Result.js";
import { SettingsSheet } from "./screens/Settings.js";
import { TransferScreen } from "./screens/Transfer.js";
import { startBridge, useUi } from "./store.js";
import { Button, Card, EASE, GearIcon, Logo, SPRING, StatusDot } from "./ui.js";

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

function AppSkeleton() {
  return (
    <div className="flex h-full flex-col" role="status" aria-busy="true">
      <span className="sr-only">Starting EtherLink</span>
      <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-ink/10 px-8">
        <div className="flex items-center gap-3">
          <Logo className="h-8 w-8" />
          <div>
            <p className="font-display text-[18px] leading-5 font-semibold tracking-[-0.02em] text-ink">
              Ether<span className="text-accent">Link</span>
            </p>
            <p className="text-[13px] leading-4 text-muted">Encrypted over Ethernet</p>
          </div>
        </div>
        <div className="el-skeleton h-8 w-28 rounded-[8px]" />
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-8 pt-6 pb-8">
        <div className="el-skeleton h-8 w-72 max-w-full rounded-[6px]" />
        <div className="el-skeleton mt-3 h-4 w-96 max-w-full rounded-[6px]" />
        <Card className="mt-6 h-[184px] p-6">
          <div className="grid h-full grid-cols-1 items-center gap-6 md:grid-cols-[minmax(0,1fr)_112px_minmax(0,1fr)]">
            <div>
              <div className="el-skeleton h-4 w-24 rounded-[4px]" />
              <div className="el-skeleton mt-3 h-6 w-40 max-w-full rounded-[4px]" />
              <div className="el-skeleton mt-2 h-4 w-48 max-w-full rounded-[4px]" />
            </div>
            <div className="hidden h-px bg-ink/10 md:block" />
            <div className="md:text-right">
              <div className="el-skeleton h-4 w-24 rounded-[4px] md:ml-auto" />
              <div className="el-skeleton mt-3 h-6 w-40 max-w-full rounded-[4px] md:ml-auto" />
              <div className="el-skeleton mt-2 h-4 w-48 max-w-full rounded-[4px] md:ml-auto" />
            </div>
          </div>
        </Card>
        <div className="mt-4 flex flex-col gap-5 rounded-[12px] border border-dashed border-line bg-surface/70 px-6 py-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="el-skeleton h-5 w-56 rounded-[4px]" />
            <div className="el-skeleton mt-2 h-4 w-72 max-w-full rounded-[4px]" />
          </div>
          <div className="flex gap-2">
            <div className="el-skeleton h-10 w-28 rounded-[8px]" />
            <div className="el-skeleton h-10 w-32 rounded-[8px]" />
          </div>
        </div>
      </main>
    </div>
  );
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
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98, transition: { duration: 0.14, ease: EASE } }}
            transition={SPRING}
            className="pointer-events-auto max-w-lg rounded-[10px] bg-ink px-4 py-2.5 text-center text-sm leading-5 text-white"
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

  return (
    <MotionConfig reducedMotion="user" transition={SPRING}>
      <AnimatePresence mode="wait" initial={false}>
        {!state ? (
          <motion.div
            key={loading ? "loading" : "error"}
            className="h-full"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14, ease: EASE }}
          >
            {loading ? (
              <AppSkeleton />
            ) : (
              <div className="flex h-full items-center justify-center px-8">
                <Card className="w-full max-w-md p-7">
                  <Logo className="h-8 w-8" />
                  <h1 className="font-display mt-4 text-xl font-semibold tracking-[-0.01em] text-ink">
                    EtherLink could not start
                  </h1>
                  <p className="mt-2 break-words text-sm leading-6 text-muted">
                    {loadError ?? "The desktop bridge did not answer."}
                  </p>
                  <Button variant="primary" className="mt-5" onClick={() => void startBridge()}>
                    Try again
                  </Button>
                </Card>
              </div>
            )}
          </motion.div>
        ) : (
          <motion.div
            key="app"
            className="flex h-full min-h-screen flex-col"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.22, ease: EASE }}
          >
            <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-ink/10 px-8">
              <div className="flex min-w-0 items-center gap-3">
                <Logo className="h-8 w-8 shrink-0" />
                <div className="min-w-0">
                  <p className="font-display text-[18px] leading-5 font-semibold tracking-[-0.02em] text-ink">
                    Ether<span className="text-accent">Link</span>
                  </p>
                  <p className="text-[13px] leading-4 text-muted">Encrypted over Ethernet</p>
                </div>
              </div>
              <div className="flex min-w-0 items-center gap-4">
                <span className="hidden min-w-0 items-center gap-2 text-[13px] text-muted sm:inline-flex">
                  <StatusDot tone="good" />
                  <span className="truncate" title={state.local.deviceName}>
                    This laptop · {state.local.deviceName}
                  </span>
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setSettingsOpen(true)}
                  aria-label="Open settings"
                >
                  <GearIcon className="size-4 transition-transform duration-500 ease-spring group-hover:rotate-45" />
                  Settings
                </Button>
              </div>
            </header>

            <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
              <motion.div
                key={screenKey(state)}
                className="flex min-h-full w-full flex-1 flex-col"
                initial={{ opacity: 0, y: 10, scale: 0.995 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={SPRING}
              >
                {screenFor(state)}
              </motion.div>
            </main>

            <AnimatePresence>
              {settingsOpen && (
                <motion.div
                  key="settings"
                  className="fixed inset-0 z-40 flex justify-end"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.18, ease: EASE }}
                >
                  <SettingsSheet state={state} onClose={() => setSettingsOpen(false)} />
                </motion.div>
              )}
            </AnimatePresence>

            <Toast />
          </motion.div>
        )}
      </AnimatePresence>
    </MotionConfig>
  );
}
