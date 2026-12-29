import {
  alertEventArgvTemplateHashHex,
  buildPrivilegeAssertion,
  canonicalSchedulePrivilegeIntent,
  operationPayloadHashHex,
  type PrivilegeAssertion,
  type PrivilegeMaterial,
  type SchedulePrivilegeIntentInput,
} from "../privilege";
import type { ScheduleRecord } from "../types";
import { timestampMillis } from "../utils";
import { scheduleCommandInvalid, scheduleOperation } from "./scheduleState";

/**
 * Changes to a saved schedule that keep its definition: pause, resume, run,
 * delete. Backup plans are schedules, so they use the same ones.
 *
 * The control plane rebuilds the signed text from its own record and compares
 * bytes. Everything that does not change is therefore signed as it is stored.
 */
export type ScheduleChange =
  | { type: "delete" }
  | { type: "pause" }
  | { reason: string; type: "pause_until"; until: string }
  | { type: "resume" }
  | { type: "run" };

const ACTIONS: Record<ScheduleChange["type"], string> = {
  delete: "schedule.delete",
  pause: "schedule.disable",
  pause_until: "schedule.defer",
  resume: "schedule.enable",
  run: "schedule.apply_now",
};

export function scheduleChangeIntent(
  schedule: ScheduleRecord,
  change: ScheduleChange,
  operationPayloadHash: string,
): SchedulePrivilegeIntentInput {
  return {
    action: ACTIONS[change.type],
    scheduleId: schedule.id,
    definitionRevision: schedule.definition_revision,
    name: schedule.name,
    commandType: schedule.command_type,
    operationPayloadHash,
    selectorExpression: schedule.selector_expression,
    resolvedTargets: schedule.target_client_ids,
    triggerKind: schedule.trigger_kind,
    runOn: schedule.run_on,
    cronExpr: schedule.cron_expr,
    timezone: schedule.timezone,
    eventExpression: schedule.event_expression,
    enabled:
      change.type === "resume"
        ? true
        : change.type === "pause" || change.type === "delete"
          ? false
          : schedule.enabled,
    catchUpPolicy: schedule.catch_up_policy,
    catchUpLimit: schedule.catch_up_limit,
    retryDelaySecs: schedule.retry_delay_secs,
    maxFailures: schedule.max_failures,
    maxTimeoutSecs: schedule.max_timeout_secs,
    deferredUntil:
      change.type === "pause_until" ? change.until : schedule.deferred_until,
    deleted: change.type === "delete",
  };
}

/**
 * Why a change is not possible for this schedule, or null when it is. The
 * control plane refuses the same cases.
 */
export function changeBlocked(
  schedule: ScheduleRecord,
  type: ScheduleChange["type"],
): string | null {
  if (type === "delete" || type === "pause") return null;
  if (type === "run" && schedule.trigger_kind === "event") {
    return "It runs when an alert changes, so there is nothing to run it with";
  }
  if (scheduleCommandInvalid(schedule)) {
    return "The saved command cannot be read. Edit it first";
  }
  if (type === "run" && schedule.target_client_ids.length === 0) {
    return "It has no servers. Edit it first";
  }
  if (type === "resume" && schedule.cadence_error) {
    return "Its time is not valid. Edit it first";
  }
  return null;
}

/**
 * Resuming keeps the stored time of the next run. When that time has passed in
 * the meantime, the worker starts the run as soon as the schedule is on again.
 */
export function runsOnResume(
  schedule: Pick<ScheduleRecord, "next_run_at" | "trigger_kind">,
  now = Date.now(),
): boolean {
  return (
    schedule.trigger_kind === "cron" &&
    schedule.next_run_at !== null &&
    timestampMillis(schedule.next_run_at) <= now
  );
}

/** A pause until a date can only be moved, so ending it moves it to "now". */
export const END_PAUSE_MS = 15_000;

/** The hash stored with the schedule, or the one of what it would run. */
async function savedOperationHash(
  schedule: ScheduleRecord,
): Promise<string> {
  const stored = schedule.operation_payload_hash?.trim();
  if (stored) return stored;
  if (schedule.trigger_kind === "event") {
    return alertEventArgvTemplateHashHex(schedule.event_argv_template);
  }
  const operation = scheduleOperation(schedule);
  if (!operation) {
    throw new Error(
      `The saved command of ${schedule.name} cannot be read. Edit it first.`,
    );
  }
  return operationPayloadHashHex(operation);
}

export async function signScheduleChange(
  schedule: ScheduleRecord,
  change: ScheduleChange,
  privilegeMaterial: PrivilegeMaterial,
): Promise<PrivilegeAssertion> {
  return buildPrivilegeAssertion({
    intent: canonicalSchedulePrivilegeIntent(
      scheduleChangeIntent(
        schedule,
        change,
        await savedOperationHash(schedule),
      ),
    ),
    privilegeMaterial,
  });
}
