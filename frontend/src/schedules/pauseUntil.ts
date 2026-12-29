/**
 * "Pause until": quick choices and the conversion between a date typed in the
 * operator's time zone and the instant that is signed and sent.
 */

export const PAUSE_REASON_MAX_LENGTH = 240;

/** "2026-01-12T09:00", the value of a datetime-local input. */
type WallTime = string;

type WallParts = {
  day: number;
  hour: number;
  minute: number;
  month: number;
  weekday: number;
  year: number;
};

/** What the clock on the wall shows at an instant. Null zone: the browser's. */
function wallParts(instant: Date, timeZone: string | null): WallParts {
  const parts = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
    month: "2-digit",
    year: "numeric",
    ...(timeZone ? { timeZone } : {}),
  }).formatToParts(instant);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? Number.NaN);
  const [year, month, day] = [read("year"), read("month"), read("day")];
  return {
    day,
    hour: read("hour"),
    minute: read("minute"),
    month,
    weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(),
    year,
  };
}

export function toWallTime(instant: Date, timeZone: string | null): WallTime {
  const { day, hour, minute, month, year } = wallParts(instant, timeZone);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${year}-${two(month)}-${two(day)}T${two(hour)}:${two(minute)}`;
}

/** The instant a wall time stands for, or null when it is not a real time. */
export function fromWallTime(
  value: WallTime,
  timeZone: string | null,
): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value.trim());
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const asUtc = Date.UTC(year, month - 1, day, hour, minute);
  // The zone's offset depends on the instant, so correct the first guess once.
  let instant = asUtc;
  for (let round = 0; round < 2; round += 1) {
    const shown = wallParts(new Date(instant), timeZone);
    const shownAsUtc = Date.UTC(
      shown.year,
      shown.month - 1,
      shown.day,
      shown.hour,
      shown.minute,
    );
    if (shownAsUtc === asUtc) break;
    instant += asUtc - shownAsUtc;
  }
  return Number.isFinite(instant) ? new Date(instant) : null;
}

type PauseChoice = { label: string; value: WallTime };

/** The usual reasons to pause: a short job now, the night, the weekend. */
export function pauseChoices(
  timeZone: string | null,
  now = new Date(),
): PauseChoice[] {
  const after = (hours: number) =>
    toWallTime(new Date(now.getTime() + hours * 3_600_000), timeZone);
  const today = wallParts(now, timeZone);
  const morning = (daysAhead: number) => {
    const date = new Date(
      Date.UTC(today.year, today.month - 1, today.day + daysAhead),
    );
    return `${date.toISOString().slice(0, 10)}T09:00`;
  };
  const untilMonday = (8 - today.weekday) % 7 || 7;
  return [
    { label: "1 hour", value: after(1) },
    { label: "4 hours", value: after(4) },
    { label: "Tomorrow 09:00", value: morning(1) },
    // On Sunday the next morning is already Monday.
    ...(untilMonday > 1
      ? [{ label: "Monday 09:00", value: morning(untilMonday) }]
      : []),
  ];
}

export function pauseProblem(
  value: WallTime,
  reason: string,
  timeZone: string | null,
  now = new Date(),
): { reason?: string; until?: string } {
  const until = fromWallTime(value, timeZone);
  return {
    ...(!until
      ? { until: "Choose a date and time" }
      : until.getTime() <= now.getTime()
        ? { until: "Choose a time in the future" }
        : {}),
    ...(new TextEncoder().encode(reason.trim()).length > PAUSE_REASON_MAX_LENGTH
      ? { reason: `Use at most ${PAUSE_REASON_MAX_LENGTH} characters` }
      : {}),
  };
}
