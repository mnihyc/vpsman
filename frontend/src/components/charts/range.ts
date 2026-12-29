import { wallParts } from "./timeLabels";

/** Ranges every monitoring endpoint understands. */
export type MonitoringWindow =
  | "15m"
  | "1h"
  | "8h"
  | "1d"
  | "7d"
  | "30d"
  | "90d"
  | "180d"
  | "1y"
  | "all"
  | "custom";

export type PresetWindow = Exclude<MonitoringWindow, "custom">;

export type ChartRange =
  | { endUnix: number; startUnix: number; window: "custom" }
  | { window: PresetWindow };

export type RangeOption = {
  label: string;
  /** Spoken name, also used in sentences: "No data in the last 7 days". */
  name: string;
  value: PresetWindow;
};

export const RANGE_OPTIONS: readonly RangeOption[] = [
  { label: "15m", name: "Last 15 minutes", value: "15m" },
  { label: "1h", name: "Last hour", value: "1h" },
  { label: "8h", name: "Last 8 hours", value: "8h" },
  { label: "1d", name: "Last day", value: "1d" },
  { label: "7d", name: "Last 7 days", value: "7d" },
  { label: "30d", name: "Last 30 days", value: "30d" },
  { label: "90d", name: "Last 90 days", value: "90d" },
  { label: "180d", name: "Last 180 days", value: "180d" },
  { label: "1y", name: "Last year", value: "1y" },
  { label: "All", name: "All history", value: "all" },
];

const DAY = 24 * 60 * 60;
/** The API refuses an end further ahead than this. */
const FUTURE_TOLERANCE_SECS = 300;

export function rangeName(
  range: ChartRange,
  timeZone: string | null = null,
): string {
  if (range.window !== "custom") {
    return (
      RANGE_OPTIONS.find((option) => option.value === range.window)?.name ??
      range.window
    );
  }
  return `${customEdge(range.startUnix, range.endUnix, timeZone)} to ${customEdge(range.endUnix, range.startUnix, timeZone)}`;
}

/** Leaves out the year unless the range or today makes it ambiguous. */
function customEdge(
  unix: number,
  otherUnix: number,
  timeZone: string | null,
): string {
  const thisYear = new Date().getFullYear();
  const withYear =
    wallParts(unix, timeZone).year !== thisYear ||
    wallParts(otherUnix, timeZone).year !== thisYear;
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
    ...(timeZone ? { timeZone } : {}),
  }).format(new Date(unix * 1000));
}

/** Value for a datetime-local field, in the zone the person reads times in. */
export function zonedInputValue(unix: number, timeZone: string | null): string {
  const parts = wallParts(unix, timeZone);
  const pad = (value: number, size = 2) => String(value).padStart(size, "0");
  return `${pad(parts.year, 4)}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}`;
}

/** Reads a datetime-local field back. Null when it is empty or incomplete. */
export function parseZonedInput(
  value: string,
  timeZone: string | null,
): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value.trim());
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const wall = Date.UTC(year, month - 1, day, hour, minute) / 1000;
  if (!Number.isFinite(wall)) return null;
  // The offset depends on the moment being looked for, so refine it once.
  const guess = wall - zoneOffsetSecs(wall, timeZone);
  return wall - zoneOffsetSecs(guess, timeZone);
}

function zoneOffsetSecs(unix: number, timeZone: string | null): number {
  const parts = wallParts(unix, timeZone);
  return (
    Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    ) /
      1000 -
    unix
  );
}

/** Says what is wrong with a custom range, or null when it can be used. */
export function customRangeError({
  endUnix,
  maxDays,
  nowUnix = Math.floor(Date.now() / 1000),
  startUnix,
}: {
  endUnix: number | null;
  maxDays: number;
  nowUnix?: number;
  startUnix: number | null;
}): string | null {
  if (startUnix === null) return "Choose a start date and time.";
  if (endUnix === null) return "Choose an end date and time.";
  if (startUnix >= endUnix) return "The start must be before the end.";
  if (endUnix > nowUnix + FUTURE_TOLERANCE_SECS) {
    return "The end cannot be in the future.";
  }
  if (endUnix - startUnix > maxDays * DAY) {
    return maxDays >= 730
      ? `Choose at most ${Math.floor(maxDays / 365)} years.`
      : `Choose at most ${maxDays} days.`;
  }
  return null;
}

export function sameRange(left: ChartRange, right: ChartRange): boolean {
  if (left.window !== right.window) return false;
  return (
    left.window !== "custom" ||
    right.window !== "custom" ||
    (left.startUnix === right.startUnix && left.endUnix === right.endUnix)
  );
}
