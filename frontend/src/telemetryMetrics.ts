export type ByteUnitDisplayMode = "decimal" | "binary";

export const INTERFACE_RATE_HELP =
  "Average speed over the last interval, on the interfaces chosen for this server. A short burst can be higher.";

export function formatByteRateFromBitsPerSecond(
  value: number | null | undefined,
  mode: ByteUnitDisplayMode = "decimal",
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "No data";
  }
  const units =
    mode === "binary"
      ? ["B/s", "KiB/s", "MiB/s", "GiB/s", "TiB/s"]
      : ["B/s", "KB/s", "MB/s", "GB/s", "TB/s"];
  const base = mode === "binary" ? 1024 : 1_000;
  let scaled = Math.max(0, value) / 8;
  let unit = 0;
  while (scaled >= base && unit < units.length - 1) {
    scaled /= base;
    unit += 1;
  }
  if (scaled === 0) {
    return `0 ${units[unit]}`;
  }
  const display =
    unit === 0
      ? scaled >= 10
        ? Math.round(scaled).toString()
        : scaled.toFixed(1)
      : scaled.toFixed(1);
  return `${display} ${units[unit]}`;
}

export function formatByteCount(
  value: number | null | undefined,
  mode: ByteUnitDisplayMode = "decimal",
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "No data";
  }
  const units =
    mode === "binary"
      ? ["B", "KiB", "MiB", "GiB", "TiB"]
      : ["B", "KB", "MB", "GB", "TB"];
  const base = mode === "binary" ? 1024 : 1_000;
  let scaled = Math.max(0, value);
  let unit = 0;
  while (scaled >= base && unit < units.length - 1) {
    scaled /= base;
    unit += 1;
  }
  return `${scaled >= 10 || unit === 0 ? Math.round(scaled) : scaled.toFixed(1)} ${units[unit]}`;
}

export function formatUptime(value: number | null | undefined): string {
  if (
    value === null ||
    value === undefined ||
    !Number.isFinite(value) ||
    value < 0
  ) {
    return "-";
  }
  const seconds = Math.floor(value);
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m`;
  return `${seconds}s`;
}
