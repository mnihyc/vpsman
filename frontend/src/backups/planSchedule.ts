import type { BackupPolicyRecord, ScheduleRecord } from "../types";
import { backupOperation, scopeFromRecord } from "./backupScope";

/**
 * The schedule behind a plan, as far as the plan itself tells. Used when the
 * schedules cannot be read, which is a permission of its own. Linked job
 * details are then unknown. The plan itself carries its timing.
 */
export function scheduleFromPlan(plan: BackupPolicyRecord): ScheduleRecord {
  return {
    cadence_error: plan.cadence_error,
    catch_up_limit: plan.catch_up_limit,
    catch_up_policy: plan.catch_up_policy,
    command_type: "backup",
    created_at: plan.created_at,
    cron_expr: plan.cron_expr,
    deferred_until: plan.deferred_until ?? null,
    max_timeout_secs: plan.max_timeout_secs ?? null,
    definition_revision: plan.definition_revision,
    deleted_at: null,
    enabled: plan.enabled,
    event_argv_template: null,
    event_armed_at: null,
    event_expression: null,
    failure_count: plan.failure_count,
    id: plan.schedule_id,
    is_backup_policy: true,
    last_error: plan.last_error,
    last_run_at: plan.last_run_at,
    max_failures: plan.max_failures,
    name: plan.name,
    next_run_at: plan.next_run_at,
    next_runs: plan.next_runs,
    operation: backupOperation(scopeFromRecord(plan)),
    retry_delay_secs: plan.retry_delay_secs,
    run_on: "all_at_once",
    selector_expression: plan.selector_expression,
    target_client_ids: plan.target_client_ids,
    timezone: plan.timezone,
    trigger_kind: "cron",
    updated_at: plan.updated_at,
  };
}

/** Pausing or changing targets returns the updated schedule. Retain the
 * associated backup and retention settings while applying that receipt. */
export function applyPlanSchedule(
  plan: BackupPolicyRecord,
  record: ScheduleRecord,
): BackupPolicyRecord {
  if (record.definition_revision < plan.definition_revision) return plan;
  return {
    ...plan,
    definition_revision: record.definition_revision,
    enabled: record.enabled,
    target_client_ids: record.target_client_ids,
    selector_expression: record.selector_expression,
    next_run_at: record.next_run_at ?? plan.next_run_at,
    next_runs: record.next_runs,
    deferred_until: record.deferred_until,
    max_timeout_secs: record.max_timeout_secs,
    failure_count: record.failure_count,
    last_error: record.last_error,
    last_run_at: record.last_run_at,
    updated_at: record.updated_at,
  };
}

/** Older APIs only exposed command_type. Preserve their plan links. */
export function isBackupPlan(schedule: ScheduleRecord) {
  return schedule.is_backup_policy ?? schedule.command_type === "backup";
}
