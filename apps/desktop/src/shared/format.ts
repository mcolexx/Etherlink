export function formatBytes(bytes: number): string {
  const value = Number.isFinite(bytes) ? Math.max(0, bytes) : 0;
  if (value < 1024) return `${Math.round(value)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let scaled = value / 1024;
  let unit = 0;
  while (scaled >= 1024 && unit < units.length - 1) {
    scaled /= 1024;
    unit++;
  }
  const digits = scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2;
  return `${scaled.toFixed(digits)} ${units[unit]}`;
}

export function formatLinkSpeedText(bitsPerSecond: number | null): string {
  if (!bitsPerSecond || !Number.isFinite(bitsPerSecond)) return "unknown speed";
  if (bitsPerSecond >= 1_000_000_000) {
    const g = bitsPerSecond / 1_000_000_000;
    return `${Number.isInteger(g) ? g : g.toFixed(1)} Gbps`;
  }
  if (bitsPerSecond >= 1_000_000) return `${Math.round(bitsPerSecond / 1_000_000)} Mbps`;
  return `${Math.round(bitsPerSecond / 1_000)} Kbps`;
}

export function formatSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return "0 MB/s";
  const mb = bytesPerSecond / (1024 * 1024);
  if (mb < 0.1) return `${(bytesPerSecond / 1024).toFixed(0)} KB/s`;
  return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB/s`;
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0 s";
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) return `${totalSeconds} s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) return `${minutes} min ${seconds} s`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${minutes % 60} min`;
}

export function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return "Estimating…";
  if (seconds < 1) return "Almost done";
  if (seconds < 60) return `${Math.ceil(seconds)} s left`;
  return `${formatDuration(seconds * 1000)} left`;
}

export function progressPercent(done: number, total: number): number {
  if (!Number.isFinite(done) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((done / total) * 100)));
}

export function formatPairingCode(code: string): string {
  const digits = code.replace(/\D/g, "");
  if (digits.length === 6) return `${digits.slice(0, 3)} ${digits.slice(3)}`;
  return code;
}

export function readableReason(reason: string): string {
  if (reason.startsWith("invalid-name:")) {
    return `Invalid Windows name (${reason.slice("invalid-name:".length)})`;
  }
  const known: Record<string, string> = {
    symlink: "Symbolic link",
    unreadable: "Could not read",
    duplicate: "Duplicate name",
    "unicode-normalized": "Unicode name normalized",
    changed_since_scan: "Changed after scan",
    changed_during_send: "Changed during send",
  };
  if (known[reason]) return known[reason];
  if (reason.startsWith("unreadable:")) return `Could not read (${reason.slice(11)})`;
  if (reason.startsWith("open_failed:")) return `Could not open (${reason.slice(12)})`;
  return reason.replace(/_/g, " ");
}
