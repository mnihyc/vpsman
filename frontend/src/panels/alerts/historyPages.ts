import { apiPost } from "../../api";
import type { AuthSession } from "../../authSession";
import type { FleetAlertEventPage, FleetAlertRecord } from "../../types";

/** Match the size of the live history in a fleet snapshot. */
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
export function rangeStart(
  range: HistoryRange,
  nowUnix: number,
): number | null {
  return range === "newest" ? null : nowUnix - RANGE_SECONDS[range];
}

type AlertPageFilter = {
  view: "history" | "current" | "conditions";
  client_ids?: string[];
  category?: string;
  severity?: string;
  start_unix?: number | null;
};

/** A policy evaluation may start hundreds of incidents together. Only
 * the server cursor preserves the exact timestamp and episode tie-breaker. */
export async function alertPage(
  session: AuthSession | null,
  filter: AlertPageFilter,
  cursor: string | null,
  signal: AbortSignal,
) {
  const page = await apiPost<FleetAlertEventPage>(
    "/api/v1/fleet-alerts/search",
    session,
    {
      ...filter,
      include_muted: true,
      cursor,
      // Preserve the usual size for interactive history. Live conditions are
      // collected across pages, so use the same batch size as the event feed.
      limit: filter.view === "history" ? HISTORY_PAGE : 1000,
    },
    signal,
  );
  if (
    !Array.isArray(page.items) ||
    typeof page.has_more !== "boolean" ||
    (page.has_more
      ? !page.next_cursor || page.next_cursor === cursor || !page.items.length
      : page.next_cursor !== null)
  ) {
    throw new Error(
      "The control plane returned an incomplete alert page. Try again.",
    );
  }
  return page;
}

export function newestFirst(
  left: FleetAlertRecord,
  right: FleetAlertRecord,
): number {
  return startOf(right) - startOf(left) || right.id.localeCompare(left.id);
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
