/**
 * Reads, writes and describes the five-field cron expressions behind schedules
 * and backup plans. They always run in UTC.
 *
 * The control plane decides when something runs. This module only covers the
 * common syntax; anything it does not fully understand (`L`, `W`, `#`, `5/15`,
 * ...) is reported as unknown instead of being guessed.
 */

/** The simple choices in the "When" control. */
export type CadenceForm =
  | { every: "minutes"; step: number }
  | { every: "hours"; minute: number; step: number }
  | { every: "day"; hour: number; minute: number }
  | { days: number[]; every: "week"; hour: number; minute: number }
  | { day: number; every: "month"; hour: number; minute: number };

type Cron = {
  /** Null: every day of the month. */
  daysOfMonth: number[] | null;
  hours: number[];
  minutes: number[];
  months: number[];
  /** 0 is Sunday. Null: every day of the week. */
  weekdays: number[] | null;
};

export const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

export const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

export const MINUTE_STEPS = [5, 10, 15, 20, 30] as const;
export const HOUR_STEPS = [1, 2, 3, 4, 6, 8, 12] as const;

/** Five fields are the only shape the control plane accepts. */
export function hasCronShape(expression: string): boolean {
  return expression.trim().split(/\s+/).length === 5;
}

/* Reading ------------------------------------------------------------------- */

function parseCron(expression: string): Cron | null {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const [minuteField, hourField, dayField, monthField, weekdayField] = fields;
  const minutes = parseField(minuteField, 0, 59);
  const hours = parseField(hourField, 0, 23);
  const months = parseField(monthField, 1, 12, namesFrom(MONTHS, 1));
  const daysOfMonth = parseField(dayField, 1, 31);
  const weekdays = parseField(weekdayField, 0, 7, namesFrom(WEEKDAYS, 0));
  if (!minutes || !hours || !months || !daysOfMonth || !weekdays) return null;
  const anyDayOfMonth = dayField === "*";
  const anyWeekday = weekdayField === "*";
  if (!anyDayOfMonth && !anyWeekday) {
    // Cron programs disagree on what "*/2" beside a second day rule means.
    if (dayField.startsWith("*") || weekdayField.startsWith("*")) return null;
  }
  const week = unique(weekdays.map((day) => day % 7));
  const everyDate = daysOfMonth.length === 31;
  const everyWeekday = week.length === 7;
  // With two day rules a date has to match only one of them.
  const everyDay = anyDayOfMonth
    ? everyWeekday
    : anyWeekday
      ? everyDate
      : everyDate || everyWeekday;
  return {
    daysOfMonth: everyDay || anyDayOfMonth ? null : daysOfMonth,
    hours,
    minutes,
    months,
    weekdays: everyDay || anyWeekday ? null : week,
  };
}

function namesFrom(
  words: readonly string[],
  first: number,
): Map<string, number> {
  return new Map(
    words.map((word, index) => [word.slice(0, 3).toUpperCase(), index + first]),
  );
}

function parseField(
  field: string,
  min: number,
  max: number,
  names: ReadonlyMap<string, number> = new Map(),
): number[] | null {
  const values: number[] = [];
  const read = (text: string): number | null => {
    const named = names.get(text.toUpperCase());
    if (named !== undefined) return named;
    return /^\d{1,2}$/.test(text) ? Number(text) : null;
  };
  for (const part of field.split(",")) {
    const match = /^(\*|[^-/]+)(?:-([^-/]+))?(?:\/(\d{1,2}))?$/.exec(part);
    if (!match) return null;
    const [, from, to, stepText] = match;
    const all = from === "*";
    if (all && to !== undefined) return null;
    // "5/15" means different things to different cron programs.
    if (!all && to === undefined && stepText !== undefined) return null;
    const start = all ? min : read(from);
    const end = all ? max : to === undefined ? start : read(to);
    const step = stepText === undefined ? 1 : Number(stepText);
    if (start === null || end === null || step < 1) return null;
    if (start < min || end > max || start > end || step > max - min + 1) {
      return null;
    }
    for (let value = start; value <= end; value += step) values.push(value);
  }
  return unique(values);
}

function unique(values: number[]): number[] {
  return Array.from(new Set(values)).sort((left, right) => left - right);
}

function sameValues(left: number[] | null, right: number[] | null): boolean {
  if (left === null || right === null) return left === right;
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

/* Next runs ------------------------------------------------------------------ */

const DAY_MS = 86_400_000;
/** Five leap days are up to 20 years apart; a day more for the partial first one. */
const HORIZON_DAYS = 366 * 20 + 1;

/**
 * The next times an expression matches, for the preview beside the form. Null
 * when it uses syntax only the control plane can evaluate; an empty list when
 * it never matches.
 */
export function nextCronRuns(
  expression: string,
  count: number,
  from = new Date(),
): Date[] | null {
  const cron = parseCron(expression);
  if (!cron) return null;
  const runs: Date[] = [];
  const firstDay = Date.UTC(
    from.getUTCFullYear(),
    from.getUTCMonth(),
    from.getUTCDate(),
  );
  for (let offset = 0; offset < HORIZON_DAYS; offset += 1) {
    const day = new Date(firstDay + offset * DAY_MS);
    if (!matchesDay(cron, day)) continue;
    for (const hour of cron.hours) {
      for (const minute of cron.minutes) {
        const run = new Date(day.getTime() + (hour * 60 + minute) * 60_000);
        if (run.getTime() <= from.getTime()) continue;
        runs.push(run);
        if (runs.length === count) return runs;
      }
    }
  }
  return runs;
}

function matchesDay(cron: Cron, day: Date): boolean {
  if (!cron.months.includes(day.getUTCMonth() + 1)) return false;
  const date = cron.daysOfMonth?.includes(day.getUTCDate());
  const weekday = cron.weekdays?.includes(day.getUTCDay());
  if (date === undefined && weekday === undefined) return true;
  return Boolean(date) || Boolean(weekday);
}

/* Simple forms ---------------------------------------------------------------- */

export function writeCadence(form: CadenceForm): string {
  switch (form.every) {
    case "minutes":
      return form.step === 1 ? "* * * * *" : `*/${form.step} * * * *`;
    case "hours":
      return `${form.minute} ${form.step === 1 ? "*" : `*/${form.step}`} * * *`;
    case "day":
      return `${form.minute} ${form.hour} * * *`;
    case "week":
      return `${form.minute} ${form.hour} * * ${unique(form.days).join(",")}`;
    case "month":
      return `${form.minute} ${form.hour} ${form.day} * *`;
  }
}

/**
 * The simple form of an expression, or null when it can only be shown as an
 * expression. A form is returned only if writing it back gives the same times,
 * so opening an editor never changes when something runs.
 */
export function readCadence(expression: string): CadenceForm | null {
  const cron = parseCron(expression);
  if (!cron) return null;
  const form = candidateForm(cron);
  if (!form) return null;
  const written = parseCron(writeCadence(form));
  return written && sameCron(written, cron) ? form : null;
}

function candidateForm(cron: Cron): CadenceForm | null {
  const { daysOfMonth, hours, minutes, months, weekdays } = cron;
  if (months.length !== 12) return null;
  const everyDay = !daysOfMonth && !weekdays;
  const minuteStep = fullCycleStep(minutes, 60);
  if (everyDay && hours.length === 24 && minuteStep) {
    return { every: "minutes", step: minuteStep };
  }
  if (minutes.length !== 1) return null;
  const minute = minutes[0];
  const hourStep = fullCycleStep(hours, 24);
  if (everyDay && hourStep) return { every: "hours", minute, step: hourStep };
  if (hours.length !== 1) return null;
  const hour = hours[0];
  if (everyDay) return { every: "day", hour, minute };
  if (weekdays && !daysOfMonth) {
    return { days: weekdays, every: "week", hour, minute };
  }
  if (daysOfMonth?.length === 1 && !weekdays) {
    return { day: daysOfMonth[0], every: "month", hour, minute };
  }
  return null;
}

/** The step of values that start at 0 and repeat evenly over the whole cycle. */
function fullCycleStep(values: number[], cycle: number): number | null {
  const step = cycle / values.length;
  if (values.length < 2 || !Number.isInteger(step)) return null;
  return values.every((value, index) => value === index * step) ? step : null;
}

function sameCron(left: Cron, right: Cron): boolean {
  return (
    sameValues(left.minutes, right.minutes) &&
    sameValues(left.hours, right.hours) &&
    sameValues(left.months, right.months) &&
    sameValues(left.daysOfMonth, right.daysOfMonth) &&
    sameValues(left.weekdays, right.weekdays)
  );
}

/* Words ------------------------------------------------------------------------ */

/**
 * What an expression means, e.g. "Every Monday at 03:00 UTC". Rare shapes are
 * "Custom time"; show the expression beside it.
 */
export function describeCron(expression: string): string {
  const cron = parseCron(expression);
  if (!cron) return "Custom time";
  const within = describeRepeats(cron);
  if (within) return `${within}${describeDaysAfter(cron)}`;
  const times = describeClockTimes(cron);
  return times ? `${describeDaysBefore(cron)} at ${times}` : "Custom time";
}

/** The same words inside a sentence: "every Monday at 03:00 UTC". */
export function describeCronInSentence(expression: string): string {
  const words = describeCron(expression);
  return words === "Custom time"
    ? `at a custom time (${expression.trim()})`
    : lowerFirst(words);
}

/**
 * For a list whose heading says UTC. The time of day comes first: times line
 * up, and a narrow column cuts off anything but them. Null for rare shapes,
 * where the expression itself says more.
 */
export function cronInList(expression: string): string | null {
  const cron = parseCron(expression);
  if (!cron) return null;
  const times = describeRepeats(cron) ? null : describeClockTimes(cron);
  const words = times
    ? `${times} ${lowerFirst(describeDaysBefore(cron))}`
    : describeCron(expression);
  return words === "Custom time" ? null : words.replace(/ UTC\b/, "");
}

function lowerFirst(words: string): string {
  return words[0].toLowerCase() + words.slice(1);
}

/** "Every 15 minutes", "Every 6 hours", "Every hour from 09:00 to 17:00 UTC". */
function describeRepeats({ hours, minutes }: Cron): string | null {
  const minuteStep = fullCycleStep(minutes, 60);
  if (minuteStep) {
    const lead = minuteStep === 1 ? "Every minute" : `Every ${minuteStep} minutes`;
    if (hours.length === 24) return lead;
    if (!isRun(hours, 1)) return null;
    const last = hours[hours.length - 1];
    return `${lead} from ${clock(hours[0], 0)} to ${clock(last, minutes[minutes.length - 1])} UTC`;
  }
  if (minutes.length !== 1 || hours.length < 4) return null;
  const minute = minutes[0];
  const step = hours[1] - hours[0];
  if (!isRun(hours, step)) return null;
  const lead = step === 1 ? "Every hour" : `Every ${step} hours`;
  if (fullCycleStep(hours, 24)) {
    return minute === 0 ? lead : `${lead} at :${pad(minute)}`;
  }
  return `${lead} from ${clock(hours[0], minute)} to ${clock(hours[hours.length - 1], minute)} UTC`;
}

/** Up to four times a day are listed one by one. */
function describeClockTimes({ hours, minutes }: Cron): string | null {
  if (hours.length * minutes.length > 4) return null;
  const times = hours.flatMap((hour) =>
    minutes.map((minute) => clock(hour, minute)),
  );
  return `${joinWords(times)} UTC`;
}

/** "Every day", "Every weekday", "On day 1 of every month". Comes first. */
function describeDaysBefore({ daysOfMonth, months, weekdays }: Cron): string {
  const inMonths =
    months.length === 12
      ? ""
      : ` in ${joinWords(months.map((month) => MONTHS[month - 1]))}`;
  if (!daysOfMonth) {
    return `Every ${weekdays ? weekdayWords(weekdays, false) : "day"}${inMonths}`;
  }
  const dates = `day ${joinWords(daysOfMonth.map(String))}`;
  if (!weekdays && months.length === 1) {
    return `Every year on ${joinWords(daysOfMonth.map(String))} ${MONTHS[months[0] - 1]}`;
  }
  const lead = `On ${dates} of ${inMonths ? joinWords(months.map((month) => MONTHS[month - 1])) : "every month"}`;
  return weekdays ? `${lead} and every ${weekdayWords(weekdays, false)}` : lead;
}

/** ", on weekdays". Comes after "Every 5 minutes"; nothing for every day. */
function describeDaysAfter(cron: Cron): string {
  const { daysOfMonth, months, weekdays } = cron;
  if (!daysOfMonth && !weekdays && months.length === 12) return "";
  if (!daysOfMonth && weekdays && months.length === 12) {
    return ` on ${weekdayWords(weekdays, true)}`;
  }
  return `, ${lowerFirst(describeDaysBefore(cron))}`;
}

function weekdayWords(weekdays: number[], plural: boolean): string {
  const ending = plural ? "s" : "";
  if (sameValues(weekdays, [1, 2, 3, 4, 5])) return `weekday${ending}`;
  // The week starts on Monday for people, on Sunday for cron.
  const ordered = [...weekdays].sort(
    (left, right) => ((left + 6) % 7) - ((right + 6) % 7),
  );
  return joinWords(ordered.map((day) => `${WEEKDAYS[day]}${ending}`));
}

function isRun(values: number[], step: number): boolean {
  return values.every(
    (value, index) => index === 0 || value - values[index - 1] === step,
  );
}

function clock(hour: number, minute: number): string {
  return `${pad(hour)}:${pad(minute)}`;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function joinWords(words: readonly string[]): string {
  if (words.length < 2) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}
