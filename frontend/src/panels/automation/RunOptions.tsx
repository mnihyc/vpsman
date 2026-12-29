import { useState, type ReactNode } from "react";
import { durationText } from "../../jobLabels";
import {
  NEVER_PAUSE,
  type RunOptionProblems,
  type RunOptions,
  type ScheduleDraft,
} from "../../schedules/scheduleDraft";
import type { ScheduleTriggerKind } from "../../types";
import { DurationInput, Field, Select, TextInput } from "../../ui/controls";
import { Disclosure } from "../../ui/page";

const MISSED_RUNS: ReadonlyArray<{
  label: string;
  value: RunOptions["missedRuns"];
}> = [
  { label: "Skip them", value: "skip_missed" },
  { label: "Catch up, one after another", value: "run_once" },
  { label: "Catch up several at once", value: "run_all_limited" },
];

/**
 * What happens when a run is missed or fails, closed until something there
 * needs work. The line beside it says what is set.
 */
export function RunOptionsField({
  children,
  onChange,
  options,
  problems,
  timeLimit,
  trigger,
}: {
  /** Rare fields that belong to one kind of schedule only. */
  children?: ReactNode;
  onChange: (options: Partial<RunOptions>) => void;
  options: RunOptions;
  problems: RunOptionProblems & { timeLimit?: string };
  /** Schedules have a time limit of their own; backup plans do not. */
  timeLimit?: {
    onChange: (seconds: ScheduleDraft["timeLimitSecs"]) => void;
    value: ScheduleDraft["timeLimitSecs"];
  };
  trigger: ScheduleTriggerKind;
}) {
  const pauses = options.maxFailures !== NEVER_PAUSE;
  // A time limit is meant in minutes, unless a saved one needs seconds.
  const [limitUnit] = useState<"minutes" | "seconds">(() =>
    (timeLimit?.value ?? 0) % 60 === 0 ? "minutes" : "seconds",
  );
  return (
    <Disclosure
      label="More options"
      needed={
        problems.failures ||
        problems.missedRuns ||
        problems.retry ||
        problems.timeLimit
      }
      summary={runOptionsText(options, trigger, timeLimit?.value)}
    >
      <div className="formGrid">
        {trigger === "cron" && (
          <>
            <Field
              help="Runs are missed while the control plane is down or the schedule is paused until a date."
              label="Missed runs"
            >
              <Select
                onChange={(event) =>
                  onChange({
                    missedRuns: event.target.value as RunOptions["missedRuns"],
                  })
                }
                options={MISSED_RUNS}
                value={options.missedRuns}
              />
            </Field>
            {options.missedRuns === "run_all_limited" && (
              <Field error={problems.missedRuns} label="At most at once">
                <TextInput
                  inputMode="numeric"
                  max={25}
                  min={1}
                  onChange={(event) =>
                    onChange({ missedRunsLimit: Number(event.target.value) })
                  }
                  type="number"
                  unit="runs"
                  value={options.missedRunsLimit || ""}
                />
              </Field>
            )}
            <Field error={problems.retry} label="Try again after a failed run">
              <DurationInput
                onChange={(seconds) =>
                  onChange({ retryDelaySecs: seconds ?? 0 })
                }
                value={options.retryDelaySecs || null}
              />
            </Field>
          </>
        )}
        <Field
          error={problems.failures}
          help="A successful run starts the count again."
          label="Pause after failed runs"
        >
          <Select
            onChange={(event) =>
              onChange({
                maxFailures:
                  event.target.value === "never" ? NEVER_PAUSE : 2,
              })
            }
            options={[
              { label: "Never", value: "never" },
              { label: "After a number in a row", value: "after" },
            ]}
            value={pauses ? "after" : "never"}
          />
        </Field>
        {pauses && (
          <Field label="Failed runs in a row">
            <TextInput
              inputMode="numeric"
              max={101}
              min={1}
              onChange={(event) => {
                const runs = Number(event.target.value);
                // Zero would read as "never"; an empty field stays a mistake.
                onChange({ maxFailures: runs < 1 ? Number.NaN : runs - 1 });
              }}
              type="number"
              value={options.maxFailures + 1 || ""}
            />
          </Field>
        )}
        {timeLimit && (
          <Field
            error={problems.timeLimit}
            hint="Empty uses the default of the control plane"
            label="Time limit"
            optional
          >
            <DurationInput
              minUnit={limitUnit}
              onChange={timeLimit.onChange}
              value={timeLimit.value}
            />
          </Field>
        )}
        {children}
      </div>
    </Disclosure>
  );
}

/** "Skips missed runs, retries after 5 min, never pauses". */
export function runOptionsText(
  options: RunOptions,
  trigger: ScheduleTriggerKind,
  timeLimitSecs?: number | null,
): string {
  const missed =
    options.missedRuns === "skip_missed"
      ? "Skips missed runs"
      : options.missedRuns === "run_once"
        ? "Catches up on missed runs"
        : `Catches up on up to ${options.missedRunsLimit} missed runs at once`;
  const pauses =
    options.maxFailures === NEVER_PAUSE
      ? "never pauses"
      : options.maxFailures === 0
        ? "pauses after the first failure"
        : `pauses after ${options.maxFailures + 1} failures in a row`;
  const parts = [
    ...(trigger === "cron"
      ? [missed, `retries after ${durationText(options.retryDelaySecs)}`]
      : []),
    pauses,
    ...(timeLimitSecs ? [`time limit ${durationText(timeLimitSecs)}`] : []),
  ];
  const text = parts.join(", ");
  return text[0].toUpperCase() + text.slice(1);
}
