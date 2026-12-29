import type { FleetAlertRecord } from "../../types";

/** The control plane returns at most this many past alerts per request. */
export const HISTORY_PAGE = 200;

export type HistoryRange = "24h" | "30d" | "7d" | "90d" | "newest";

const HOUR = 3_600;
const RANGE_SECONDS: Record<Exclude<HistoryRange, "newest">, number> = {
  "24h": 24 * HOUR,
  "30d": 30 * 24 * HOUR,
  "7d": 7 * 24 * HOUR,
  "90d": 90 * 24 * HOUR,
};

export const RANGE_OPTIONS: ReadonlyArray<{
  label: string;
  value: HistoryRange;
}> = [
  { label: "Newest", value: "newest" },
  { label: "Last 24 hours", value: "24h" },
  { label: "Last 7 days", value: "7d" },
  { label: "Last 30 days", value: "30d" },
  { label: "Last 90 days", value: "90d" },
];

export type HistoryFilter = {
  category: string;
  clientId: string | null;
  range: HistoryRange;
  severity: string;
};

/** The start of a range, fixed when it is chosen so that pages fit together. */
export function rangeStart(range: HistoryRange, nowUnix: number): number | null {
  return range === "newest" ? null : nowUnix - RANGE_SECONDS[range];
}

/** One page, newest first by when the alert started. */
export function historyPath(
  filter: HistoryFilter,
  startUnix: number | null,
  endUnix: number | null,
): string {
  const query = new URLSearchParams({
    include_muted: "true",
    limit: String(HISTORY_PAGE),
  });
  if (filter.clientId) query.set("client_id", filter.clientId);
  if (filter.severity) query.set("severity", filter.severity);
  if (filter.category) query.set("category", filter.category);
  if (startUnix !== null) query.set("start_unix", String(startUnix));
  if (endUnix !== null) query.set("end_unix", String(endUnix));
  return `/api/v1/fleet-alert-history?${query.toString()}`;
}

/**
 * Where the next older page ends. Alerts can start within the same second, so
 * the second of the oldest one is asked for again and repeats are dropped. Only
 * when a full page brought nothing new does it move past that second.
 */
export function nextEnd(
  rows: readonly FleetAlertRecord[],
  previousEnd: number | null,
): number | null {
  const starts = rows
    .map((alert) => Date.parse(alert.lifecycle?.triggered_at ?? ""))
    .filter(Number.isFinite);
  if (starts.length === 0) return null;
  const oldest = Math.min(...starts) / 1000;
  const end = Math.ceil(oldest);
  return previousEnd !== null && end >= previousEnd
    ? Math.floor(Math.min(oldest, previousEnd - 1))
    : end;
}

export function newestFirst(
  left: FleetAlertRecord,
  right: FleetAlertRecord,
): number {
  return (
    startOf(right) - startOf(left) || right.id.localeCompare(left.id)
  );
}

function startOf(alert: FleetAlertRecord): number {
  const time = Date.parse(alert.lifecycle?.triggered_at ?? "");
  return Number.isFinite(time) ? time : 0;
}

/** Live rows that belong to the chosen filter, without asking again. */
export function matchesHistory(
  alert: FleetAlertRecord,
  filter: HistoryFilter,
  startUnix: number | null,
): boolean {
  return (
    (!filter.clientId || alert.client_id === filter.clientId) &&
    (!filter.severity || alert.severity === filter.severity) &&
    (!filter.category || alert.category === filter.category) &&
    (startUnix === null || startOf(alert) >= startUnix * 1000)
  );
}
