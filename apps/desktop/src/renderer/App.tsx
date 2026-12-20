import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import { useEffect } from "react";
import type { AppStateSnapshot } from "../shared/state.js";
import { FLYOUT_WINDOW } from "../shared/window.js";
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
      <header
        className="flex shrink-0 items-center gap-2 border-b border-ink/10 bg-chrome pl-3"
        style={{
          height: FLYOUT_WINDOW.titleBarHeight,
          paddingRight: "calc(100vw - env(titlebar-area-width, 100vw))",
        }}
      >
        <div className="flex shrink-0 items-center gap-2">
          <Logo className="h-6 w-6" />
          <p className="font-display text-[16px] leading-5 font-semibold tracking-[-0.02em] text-ink">
            Ether<span className="text-accent">Link</span>
          </p>
        </div>
        <div className="el-skeleton ml-auto mr-2 h-6 w-24 rounded-[8px]" />
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-8 pt-6 pb-8">
        <div className="el-skeleton h-8 w-72 max-w-full rounded-[8px]" />
        <div className="el-skeleton mt-3 h-4 w-96 max-w-full rounded-[8px]" />
        <Card className="mt-6 p-7">
          <div className="grid h-full grid-cols-1 items-center gap-6 md:grid-cols-[minmax(0,1fr)_112px_minmax(0,1fr)] md:gap-8">
            <div>
              <div className="el-skeleton h-4 w-24 rounded-[6px]" />
              <div className="el-skeleton mt-3 h-6 w-40 max-w-full rounded-[6px]" />
              <div className="el-skeleton mt-2 h-4 w-48 max-w-full rounded-[6px]" />
            </div>
            <div className="hidden h-px bg-ink/10 md:block" />
            <div className="md:text-right">
              <div className="el-skeleton h-4 w-24 rounded-[6px] md:ml-auto" />
              <div className="el-skeleton mt-3 h-6 w-40 max-w-full rounded-[6px] md:ml-auto" />
              <div className="el-skeleton mt-2 h-4 w-48 max-w-full rounded-[6px] md:ml-auto" />
            </div>
          </div>
        </Card>
        <div className="el-panel el-squircle-lg mt-5 flex min-h-[260px] flex-col items-center justify-center gap-4 border border-dashed border-line px-8 py-10">
          <div className="el-skeleton size-10 rounded-[12px]" />
          <div className="el-skeleton h-6 w-64 max-w-full rounded-[6px]" />
          <div className="el-skeleton h-4 w-80 max-w-full rounded-[6px]" />
          <div className="flex gap-2.5">
            <div className="el-skeleton h-10 w-28 rounded-[10px]" />
            <div className="el-skeleton h-10 w-32 rounded-[10px]" />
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
            className="pointer-events-auto max-w-lg rounded-[12px] bg-ink px-4 py-2.5 text-center text-sm leading-5 text-canvas"
          >
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function TopBar({ state }: { state: AppStateSnapshot }) {
  const setSettingsOpen = useUi((store) => store.setSettingsOpen);
  const searching = state.phase === "searching" || state.phase === "found";
  return (
    <header
      className="el-drag flex shrink-0 items-center gap-2 border-b border-ink/10 bg-chrome pl-3"
      style={{
        height: FLYOUT_WINDOW.titleBarHeight,
        paddingRight: "calc(100vw - env(titlebar-area-width, 100vw))",
      }}
    >
      <div className="flex shrink-0 items-center gap-2">
        <Logo className="h-6 w-6 shrink-0" />
        <p className="font-display text-[16px] leading-5 font-semibold tracking-[-0.02em] text-ink">
          Ether<span className="text-accent">Link</span>
        </p>
      </div>
      <div className="el-no-drag ml-auto flex min-w-0 items-center gap-0.5 pl-1">
        <span className="group relative inline-flex min-w-0 items-center gap-1.5 px-1.5 py-1 text-[12px] leading-4">
          <StatusDot tone={searching ? "accent" : "good"} live={searching} />
          <span className="truncate font-medium text-ink">{state.local.deviceName}</span>
          <span className="sr-only">(This PC)</span>
          <span
            role="tooltip"
            className="pointer-events-none absolute top-full right-0 z-50 mt-1 translate-y-1 rounded-[8px] bg-ink px-2 py-1 text-xs leading-4 font-medium whitespace-nowrap text-canvas opacity-0 transition duration-150 ease-standard group-hover:translate-y-0 group-hover:opacity-100"
          >
            This PC
          </span>
        </span>
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          aria-label="Settings"
          title="Settings"
          className="group flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[10px] text-muted transition-colors duration-150 ease-standard hover:bg-ink/5 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <GearIcon className="size-[17px] transition-transform duration-500 ease-spring group-hover:rotate-45" />
        </button>
      </div>
    </header>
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
    const unsubscribe = window.etherlink.onOpenSettings(() => {
      useUi.getState().setSettingsOpen(true);
    });
    return unsubscribe;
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
            <TopBar state={state} />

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
