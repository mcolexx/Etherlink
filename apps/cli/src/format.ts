export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  if (unit === 0) return `${Math.round(value)} B`;
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unit]}`;
}

export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours} h ${minutes} min`;
  if (minutes > 0) return `${minutes} min ${seconds} s`;
  return `${seconds} s`;
}

export function formatEta(seconds: number | null): string {
  if (seconds === null) return "--";
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

export function progressLine(
  label: string,
  progress: {
    filesDone: number;
    totalFiles: number;
    bytesDone: number;
    totalBytes: number;
    speedBytesPerSec: number;
    etaSeconds: number | null;
    currentFile?: string | null;
  },
): string {
  const percent =
    progress.totalBytes > 0
      ? Math.min(100, Math.floor((progress.bytesDone / progress.totalBytes) * 100))
      : progress.totalFiles > 0
        ? Math.floor((progress.filesDone / progress.totalFiles) * 100)
        : 100;
  const file = progress.currentFile ? ` · ${progress.currentFile}` : "";
  return `${label} ${percent}% · ${progress.filesDone}/${progress.totalFiles} files · ${formatBytes(progress.speedBytesPerSec)}/s · ETA ${formatEta(progress.etaSeconds)}${file}`;
}
