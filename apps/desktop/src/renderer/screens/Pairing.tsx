import { motion } from "framer-motion";
import { useState } from "react";
import { formatPairingCode } from "../../shared/format.js";
import type { AppStateSnapshot } from "../../shared/state.js";
import { runAction } from "../store.js";
import { Button, Card, EASE, ShieldIcon, SPRING } from "../ui.js";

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
    <div className="flex flex-1 flex-col">
      <div className="mx-auto my-auto w-full max-w-lg px-8 py-8">
        <Card className="p-7">
          <div className="flex items-center gap-2 text-[13px] text-muted">
            <ShieldIcon className="size-4 text-subtle" />
            <span>
              {pairing.role === "sender"
                ? `Pairing with ${pairing.peerDeviceName}`
                : `${pairing.peerDeviceName} wants to pair`}
            </span>
          </div>
          <h1 className="font-display mt-2 text-[30px] leading-[1.12] font-semibold tracking-[-0.025em] text-ink">
            Check the matching code
          </h1>
          <p className="mt-1.5 text-[15px] leading-6 text-muted">
            Both laptops must show the same six digits. Only confirm if they match.
          </p>

          <motion.div
            className="mt-6 rounded-[18px] border border-ink/10 bg-raised px-6 py-6 text-center"
            initial={{ opacity: 0, scale: 0.985 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.24, ease: EASE }}
            aria-live="polite"
          >
            <span className="sr-only">{formatPairingCode(pairing.code)}</span>
            <p
              aria-hidden="true"
              className="font-mono text-[48px] leading-none font-medium tracking-[0.12em] text-ink tabular-nums"
            >
              {Array.from(formatPairingCode(pairing.code)).map((char, index) => (
                <motion.span
                  // biome-ignore lint/suspicious/noArrayIndexKey: code changes remount the screen
                  key={`${index}-${char}`}
                  className="inline-block whitespace-pre"
                  initial={{ opacity: 0, y: 8, scale: 0.85 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ ...SPRING, delay: 0.06 + index * 0.035 }}
                >
                  {char}
                </motion.span>
              ))}
            </p>
          </motion.div>

          <p className="mt-4 text-sm leading-5 text-muted">
            This code comes from this TLS 1.3 session and both device certificates. It changes every
            time.
          </p>

          <div className="mt-7 flex flex-wrap items-center justify-end gap-2 border-t border-ink/10 pt-5">
            <Button variant="ghost" disabled={submitting} onClick={() => void respond(false)}>
              Cancel
            </Button>
            <Button variant="primary" disabled={submitting} onClick={() => void respond(true)}>
              Confirm pairing
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
