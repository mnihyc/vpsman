import { JOB_STATUSES } from "../generated/protocolContracts";
import type { JobOperation, ScheduleRecord } from "../types";
import type { Tone } from "../ui/display";
import { formatMoment, timestampMillis } from "../utils";
import { alertCommandProblem, NOTHING_ARGV } from "./alertCommand";

/**
 * One state per schedule, in the order an operator needs to know it: cannot
 * run, will not run, is late, has failed, is fine. Backup plans are schedules
 * and use the same states.
 */
type ScheduleStateCode =
  | "command_invalid"
  | "failing"
  | "listening"
  | "not_listening"
  | "on"
  | "overdue"
  | "owner_revoked"
  | "paused"
  | "paused_after_failures"
  | "paused_until"
  | "retrying"
  | "time_invalid"
  | "time_never";

export type ScheduleState = {
  code: ScheduleStateCode;
  /** One sentence for the sheet; null when the label says it all. */
  detail: string | null;
  label: string;
  tone: Tone;
};

/** What the state is computed from; a backup plan carries the same fields. */
type ScheduleStateInput = Pick<
  ScheduleRecord,
  | "cadence_error"
  | "deferred_until"
  | "enabled"
  | "event_armed_at"
  | "event_argv_template"
  | "failure_count"
  | "last_error"
  | "max_failures"
  | "next_run_at"
  | "next_runs"
  | "operation"
  | "operation_error"
  | "retry_delay_secs"
  | "trigger_kind"
>;

/**
 * The worker looks for due schedules every 30 s and the list is reread every
 * 30 s, so a run may look up to a minute late without being late.
 */
const OVERDUE_GRACE_MS = 2 * 60_000;

export function scheduleState(
  schedule: ScheduleStateInput,
  now = Date.now(),
): ScheduleState {
  if (scheduleCommandInvalid(schedule)) {
    return {
      code: "command_invalid",
      detail:
        "The saved command cannot be read, so it does not run. Edit the schedule and choose what it should run.",
      label: "Needs repair",
      tone: "bad",
    };
  }
  if (schedule.cadence_error === "schedule_cron_no_future_occurrence") {
    return {
      code: "time_never",
      detail: "No future date matches its time. Edit the schedule.",
      label: "Never runs",
      tone: "bad",
    };
  }
  if (schedule.cadence_error) {
    return {
      code: "time_invalid",
      detail: "Its time is not valid, so it does not run. Edit the schedule.",
      label: "Needs repair",
      tone: "bad",
    };
  }
  if (!schedule.enabled) return pausedState(schedule);
  const failures = `${schedule.failure_count} failed ${schedule.failure_count === 1 ? "run" : "runs"} in a row`;
  if (schedule.deferred_until && millis(schedule.deferred_until) > now) {
    return {
      code: "paused_until",
      detail:
        schedule.trigger_kind === "event"
          ? "Alerts until then are ignored, not run later."
          : null,
      label: `Paused until ${formatMoment(schedule.deferred_until, now)}`,
      tone: "info",
    };
  }
  if (schedule.trigger_kind === "cron" && schedule.next_run_at) {
    const next = millis(schedule.next_run_at);
    if (next < now - OVERDUE_GRACE_MS) {
      return {
        code: "overdue",
        detail: "It should have started, but the control plane has not run it. Check the worker under Settings, Health.",
        label: `Overdue by ${duration(now - next)}`,
        tone: "warn",
      };
    }
    if (schedule.failure_count > 0 && next > now && isRetry(schedule, next)) {
      return {
        code: "retrying",
        detail: `${failures}. It runs again at ${formatMoment(schedule.next_run_at, now)} instead of its usual time.`,
        label: `Failed, retry ${formatMoment(schedule.next_run_at, now)}`,
        tone: "warn",
      };
    }
  }
  if (schedule.failure_count > 0) {
    return { code: "failing", detail: null, label: failures, tone: "warn" };
  }
  if (schedule.trigger_kind === "event") {
    return schedule.event_armed_at
      ? {
          code: "listening",
          detail: null,
          label: "Waiting for an alert",
          tone: "ok",
        }
      : {
          code: "not_listening",
          detail: "It is on, but the control plane has not started to watch for alerts yet.",
          label: "Not listening yet",
          tone: "warn",
        };
  }
  return { code: "on", detail: null, label: "On", tone: "ok" };
}

function pausedState(schedule: ScheduleStateInput): ScheduleState {
  if (schedule.last_error === "actor_authority_revoked") {
    return {
      code: "owner_revoked",
      detail:
        "The person who saved it no longer has the permissions it needs. Save it again with an account that has them.",
      label: "Paused, owner lost access",
      tone: "bad",
    };
  }
  if (
    schedule.max_failures >= 0 &&
    schedule.failure_count > schedule.max_failures
  ) {
    return {
      code: "paused_after_failures",
      detail: "It reached its limit of failed runs. Resume it once the cause is fixed.",
      label: `Paused after ${schedule.failure_count} ${schedule.failure_count === 1 ? "failure" : "failures"}`,
      tone: "bad",
    };
  }
  return { code: "paused", detail: null, label: "Paused", tone: "off" };
}

/** States that need a person. Used for the "Needs attention" filter. */
export function needsAttention(state: ScheduleState): boolean {
  return state.tone === "bad" || state.tone === "warn";
}

/**
 * The next run as the worker will do it, or null when nothing is planned: it
 * is paused, broken or waits for an alert.
 */
export function nextRunAt(
  schedule: ScheduleStateInput,
  now = Date.now(),
): string | null {
  const state = scheduleState(schedule, now);
  switch (state.code) {
    case "on":
    case "failing":
    case "retrying":
      return schedule.next_run_at;
    case "paused_until": {
      // The worker skips everything before that moment, then runs what is due.
      const until = millis(schedule.deferred_until ?? "");
      if (schedule.next_run_at && millis(schedule.next_run_at) >= until) {
        return schedule.next_run_at;
      }
      return schedule.trigger_kind === "cron" ? schedule.deferred_until : null;
    }
    default:
      return null;
  }
}

/**
 * After a failure the worker moves the next run to "now plus the retry delay",
 * which is then not one of the times the cron expression gives.
 */
function isRetry(schedule: ScheduleStateInput, next: number): boolean {
  return (
    schedule.next_runs.length > 0 &&
    !schedule.next_runs.some((run) => millis(run) === next)
  );
}

export function scheduleCommandInvalid(
  schedule: Pick<
    ScheduleRecord,
    "event_argv_template" | "operation" | "operation_error" | "trigger_kind"
  >,
): boolean {
  if (schedule.operation_error) return true;
  if (schedule.trigger_kind === "event") {
    return alertCommandProblem(schedule.event_argv_template) !== null;
  }
  return !schedule.operation;
}

/** What a run does, as the operation that is hashed and signed. */
export function scheduleOperation(
  schedule: Pick<
    ScheduleRecord,
    "event_argv_template" | "operation" | "trigger_kind"
  >,
): JobOperation | null {
  if (schedule.trigger_kind === "event") {
    return {
      type: "shell",
      argv: schedule.event_argv_template ?? [...NOTHING_ARGV],
      pty: false,
    };
  }
  return schedule.operation;
}

const SCHEDULE_ERRORS: Record<string, string> = {
  actor_authority_revoked: "The person who saved it lost the permissions it needs",
  schedule_cron_invalid: "Its time is not valid",
  schedule_cron_no_future_occurrence: "No future date matches its time",
  schedule_operation_invalid: "The saved command cannot be read",
};

/**
 * Why a run did not even start, in words. Null when the stored error only
 * repeats the state of the last job, which is shown with the job itself.
 */
export function scheduleErrorText(
  error: string | null | undefined,
): string | null {
  const text = error?.trim();
  if (!text || (JOB_STATUSES as readonly string[]).includes(text)) return null;
  return SCHEDULE_ERRORS[text] ?? text[0].toUpperCase() + text.slice(1);
}

function millis(value: string): number {
  return timestampMillis(value);
}

/** "3 h", "2 d". */
function duration(milliseconds: number): string {
  const minutes = Math.max(1, Math.round(milliseconds / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} d`;
}
