const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Steps a time axis may use, in seconds. Months and years are nominal. */
export const TIME_STEPS: readonly number[] = [
  ...[1, 2, 5, 10, 15, 30].map((minutes) => minutes * MINUTE),
  ...[1, 2, 3, 6, 12].map((hours) => hours * HOUR),
  ...[1, 2, 3, 7, 14].map((days) => days * DAY),
  ...[1, 2, 3, 6].map((months) => months * 30 * DAY),
  ...[1, 2, 5].map((years) => years * 365 * DAY),
];

/**
 * Labels for the ticks of a time axis. Hours carry the date once a day
 * begins, months carry the year once a year begins.
 */
export function formatTimeTicks(
  ticks: readonly number[],
  stepSecs: number,
  timeZone: string | null,
): string[] {
  if (stepSecs >= 365 * DAY) {
    return ticks.map((tick) => format(tick, { year: "numeric" }, timeZone));
  }
  if (stepSecs >= 28 * DAY) {
    return ticks.map((tick, index) =>
      format(
        tick,
        index === 0 || wallParts(tick, timeZone).month === 1
          ? { month: "short", year: "numeric" }
          : { month: "short" },
        timeZone,
      ),
    );
  }
  if (stepSecs >= DAY) {
    return ticks.map((tick) =>
      format(tick, { day: "numeric", month: "short" }, timeZone),
    );
  }
  return ticks.map((tick) => {
    const { hour, minute } = wallParts(tick, timeZone);
    return hour === 0 && minute === 0
      ? format(tick, { day: "numeric", month: "short" }, timeZone)
      : format(tick, clock(), timeZone);
  });
}

/**
 * The moment or span one sample stands for. A bucket names both ends, because
 * its value is an average over that time and not a reading at its start.
 */
export function formatSampleTime(
  unix: number,
  stepSecs: number | undefined,
  timeZone: string | null,
  now = Date.now(),
): string {
  const year =
    wallParts(unix, timeZone).year !== wallParts(now / 1000, timeZone).year
      ? ({ year: "numeric" } as const)
      : {};
  const date = { day: "numeric", month: "short", ...year } as const;
  if (stepSecs !== undefined && stepSecs >= DAY) {
    const from = format(unix, date, timeZone);
    if (stepSecs === DAY) return from;
    return `${from} to ${format(unix + stepSecs - DAY, date, timeZone)}`;
  }
  const time = clock();
  if (stepSecs !== undefined && stepSecs >= MINUTE) {
    const start = format(unix, { ...date, ...time }, timeZone);
    return stepSecs === MINUTE
      ? start
      : `${start} to ${format(unix + stepSecs, time, timeZone)}`;
  }
  return format(unix, { ...date, ...time, second: "2-digit" }, timeZone);
}

/** "5 min", "3 h", "1 day": the length of a bucket in its largest unit. */
export function spokenStep(stepSecs: number): string {
  if (stepSecs >= DAY && stepSecs % DAY === 0) {
    const days = stepSecs / DAY;
    return days === 1 ? "1 day" : `${days} days`;
  }
  return stepSecs >= HOUR && stepSecs % HOUR === 0
    ? `${stepSecs / HOUR} h`
    : `${Math.max(1, Math.round(stepSecs / MINUTE))} min`;
}

/** "09:05" where a day has 24 hours, "9:05 AM" where it has twice 12. */
function clock(): Intl.DateTimeFormatOptions {
  const twelve = formatter(undefined, { hour: "numeric" }).resolvedOptions()
    .hour12;
  return { hour: twelve ? "numeric" : "2-digit", minute: "2-digit" };
}

export type WallParts = {
  day: number;
  hour: number;
  minute: number;
  month: number;
  second: number;
  year: number;
};

/** The clock on the wall in a time zone. Null means the browser's zone. */
export function wallParts(unix: number, timeZone: string | null): WallParts {
  const parts = formatter("en-GB", {
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
    month: "2-digit",
    second: "2-digit",
    year: "numeric",
    ...(timeZone ? { timeZone } : {}),
  }).formatToParts(new Date(unix * 1000));
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  return {
    day: read("day"),
    hour: read("hour"),
    minute: read("minute"),
    month: read("month"),
    second: read("second"),
    year: read("year"),
  };
}

function format(
  unix: number,
  options: Intl.DateTimeFormatOptions,
  timeZone: string | null,
): string {
  return formatter(undefined, {
    ...options,
    ...(timeZone ? { timeZone } : {}),
  }).format(new Date(unix * 1000));
}

/** Creating a formatter is slow; an axis needs the same few again and again. */
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(
  locale: string | undefined,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const key = `${locale ?? ""}${JSON.stringify(options)}`;
  let cached = formatters.get(key);
  if (!cached) {
    cached = new Intl.DateTimeFormat(locale, options);
    formatters.set(key, cached);
  }
  return cached;
}
