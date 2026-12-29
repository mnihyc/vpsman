/** Exact amounts for settings. Measured values use `telemetryMetrics`. */

const DURATIONS: ReadonlyArray<readonly [seconds: number, name: string]> = [
  [86_400, "day"],
  [3_600, "hour"],
  [60, "minute"],
  [1, "second"],
];

const SIZES: ReadonlyArray<readonly [bytes: number, name: string]> = [
  [1024 ** 4, "TiB"],
  [1024 ** 3, "GiB"],
  [1024 ** 2, "MiB"],
  [1024, "KiB"],
];

/** "15 seconds", "1 hour 30 minutes". Never rounds. */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return String(seconds);
  if (seconds < 1) return `${seconds} seconds`;
  const parts: string[] = [];
  let rest = Math.round(seconds);
  for (const [size, name] of DURATIONS) {
    const amount = Math.floor(rest / size);
    if (amount === 0) continue;
    rest -= amount * size;
    parts.push(`${amount} ${name}${amount === 1 ? "" : "s"}`);
  }
  return parts.join(" ");
}

/** "128 MiB". Falls back to plain bytes when no unit is exact enough. */
export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return String(bytes);
  for (const [size, name] of SIZES) {
    if (bytes < size) continue;
    const amount = Math.round((bytes / size) * 100) / 100;
    if (Math.round(amount * size) === bytes) return `${amount} ${name}`;
  }
  return `${bytes.toLocaleString("en-US")} bytes`;
}

export const SIZE_UNITS = [
  { bytes: 1, label: "bytes" },
  { bytes: 1024, label: "KiB" },
  { bytes: 1024 ** 2, label: "MiB" },
  { bytes: 1024 ** 3, label: "GiB" },
  { bytes: 1024 ** 4, label: "TiB" },
] as const;
