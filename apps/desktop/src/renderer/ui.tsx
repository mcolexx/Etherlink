import { AnimatePresence, motion, type Transition } from "framer-motion";
import {
  type ButtonHTMLAttributes,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type SVGProps,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

export const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];
export const SPRING: Transition = { type: "spring", stiffness: 380, damping: 32, mass: 0.9 };
export const SPRING_SOFT: Transition = { type: "spring", stiffness: 260, damping: 30, mass: 0.9 };
export const SPRING_BOUNCY: Transition = { type: "spring", stiffness: 520, damping: 24, mass: 0.7 };

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
type ButtonSize = "sm" | "md";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  magnetic?: boolean;
}

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-accent text-white enabled:hover:bg-accent-strong",
  secondary: "border-ink/12 bg-surface text-ink enabled:hover:bg-raised",
  ghost: "text-muted enabled:hover:bg-ink/5 enabled:hover:text-ink",
  danger: "bg-danger text-white enabled:hover:brightness-95",
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: "min-h-8 px-3 text-sm",
  md: "min-h-10 px-4 text-[15px]",
};

export function Button({
  variant = "primary",
  size = "md",
  magnetic = false,
  className = "",
  type,
  children,
  onPointerMove,
  onPointerLeave,
  onBlur,
  ...props
}: ButtonProps) {
  const ref = useRef<HTMLButtonElement>(null);

  const resetPull = (): void => {
    const el = ref.current;
    if (!el) return;
    el.style.setProperty("--pull-x", "0px");
    el.style.setProperty("--pull-y", "0px");
  };

  const handleMove = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    onPointerMove?.(event);
    if (!magnetic || props.disabled) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const dx = (event.clientX - (rect.left + rect.width / 2)) / (rect.width / 2);
    const dy = (event.clientY - (rect.top + rect.height / 2)) / (rect.height / 2);
    const clamp = (value: number): number => Math.max(-1, Math.min(1, value));
    el.style.setProperty("--pull-x", `${(clamp(dx) * 3.5).toFixed(2)}px`);
    el.style.setProperty("--pull-y", `${(clamp(dy) * 2.5).toFixed(2)}px`);
  };

  return (
    <button
      ref={ref}
      type={type ?? "button"}
      onPointerMove={handleMove}
      onPointerLeave={(event) => {
        onPointerLeave?.(event);
        resetPull();
      }}
      onBlur={(event) => {
        onBlur?.(event);
        resetPull();
      }}
      className={`el-button group inline-flex cursor-pointer items-center justify-center gap-2 rounded-[8px] border border-transparent font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:cursor-not-allowed disabled:border-ink/10 disabled:bg-raised disabled:text-subtle ${BUTTON_SIZES[size]} ${BUTTON_VARIANTS[variant]} ${className}`}
      {...props}
    >
      <span className="el-button-label inline-flex items-center justify-center gap-2">
        {children}
      </span>
    </button>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <section className={`el-panel el-squircle border border-ink/10 bg-surface ${className}`}>
      {children}
    </section>
  );
}

export function StatusDot({
  tone = "muted",
  live = false,
  className = "",
}: {
  tone?: "good" | "warn" | "muted" | "accent";
  live?: boolean;
  className?: string;
}) {
  const tones = {
    good: "bg-good",
    warn: "bg-warn",
    muted: "bg-subtle/50",
    accent: "bg-accent",
  };
  return (
    <span
      aria-hidden="true"
      className={`inline-block size-1.5 shrink-0 rounded-full ${tones[tone]} ${live ? "el-live" : ""} ${className}`}
    />
  );
}

export function Tag({
  children,
  tone = "neutral",
  className = "",
}: {
  children: ReactNode;
  tone?: "neutral" | "warn" | "good" | "accent";
  className?: string;
}) {
  const tones = {
    neutral: "bg-raised text-muted",
    warn: "bg-warn/10 text-warn",
    good: "bg-good/10 text-good",
    accent: "bg-accent/10 text-accent",
  };
  return (
    <span
      className={`inline-flex items-center rounded-[6px] px-1.5 py-0.5 font-mono text-[11px] leading-4 font-medium ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

interface ProgressSlotButtonProps extends Omit<ButtonProps, "children"> {
  busy: boolean;
  busyLabel: string;
  children: ReactNode;
}

export function ProgressSlotButton({
  busy,
  busyLabel,
  children,
  className = "w-[184px]",
  variant = "primary",
  type,
  ...props
}: ProgressSlotButtonProps) {
  return (
    <div className={`relative h-10 shrink-0 ${className}`}>
      <AnimatePresence initial={false}>
        {busy ? (
          <motion.div
            key="busy"
            role="progressbar"
            aria-label={busyLabel}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12, ease: EASE }}
            className="absolute inset-0 flex items-center justify-center overflow-hidden rounded-[8px] border border-ink/12 bg-raised px-4 text-sm font-medium text-ink"
          >
            <motion.span
              aria-hidden="true"
              className="absolute inset-y-0 left-0 w-2/5 bg-accent/12"
              animate={{ x: ["-110%", "320%"] }}
              transition={{ duration: 1.2, repeat: Number.POSITIVE_INFINITY, ease: "easeInOut" }}
            />
            <span className="relative z-10">{busyLabel}</span>
          </motion.div>
        ) : (
          <motion.div
            key="button"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12, ease: EASE }}
            className="absolute inset-0 flex"
          >
            <Button type={type} variant={variant} className="h-10 w-full" {...props}>
              {children}
            </Button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function HoldButton({
  onConfirm,
  disabled = false,
  label = "Hold to cancel",
  holdingLabel = "Keep holding",
  holdMs = 900,
  className = "",
}: {
  onConfirm: () => void;
  disabled?: boolean;
  label?: string;
  holdingLabel?: string;
  holdMs?: number;
  className?: string;
}) {
  const [progress, setProgress] = useState(0);
  const progressRef = useRef(0);
  const holdingRef = useRef(false);
  const doneRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const lastRef = useRef(0);
  const onConfirmRef = useRef(onConfirm);
  onConfirmRef.current = onConfirm;

  const stopLoop = useCallback((): void => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const tick = (now: number): void => {
    const dt = Math.min(50, Math.max(0, now - lastRef.current));
    lastRef.current = now;
    if (holdingRef.current) {
      progressRef.current = Math.min(1, progressRef.current + dt / holdMs);
      setProgress(progressRef.current);
      if (progressRef.current >= 1) {
        holdingRef.current = false;
        doneRef.current = true;
        progressRef.current = 0;
        setProgress(0);
        stopLoop();
        onConfirmRef.current();
        return;
      }
    } else {
      progressRef.current = Math.max(0, progressRef.current - dt / 240);
      setProgress(progressRef.current);
      if (progressRef.current <= 0) {
        stopLoop();
        return;
      }
    }
    rafRef.current = requestAnimationFrame(tick);
  };

  const begin = (): void => {
    if (disabled || doneRef.current || holdingRef.current) return;
    holdingRef.current = true;
    lastRef.current = performance.now();
    if (rafRef.current === null) rafRef.current = requestAnimationFrame(tick);
  };

  const end = (): void => {
    holdingRef.current = false;
    doneRef.current = false;
  };

  useEffect(() => {
    if (!disabled) return;
    holdingRef.current = false;
    progressRef.current = 0;
    setProgress(0);
    stopLoop();
  }, [disabled, stopLoop]);

  useEffect(() => stopLoop, [stopLoop]);

  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={label}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        begin();
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onKeyDown={(event) => {
        if (event.repeat) return;
        if (event.key === " " || event.key === "Enter") {
          event.preventDefault();
          begin();
        }
      }}
      onKeyUp={(event) => {
        if (event.key === " " || event.key === "Enter") end();
      }}
      onBlur={end}
      className={`el-hold-button relative inline-flex h-10 min-w-[148px] cursor-pointer touch-none items-center justify-center overflow-hidden rounded-[8px] border border-ink/15 bg-surface px-4 text-sm font-medium text-ink select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:cursor-not-allowed disabled:opacity-45 ${className}`}
    >
      <span
        aria-hidden="true"
        className="absolute inset-0 origin-left bg-ink/10"
        style={{ transform: `scaleX(${progress})` }}
      />
      <span className="relative z-10">{progress > 0 ? holdingLabel : label}</span>
    </button>
  );
}

type IconProps = SVGProps<SVGSVGElement>;

function IconBase({
  children,
  className = "h-[18px] w-[18px]",
  ...props
}: IconProps & { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      {...props}
    >
      {children}
    </svg>
  );
}

export function LaptopIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="3.5" y="5" width="17" height="11" rx="2" />
      <path d="M2 19h20" />
    </IconBase>
  );
}

export function FolderIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h5l2 2.2h8A1.5 1.5 0 0 1 21 9.7v8.3a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18Z" />
    </IconBase>
  );
}

export function FileIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M7 3h7l4 4v14H7Z" />
      <path d="M14 3v4h4" />
    </IconBase>
  );
}

export function ShieldIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 3.2 19 6v5.4c0 4.3-2.8 7.6-7 9.4-4.2-1.8-7-5.1-7-9.4V6Z" />
      <path d="m9.2 12.1 1.9 1.9 3.7-4" />
    </IconBase>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m5 12.5 4.4 4.4L19 7.3" />
    </IconBase>
  );
}

export function SuccessMark({ className = "" }: { className?: string }) {
  return (
    <span
      className={`relative inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-good/10 ${className}`}
    >
      <motion.svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="size-5 text-good"
        initial={{ scale: 0.5, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={SPRING_BOUNCY}
      >
        <motion.path
          d="m5.5 12.6 4.2 4.2 8.8-9"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.45, ease: EASE, delay: 0.12 }}
        />
      </motion.svg>
    </span>
  );
}

export function AlertIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 4.2 21 19.5H3Z" />
      <path d="M12 9.5v4.4" />
      <path d="M12 16.8h.01" />
    </IconBase>
  );
}

export function GearIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M19.2 12a7.2 7.2 0 0 0-.1-1.2l2-1.5-2-3.4-2.3 1a7.6 7.6 0 0 0-2-1.2L14.5 3h-5l-.3 2.7a7.6 7.6 0 0 0-2 1.2l-2.3-1-2 3.4 2 1.5a7.2 7.2 0 0 0 0 2.4l-2 1.5 2 3.4 2.3-1a7.6 7.6 0 0 0 2 1.2l.3 2.7h5l.3-2.7a7.6 7.6 0 0 0 2-1.2l2.3 1 2-3.4-2-1.5c.1-.4.1-.8.1-1.2Z" />
    </IconBase>
  );
}

export function CloseIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m6 6 12 12M18 6 6 18" />
    </IconBase>
  );
}

export function ChevronDownIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m6 9 6 6 6-6" />
    </IconBase>
  );
}

export function ArrowRightIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </IconBase>
  );
}

export function DownloadIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 4v11" />
      <path d="m7.5 10.5 4.5 4.5 4.5-4.5" />
      <path d="M5 20h14" />
    </IconBase>
  );
}

export function UploadIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 16V5" />
      <path d="m7.5 9.5 4.5-4.5 4.5 4.5" />
      <path d="M5 20h14" />
    </IconBase>
  );
}

export function CableIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="7" y="4" width="10" height="6" rx="1.5" />
      <path d="M10 10v3.2M14 10v3.2M8.5 13.2h7V16a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2Z" />
      <path d="M12 18v2.5" />
    </IconBase>
  );
}

export function Logo({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#0063cc" />
      <circle cx="10" cy="16" r="3" fill="white" />
      <circle cx="22" cy="16" r="3" fill="white" fillOpacity="0.88" />
      <path d="M13 16h6" stroke="white" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
