import { timestampMillis } from "../../utils";

export type ChartTime = number | string;

export type ChartRangeBounds = {
  endUnix: number;
  startUnix: number;
  /** Width of one bucket. Without it samples count as single readings. */
  stepSecs?: number;
};

export type ChartFrame = {
  /** One column per series, aligned with `times`. */
  columns: Array<Array<number | null>>;
  /** First and last moment the time axis shows. */
  domain: [number, number];
  /** False for rows added only to break a line where samples are missing. */
  sampled: boolean[];
  /** Unix seconds, ascending. */
  times: number[];
};

/** Longer than this many buckets between two samples means some are missing. */
const GAP_AFTER_STEPS = 1.5;

/**
 * Lines up the series on one time axis. Missing samples stay missing: a line
 * breaks there and is never drawn through, and the axis always spans the
 * chosen range, so a week with one day of data looks like one day of data.
 */
export function buildChartFrame(
  times: ReadonlyArray<ChartTime>,
  columns: ReadonlyArray<ReadonlyArray<number | null | undefined>>,
  range?: ChartRangeBounds,
): ChartFrame {
  const rows = times
    .map((time, index) => ({ index, unix: toUnix(time) }))
    .filter((row) => Number.isFinite(row.unix))
    .sort((left, right) => left.unix - right.unix);
  const frame: ChartFrame = {
    columns: columns.map(() => []),
    domain: [0, 0],
    sampled: [],
    times: [],
  };
  const breakAfter = range?.stepSecs
    ? range.stepSecs * GAP_AFTER_STEPS
    : Number.POSITIVE_INFINITY;
  for (const row of rows) {
    const last = frame.times[frame.times.length - 1];
    if (last === row.unix) {
      // Two samples for one moment: the later one wins, as in the API.
      columns.forEach((column, series) => {
        const value = finite(column[row.index]);
        if (value !== null) {
          frame.columns[series][frame.times.length - 1] = value;
        }
      });
      continue;
    }
    if (last !== undefined && range?.stepSecs && row.unix - last > breakAfter) {
      pushRow(frame, last + range.stepSecs, false, () => null);
    }
    pushRow(frame, row.unix, true, (series) =>
      finite(columns[series][row.index]),
    );
  }
  frame.domain = chartDomain(frame.times, range);
  return frame;
}

function pushRow(
  frame: ChartFrame,
  unix: number,
  sampled: boolean,
  value: (series: number) => number | null,
) {
  frame.times.push(unix);
  frame.sampled.push(sampled);
  frame.columns.forEach((column, series) => column.push(value(series)));
}

function chartDomain(
  times: readonly number[],
  range?: ChartRangeBounds,
): [number, number] {
  const first = times[0];
  const last = times[times.length - 1];
  if (range) {
    // A clock ahead of the server must not push the newest sample off the edge.
    return [range.startUnix, Math.max(range.endUnix, last ?? range.endUnix)];
  }
  if (first === undefined || last === undefined) return [0, 1];
  // One sample has no width of its own; half an hour each side frames it.
  return first === last ? [first - 1800, last + 1800] : [first, last];
}

/** Samples with nothing on either side. A line cannot show them; a dot can. */
export function isolatedIndexes(
  column: ReadonlyArray<number | null>,
): number[] {
  const isolated: number[] = [];
  column.forEach((value, index) => {
    if (
      value !== null &&
      (column[index - 1] ?? null) === null &&
      (column[index + 1] ?? null) === null
    ) {
      isolated.push(index);
    }
  });
  return isolated;
}

export function presentIndexes(column: ReadonlyArray<number | null>): number[] {
  return column.flatMap((value, index) => (value === null ? [] : [index]));
}

/** Newest value of a series, however long ago that was. */
export function latestValue(
  column: ReadonlyArray<number | null>,
): number | null {
  for (let index = column.length - 1; index >= 0; index -= 1) {
    if (column[index] !== null) return column[index];
  }
  return null;
}

/** The next real sample in a direction, skipping rows that only break a line. */
export function nextSampledIndex(
  frame: ChartFrame,
  from: number,
  direction: -1 | 1,
  count = 1,
): number {
  let index = from;
  let left = count;
  while (left > 0) {
    let next = index + direction;
    while (next >= 0 && next < frame.times.length && !frame.sampled[next]) {
      next += direction;
    }
    if (next < 0 || next >= frame.times.length) break;
    index = next;
    left -= 1;
  }
  return index;
}

function toUnix(time: ChartTime): number {
  return typeof time === "number"
    ? time
    : Math.round(timestampMillis(time) / 1000);
}

function finite(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
