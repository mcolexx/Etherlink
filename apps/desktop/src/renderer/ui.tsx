import type { ButtonHTMLAttributes, ReactNode, SVGProps } from "react";

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
}

const BUTTON_STYLES: Record<ButtonVariant, string> = {
  primary:
    "bg-accent text-white shadow-[0_8px_20px_rgba(0,99,204,0.22)] hover:bg-accent-strong active:bg-accent-strong",
  secondary:
    "border border-line bg-white/85 text-ink shadow-[0_2px_10px_rgba(0,0,0,0.04)] hover:bg-white active:bg-canvas",
  ghost: "text-muted hover:bg-black/[0.05] hover:text-ink active:bg-black/[0.08]",
  danger: "bg-danger text-white shadow-[0_8px_20px_rgba(184,0,24,0.18)] hover:brightness-95",
};

export function Button({ variant = "primary", className = "", type, ...props }: ButtonProps) {
  return (
    <button
      type={type ?? "button"}
      className={`inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full px-5 text-[15px] font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 disabled:active:scale-100 ${BUTTON_STYLES[variant]} ${className}`}
      {...props}
    />
  );
}

export function GlassCard({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-[28px] border border-white/80 bg-surface/80 shadow-[0_18px_50px_rgba(0,0,0,0.07)] backdrop-blur-xl ${className}`}
    >
      {children}
    </section>
  );
}

export function Pill({
  children,
  tone = "neutral",
  className = "",
}: {
  children: ReactNode;
  tone?: "neutral" | "good" | "warn" | "info";
  className?: string;
}) {
  const tones = {
    neutral: "border-line/80 bg-white/70 text-muted",
    good: "border-good/20 bg-good/10 text-good",
    warn: "border-warn/20 bg-warn/10 text-warn",
    info: "border-accent/20 bg-accent/10 text-accent-strong",
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold tracking-wide ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

type IconProps = SVGProps<SVGSVGElement>;

function IconBase({
  children,
  className = "h-5 w-5",
  ...props
}: IconProps & { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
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
      <rect x="3.5" y="5" width="17" height="11" rx="2.2" />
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

export function Logo({ className = "h-9 w-9" }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="el-logo-a" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#0a84ff" />
          <stop offset="100%" stopColor="#0063cc" />
        </linearGradient>
        <linearGradient id="el-logo-b" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#34c759" />
          <stop offset="100%" stopColor="#147a36" />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="12" fill="url(#el-logo-a)" />
      <circle cx="12.5" cy="20" r="4" fill="white" />
      <circle cx="27.5" cy="20" r="4" fill="white" fillOpacity="0.92" />
      <path d="M16.5 20h7" stroke="white" strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="27.5" cy="20" r="2" fill="url(#el-logo-b)" />
    </svg>
  );
}
