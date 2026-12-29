import type { BackupPolicyRecord, ScheduleRecord } from "../types";
import { backupOperation, scopeFromRecord } from "./backupScope";

/**
 * The schedule behind a plan, as far as the plan itself tells. Used when the
 * schedules cannot be read, which is a permission of its own. Unknown are then
 * the last job and a pause until a date.
 */
export function scheduleFromPlan(plan: BackupPolicyRecord): ScheduleRecord {
  return {
    cadence_error: plan.cadence_error,
    catch_up_limit: plan.catch_up_limit,
    catch_up_policy: plan.catch_up_policy,
    command_type: "backup",
    created_at: plan.created_at,
    cron_expr: plan.cron_expr,
    deferred_until: null,
    definition_revision: plan.definition_revision,
    deleted_at: null,
    enabled: plan.enabled,
    event_argv_template: null,
    event_armed_at: null,
    event_expression: null,
    failure_count: plan.failure_count,
    id: plan.schedule_id,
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
