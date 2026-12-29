import { wallParts } from "../components/charts/timeLabels";
import type { HistoryRange, TrafficSample } from "./history";

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Bar widths that have a name: a minute, an hour, a day, a week. */
const BAR_STEPS: ReadonlyArray<{ name: string; secs: number }> = [
  { name: "minute", secs: MINUTE },
  { name: "5 minutes", secs: 5 * MINUTE },
  { name: "15 minutes", secs: 15 * MINUTE },
  { name: "30 minutes", secs: 30 * MINUTE },
  { name: "hour", secs: HOUR },
  { name: "3 hours", secs: 3 * HOUR },
  { name: "6 hours", secs: 6 * HOUR },
  { name: "12 hours", secs: 12 * HOUR },
  { name: "day", secs: DAY },
  { name: "week", secs: 7 * DAY },
  { name: "30 days", secs: 30 * DAY },
];

/**
 * More bars than this melt into each other in a chart of half the page width.
 * It gives a week in steps of 3 hours and a month in days. Ninety daily bars
 * are worth it: a day is what people compare.
 */
const MOST_BARS = 56;
const MOST_DAILY_BARS = 95;

export type TrafficBars = {
  /** "hour", "day": completes "Traffic per …". */
  per: string;
  range: { endUnix: number; startUnix: number; stepSecs: number };
  received: Array<number | null>;
  /** Buckets left out of the sums because a counter started again. */
  resets: number;
  sent: Array<number | null>;
  times: number[];
  total: Array<number | null>;
};

/**
 * Adds up measured volume into bars people can compare. Days begin at the
 * person's midnight. A bar is empty only when nothing in it was measured.
 */
export function trafficBars(
  samples: readonly TrafficSample[],
  range: HistoryRange,
  timeZone: string | null,
): TrafficBars {
  const span = range.endUnix - range.startUnix;
  const step =
    BAR_STEPS.find(
      ({ secs }) =>
        secs >= range.trafficStepSecs &&
        secs % range.trafficStepSecs === 0 &&
        span / secs <= (secs === DAY ? MOST_DAILY_BARS : MOST_BARS),
    ) ?? BAR_STEPS[BAR_STEPS.length - 1];
  const shift = barShift(range.endUnix, step.secs, timeZone);
  const barAt = (unix: number) =>
    Math.floor((unix + shift) / step.secs) * step.secs - shift;
  const bars = new Map<
    number,
    { received: number | null; sent: number | null; total: number | null }
  >();
  let resets = 0;
  for (const sample of samples) {
    const at = barAt(sample.at);
    const bar = bars.get(at) ?? { received: null, sent: null, total: null };
    bar.received = add(bar.received, sample.received);
    bar.sent = add(bar.sent, sample.sent);
    bar.total = add(bar.total, sample.total);
    bars.set(at, bar);
    if (sample.resets > 0) resets += 1;
  }
  const rows = [...bars].sort(([left], [right]) => left - right);
  return {
    per: step.name,
    range: {
      endUnix: range.endUnix,
      startUnix: barAt(range.startUnix),
      stepSecs: step.secs,
    },
    received: rows.map(([, bar]) => bar.received),
    resets,
    sent: rows.map(([, bar]) => bar.sent),
    times: rows.map(([at]) => at),
    total: rows.map(([, bar]) => bar.total),
  };
}

/** Moves bar edges so that days start at local midnight, weeks on Monday. */
function barShift(
  unix: number,
  stepSecs: number,
  timeZone: string | null,
): number {
  const wall = wallParts(unix, timeZone);
  const offset =
    Date.UTC(
      wall.year,
      wall.month - 1,
      wall.day,
      wall.hour,
      wall.minute,
      wall.second,
    ) /
      1000 -
    Math.floor(unix);
  // 1 January 1970 was a Thursday, three days after a Monday.
  return offset + (stepSecs === 7 * DAY ? 3 * DAY : 0);
}

function add(sum: number | null, value: number | null): number | null {
  return value === null ? sum : (sum ?? 0) + value;
}
