import { motion } from "framer-motion";
import { useState } from "react";
import { formatPairingCode } from "../../shared/format.js";
import type { AppStateSnapshot } from "../../shared/state.js";
import { runAction } from "../store.js";
import { Button, GlassCard, ShieldIcon } from "../ui.js";

export function PairingScreen({ state }: { state: AppStateSnapshot }) {
  const pairing = state.pairing!;
  const [submitting, setSubmitting] = useState(false);

  const respond = async (confirm: boolean): Promise<void> => {
    if (submitting) return;
    setSubmitting(true);
    const result = await runAction(() =>
      window.etherlink.pairingRespond({ requestId: pairing.requestId, confirm }),
    );
    if (result === undefined) setSubmitting(false);
  };

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col items-center px-8 pt-12 pb-14 text-center">
      <GlassCard className="w-full px-8 py-10">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-accent/10 text-accent-strong">
          <ShieldIcon className="h-7 w-7" />
        </div>
        <p className="mt-5 text-xs font-semibold tracking-[0.16em] text-subtle uppercase">
          {pairing.role === "sender"
            ? `Pairing with ${pairing.peerDeviceName}`
            : `${pairing.peerDeviceName} wants to pair`}
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink">
          Check the matching code
        </h1>
        <p className="mx-auto mt-2 max-w-sm text-[15px] leading-relaxed text-muted">
          Both laptops must show the same six digits. Only confirm if they match.
        </p>

        <motion.div
          className="mx-auto mt-7 w-full max-w-sm rounded-3xl border border-line/70 bg-canvas/90 px-6 py-7"
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ type: "spring", stiffness: 240, damping: 22 }}
          aria-live="polite"
        >
          <p className="font-mono text-[52px] leading-none font-semibold tracking-[0.18em] text-ink tabular-nums">
            {formatPairingCode(pairing.code)}
          </p>
        </motion.div>

        <p className="mt-5 text-sm text-subtle">
          This code is derived from this TLS 1.3 session and both device certificates. It changes
          every time.
        </p>

        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Button variant="secondary" disabled={submitting} onClick={() => void respond(false)}>
            Cancel
          </Button>
          <Button variant="primary" disabled={submitting} onClick={() => void respond(true)}>
            Confirm pairing
          </Button>
        </div>
      </GlassCard>
    </div>
  );
}
