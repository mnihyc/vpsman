import { useId, useRef, useState } from "react";
import {
  describeCron,
  HOUR_STEPS,
  MINUTE_STEPS,
  nextCronRuns,
  readCadence,
  WEEKDAYS,
  writeCadence,
  type CadenceForm,
} from "../../schedules/cadence";
import { Field, Segmented, Select, TextInput } from "../../ui/controls";
import "../../ui/pages/automation.css";
import { formatClock, formatMoments, getPreferredTimeZone } from "../../utils";

type Mode = "custom" | "day" | "interval" | "month" | "week";

const MODES: ReadonlyArray<{ label: string; value: Mode }> = [
  { label: "Interval", value: "interval" },
  { label: "Daily", value: "day" },
  { label: "Weekly", value: "week" },
  { label: "Monthly", value: "month" },
  { label: "Custom", value: "custom" },
];
/** Monday first, as people read a week. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
const RUNS_SHOWN = 5;

function modeOf(expression: string): Mode {
  const form = readCadence(expression);
  if (!form) return "custom";
  return form.every === "minutes" || form.every === "hours"
    ? "interval"
    : form.every;
}

type Kept = {
  /** The expression somebody wrote, and what a simple choice made of it. */
  custom?: { expression: string; replacedBy: string };
  day: number;
  days: number[];
  interval: Extract<CadenceForm, { every: "hours" | "minutes" }>;
  time: { hour: number; minute: number };
};

/** What the simple choices start with. */
const FIRST: Kept = {
  day: 1,
  days: [1],
  interval: { every: "hours", minute: 0, step: 1 },
  time: { hour: 3, minute: 0 },
};

/**
 * Chooses when something repeats. The value is always a cron expression in
 * UTC. The simple choices only rewrite it when they are used, so an existing
 * expression keeps its exact text until somebody changes it. Going back to a
 * choice shows what was set there, at the time of day that was set last.
 */
export function CadenceField({
  error,
  onChange,
  value,
}: {
  error?: string;
  onChange: (expression: string) => void;
  value: string;
}) {
  const [custom, setCustom] = useState(() => modeOf(value) === "custom");
  const kept = useRef(FIRST);
  const form = readCadence(value);
  const mode = custom || !form ? "custom" : modeOf(value);

  function switchTo(next: Mode) {
    if (next === mode) return;
    const before = kept.current;
    if (form) kept.current = { ...before, ...keptFrom(form) };
    setCustom(next === "custom");
    if (next === "custom") {
      // Unless something else was set since, what was written comes back.
      if (before.custom?.replacedBy === value) {
        onChange(before.custom.expression);
      }
      return;
    }
    const { day, days, interval, time } = kept.current;
    const expression = writeCadence(
      next === "interval"
        ? interval
        : next === "day"
          ? { every: "day", ...time }
          : next === "week"
            ? { days, every: "week", ...time }
            : { day, every: "month", ...time },
    );
    const written =
      mode === "custom"
        ? value
        : before.custom?.replacedBy === value
          ? before.custom.expression
          : null;
    kept.current = {
      ...kept.current,
      custom:
        written === null
          ? undefined
          : { expression: written, replacedBy: expression },
    };
    onChange(expression);
  }

  return (
    <div aria-label="When it runs" className="autoCadence" role="group">
      <Segmented
        label="Repeat"
        onChange={switchTo}
        options={MODES}
        value={mode}
      />
      {mode === "custom" || !form ? (
        <Field
          error={error}
          help="Five parts, all in UTC: minute, hour, day of month, month, day of week. Names such as MON and JAN work, and so does L for the last day of the month."
          hint={error ? undefined : describeCron(value)}
          label="Cron expression"
        >
          <TextInput
            autoCapitalize="off"
            autoComplete="off"
            code
            onChange={(event) => onChange(event.target.value)}
            placeholder="0 3 * * *"
            value={value}
          />
        </Field>
      ) : (
        <SimpleCadence
          form={form}
          onChange={(next) => onChange(writeCadence(next))}
        />
      )}
      <NextRuns expression={value} />
    </div>
  );
}

function keptFrom(form: CadenceForm): Partial<Kept> {
  if (form.every === "minutes" || form.every === "hours") {
    return { interval: form };
  }
  return {
    time: { hour: form.hour, minute: form.minute },
    ...(form.every === "week" && { days: form.days }),
    ...(form.every === "month" && { day: form.day }),
  };
}

function SimpleCadence({
  form,
  onChange,
}: {
  form: CadenceForm;
  onChange: (form: CadenceForm) => void;
}) {
  if (form.every === "minutes" || form.every === "hours") {
    return (
      <div className="formGrid">
        <Field label="Every">
          <Select
            onChange={(event) => {
              const [unit, step] = event.target.value.split(":");
              onChange(
                unit === "minutes"
                  ? { every: "minutes", step: Number(step) }
                  : {
                      every: "hours",
                      minute: form.every === "hours" ? form.minute : 0,
                      step: Number(step),
                    },
              );
            }}
            options={intervalOptions(form)}
            value={`${form.every}:${form.step}`}
          />
        </Field>
        {form.every === "hours" && (
          <Field label="Minutes past the hour">
            <TextInput
              inputMode="numeric"
              max={59}
              min={0}
              onChange={(event) => {
                const minute = Number(event.target.value);
                if (Number.isInteger(minute) && minute >= 0 && minute < 60) {
                  onChange({ ...form, minute });
                }
              }}
              type="number"
              value={form.minute}
            />
          </Field>
        )}
      </div>
    );
  }
  return (
    <div className="formGrid">
      {form.every === "week" && (
        <WeekdayChoice
          days={form.days}
          onChange={(days) => onChange({ ...form, days })}
        />
      )}
      {form.every === "month" && (
        <Field
          hint={
            form.day > 28
              ? `Months without a day ${form.day} are skipped`
              : undefined
          }
          label="Day of the month"
        >
          <Select
            onChange={(event) =>
              onChange({ ...form, day: Number(event.target.value) })
            }
            options={Array.from({ length: 31 }, (_, index) => ({
              label: String(index + 1),
              value: String(index + 1),
            }))}
            value={form.day}
          />
        </Field>
      )}
      <Field hint={localTimeHint(form)} label="Time">
        <TextInput
          onChange={(event) => {
            const [hour, minute] = event.target.value.split(":").map(Number);
            if (Number.isInteger(hour) && Number.isInteger(minute)) {
              onChange({ ...form, hour, minute });
            }
          }}
          type="time"
          unit="UTC"
          value={`${two(form.hour)}:${two(form.minute)}`}
        />
      </Field>
    </div>
  );
}

function WeekdayChoice({
  days,
  onChange,
}: {
  days: number[];
  onChange: (days: number[]) => void;
}) {
  const id = useId();
  return (
    <div className="field" data-span="full">
      <span className="fieldLabel" id={id}>
        Days
      </span>
      <div aria-labelledby={id} className="segmented autoDays" role="group">
        {WEEK_ORDER.map((day) => {
          const chosen = days.includes(day);
          return (
            <button
              aria-label={WEEKDAYS[day]}
              aria-pressed={chosen}
              key={day}
              onClick={() => {
                const next = chosen
                  ? days.filter((other) => other !== day)
                  : [...days, day];
                // A week without a day would never run.
                if (next.length > 0) onChange(next);
              }}
              type="button"
            >
              {WEEKDAYS[day].slice(0, 3)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** The next runs in the operator's own time, so a mistake is seen at once. */
function NextRuns({ expression }: { expression: string }) {
  const runs = nextCronRuns(expression, RUNS_SHOWN);
  if (!runs) {
    return (
      <p className="autoNextRuns muted">
        The control plane works out the next runs when you save.
      </p>
    );
  }
  if (runs.length === 0) {
    return (
      <p className="autoNextRuns fieldError" role="alert">
        No date ever matches this, so it would never run.
      </p>
    );
  }
  return (
    <p className="autoNextRuns">
      <span className="muted">Next runs, your time: </span>
      {formatMoments(runs.map((run) => run.toISOString()))}
    </p>
  );
}

/** "05:00 in your time zone (Europe/Berlin)", or nothing when that is UTC. */
function localTimeHint(form: CadenceForm): string | undefined {
  const next = nextCronRuns(writeCadence(form), 1)?.[0]?.toISOString();
  if (!next) return undefined;
  const zone = timeZoneName();
  return formatClock(next) === formatClock(next, "UTC")
    ? undefined
    : `${formatClock(next)} in your time zone (${zone})`;
}

export function timeZoneName(): string {
  return (
    getPreferredTimeZone() ??
    new Intl.DateTimeFormat().resolvedOptions().timeZone
  );
}

function intervalOptions(
  form: Extract<CadenceForm, { every: "hours" | "minutes" }>,
): Array<{ label: string; value: string }> {
  const minutes = withCurrent(
    MINUTE_STEPS,
    form.every === "minutes" ? form.step : null,
  );
  const hours = withCurrent(
    HOUR_STEPS,
    form.every === "hours" ? form.step : null,
  );
  return [
    ...minutes.map((step) => ({
      label: step === 1 ? "minute" : `${step} minutes`,
      value: `minutes:${step}`,
    })),
    ...hours.map((step) => ({
      label: step === 1 ? "hour" : `${step} hours`,
      value: `hours:${step}`,
    })),
  ];
}

function withCurrent(steps: readonly number[], current: number | null): number[] {
  return current === null || steps.includes(current)
    ? [...steps]
    : [...steps, current].sort((left, right) => left - right);
}

function two(value: number): string {
  return String(value).padStart(2, "0");
}
