import type { ChartRange, PresetWindow } from "../components/charts/range";

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const WINDOW_SECS: Record<Exclude<PresetWindow, "all">, number> = {
  "15m": 15 * MINUTE,
  "1h": HOUR,
  "8h": 8 * HOUR,
  "1d": DAY,
  "7d": 7 * DAY,
  "30d": 30 * DAY,
  "90d": 90 * DAY,
  "180d": 180 * DAY,
  "1y": 365 * DAY,
};

/**
 * Buckets people read easily. Every step from an hour down divides an hour,
 * so the hourly traffic history of older days fits without being split.
 */
const ROUND_STEPS: readonly number[] = [
  ...[1, 2, 5, 10, 15, 30].map((minutes) => minutes * MINUTE),
  ...[1, 2, 3, 4, 6, 12].map((hours) => hours * HOUR),
  ...[1, 2, 7, 14, 30].map((days) => days * DAY),
];

/** One more sample than planned is fine; a coarser step would lose detail. */
const POINT_TOLERANCE = 1.05;

/** Samples across one full-width chart: about one every three pixels. */
export const DETAILED_POINTS = 360;
/** Samples for each of several servers compared in one chart. */
export const COMPARED_POINTS = 180;

/** Length of a range in seconds. Null for "all", whose start is not known. */
function rangeSpanSecs(range: ChartRange): number | null {
  if (range.window === "custom") return range.endUnix - range.startUnix;
  return range.window === "all" ? null : WINDOW_SECS[range.window];
}

/** The range charts begin with when there is more than this to show. */
export const DEFAULT_RANGE: ChartRange = { window: "1d" };

const SHORTER_THAN_DEFAULT = ["15m", "1h", "8h"] as const;

/** The shortest usual range, up to a day, that holds all that was measured. */
export function firstRange(
  startUnix: number | null,
  endUnix: number,
): ChartRange {
  const age =
    startUnix === null ? Number.POSITIVE_INFINITY : endUnix - startUnix;
  const window = SHORTER_THAN_DEFAULT.find((name) => age <= WINDOW_SECS[name]);
  return window ? { window } : DEFAULT_RANGE;
}

/** The finest round step that needs no more than `maxPoints` samples. */
export function roundStep(spanSecs: number, maxPoints: number): number {
  return (
    ROUND_STEPS.find(
      (step) => spanSecs / step <= maxPoints * POINT_TOLERANCE,
    ) ?? ROUND_STEPS[ROUND_STEPS.length - 1]
  );
}

/**
 * Number of points to ask the API for. It divides the range by this number,
 * so the right number gives buckets such as "09:50 to 10:00".
 */
export function requestPoints(range: ChartRange, maxPoints: number): number {
  const span = rangeSpanSecs(range);
  if (span === null) return maxPoints + 1;
  return Math.max(2, Math.ceil(span / roundStep(span, maxPoints)) + 1);
}

export type HistoryProjection = "ping" | "resources";

/** Query of GET /api/v1/clients/{id}/monitoring. */
export function historyQuery(
  range: ChartRange,
  projection: HistoryProjection,
  maxPoints: number,
): string {
  const params = new URLSearchParams({
    points: String(requestPoints(range, maxPoints)),
    projection,
    window: range.window,
  });
  if (range.window === "custom") {
    params.set("start_unix", String(range.startUnix));
    params.set("end_unix", String(range.endUnix));
  }
  return params.toString();
}

/**
 * How often a chart asks again. Nothing changes in a week-long chart within
 * seconds, and a custom range that ended does not change at all.
 */
export function historyRefreshMs(
  range: ChartRange,
  liveMs: number,
): number | null {
  switch (range.window) {
    case "15m":
      return liveMs;
    case "1h":
    case "8h":
      return Math.max(liveMs, MINUTE * 1000);
    case "custom":
      return null;
    default:
      return 5 * MINUTE * 1000;
  }
}

/**
 * Finest step the control plane still keeps for a time that long ago. Mirrors
 * `retained_resolution_for_age` in routes_monitoring.rs; answers that do not
 * carry their own step need it to tell a gap from a coarser history.
 */
export function keptStep(ageSecs: number): number {
  if (ageSecs <= 2 * DAY) return MINUTE;
  if (ageSecs <= 8 * DAY) return 5 * MINUTE;
  if (ageSecs <= 31 * DAY) return 30 * MINUTE;
  if (ageSecs <= 91 * DAY) return HOUR;
  if (ageSecs <= 181 * DAY) return 3 * HOUR;
  return ageSecs <= 366 * DAY ? 6 * HOUR : DAY;
}

/** The same for counted traffic: by the minute for a day, then by the hour. */
export function keptTrafficStep(ageSecs: number): number {
  return ageSecs <= DAY ? MINUTE : Math.max(HOUR, keptStep(ageSecs));
}
