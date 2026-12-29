import { FILE_BROWSER_ARCHIVE_LIMIT_BYTES } from "../../../fileBrowser";
import { MAX_CHUNKED_FILE_PUSH_BYTES } from "../../../fileTransfer";
import {
  MAX_BROWSER_RESUMABLE_DOWNLOAD_BYTES,
  MAX_BROWSER_RESUMABLE_UPLOAD_BYTES,
  MAX_BROWSER_STREAMING_RESUMABLE_DOWNLOAD_BYTES,
  MAX_FILE_TRANSFER_RATE_LIMIT_KBPS,
} from "../../../resumableFileTransfer";

/**
 * How a file travels. Small files go in one job; larger ones in many small
 * parts that can be stopped and resumed. The person never has to choose.
 */
export type TransferPlan =
  /** One job, answered when it is complete. */
  | { kind: "single" }
  /** Many parts, with progress, stop and resume. */
  | { kind: "parts"; save: "browser" | "disk" }
  | { kind: "refused"; reason: string };

type FormatBytes = (bytes: number) => string;

export function uploadPlan(
  sizeBytes: number,
  options: { rateLimitKbps: number },
  formatBytes: FormatBytes,
): TransferPlan {
  if (sizeBytes > MAX_BROWSER_RESUMABLE_UPLOAD_BYTES) {
    return {
      kind: "refused",
      reason: `Files larger than ${formatBytes(MAX_BROWSER_RESUMABLE_UPLOAD_BYTES)} cannot be uploaded here. Fetch it from the server with curl or rsync in a terminal.`,
    };
  }
  // Only the parted transfer knows a speed limit, and it cannot be empty.
  return sizeBytes > MAX_CHUNKED_FILE_PUSH_BYTES ||
    (options.rateLimitKbps > 0 && sizeBytes > 0)
    ? { kind: "parts", save: "browser" }
    : { kind: "single" };
}

export function downloadPlan(
  sizeBytes: number,
  options: {
    canSaveToDisk: boolean;
    rateLimitKbps: number;
  },
  formatBytes: FormatBytes,
): TransferPlan {
  if (sizeBytes > MAX_BROWSER_STREAMING_RESUMABLE_DOWNLOAD_BYTES) {
    return {
      kind: "refused",
      reason: `Files larger than ${formatBytes(MAX_BROWSER_STREAMING_RESUMABLE_DOWNLOAD_BYTES)} cannot be downloaded here. Copy it with rsync or scp instead.`,
    };
  }
  if (sizeBytes > MAX_BROWSER_RESUMABLE_DOWNLOAD_BYTES) {
    return options.canSaveToDisk
      ? { kind: "parts", save: "disk" }
      : {
          kind: "refused",
          reason: `This browser can only keep files up to ${formatBytes(MAX_BROWSER_RESUMABLE_DOWNLOAD_BYTES)}. Use Chrome or Edge, which write larger files straight to disk.`,
        };
  }
  return sizeBytes > FILE_BROWSER_ARCHIVE_LIMIT_BYTES ||
    (options.rateLimitKbps > 0 && sizeBytes > 0)
    ? { kind: "parts", save: "browser" }
    : { kind: "single" };
}

/* Speed --------------------------------------------------------------------- */

const FASTEST_LIMIT_MBPS = MAX_FILE_TRANSFER_RATE_LIMIT_KBPS / 1_000;
/** Slower than this, one part takes longer than anybody waits for it. */
const SLOWEST_LIMIT_MBPS = 0.1;

/** Megabits as in all network figures of the console; empty means no limit. */
export function readSpeedLimit(text: string): {
  kbps: number;
  problem: string | null;
} {
  const trimmed = text.trim().replace(",", ".");
  if (!trimmed) return { kbps: 0, problem: null };
  const mbps = Number(trimmed);
  return mbps >= SLOWEST_LIMIT_MBPS && mbps <= FASTEST_LIMIT_MBPS
    ? { kbps: Math.round(mbps * 1_000), problem: null }
    : {
        kbps: 0,
        problem: `Enter a number from ${SLOWEST_LIMIT_MBPS} to ${FASTEST_LIMIT_MBPS.toLocaleString("en-US")}, or leave it empty.`,
      };
}

/** "20 Mbps", or null without a limit. */
export function speedLimitText(kbps: number | null): string | null {
  return kbps ? `${(kbps / 1_000).toLocaleString("en-US")} Mbps` : null;
}

export type SpeedSample = { atMs: number; bytes: number };

const SPEED_WINDOW_MS = 10_000;

/** Keeps the samples of the last ten seconds, plus the one before them. */
export function withSpeedSample(
  samples: readonly SpeedSample[],
  sample: SpeedSample,
): SpeedSample[] {
  const kept = [...samples, sample];
  while (kept.length > 2 && kept[1].atMs < sample.atMs - SPEED_WINDOW_MS) {
    kept.shift();
  }
  return kept;
}

/** Bytes per second over the last ten seconds, null before there is a trend. */
export function currentSpeed(samples: readonly SpeedSample[]): number | null {
  const first = samples[0];
  const last = samples[samples.length - 1];
  if (!first || !last || last.atMs - first.atMs < 1_000) return null;
  const speed = ((last.bytes - first.bytes) * 1_000) / (last.atMs - first.atMs);
  return speed > 0 ? speed : null;
}

/** "4 min left", rounded so that it does not jump with every part. */
export function timeLeftText(
  bytesLeft: number,
  bytesPerSecond: number | null,
): string | null {
  if (bytesPerSecond === null || bytesLeft <= 0) return null;
  const seconds = bytesLeft / bytesPerSecond;
  if (seconds < 10) return "a few seconds left";
  if (seconds < 60) return `${Math.ceil(seconds / 10) * 10} s left`;
  if (seconds < 3_600) return `${Math.ceil(seconds / 60)} min left`;
  return `${(Math.ceil(seconds / 360) / 10).toLocaleString("en-US")} h left`;
}
