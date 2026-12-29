import type {
  BackupArtifactRecord,
  BackupPolicyRecord,
  BackupRequestRecord,
  ScheduleRecord,
} from "../../src/types";

/** Backups, their files and the plans that make them, as the API lists them. */

const HOUR_MS = 3_600_000;

export const PLAN_ID = "50000001-1111-4222-8333-444455556666";
export const OTHER_PLAN_ID = "50000002-1111-4222-8333-444455556666";

/** A time relative to now, because "late" depends on the clock. */
export function hoursAgo(hours: number): string {
  return new Date(Date.now() - hours * HOUR_MS).toISOString();
}

export function backupId(index: number): string {
  return `a0000${String(index).padStart(3, "0")}-1111-4222-8333-444455556666`;
}

export function fileId(index: number): string {
  return `b0000${String(index).padStart(3, "0")}-1111-4222-8333-444455556666`;
}

export function backup(
  index: number,
  over: Partial<BackupRequestRecord> = {},
): BackupRequestRecord {
  return {
    actor_id: null,
    artifact_id: fileId(index),
    client_id: "agent-sfo-01",
    command_scope: "client:agent-sfo-01",
    created_at: hoursAgo(index),
    follow_symlinks: false,
    id: backupId(index),
    include_config: true,
    missing_path_policy: "skip",
    note: null,
    paths: ["/etc/hostname", "/etc/ssh"],
    payload_hash: "a".repeat(64),
    source_job_id: `c0000${String(index).padStart(3, "0")}-1111-4222-8333-444455556666`,
    source_schedule_id: null,
    status: "artifact_metadata_recorded",
    ...over,
  } as BackupRequestRecord;
}

/** A backup whose file is not stored: still running, failed or cleaned up. */
export function backupWithoutFile(
  index: number,
  over: Partial<BackupRequestRecord> = {},
): BackupRequestRecord {
  return backup(index, {
    artifact_id: null,
    status: "requested_metadata_only",
    ...over,
  });
}

export function file(
  index: number,
  over: Partial<BackupArtifactRecord> = {},
): BackupArtifactRecord {
  return {
    client_id: "agent-sfo-01",
    content_available: true,
    created_at: hoursAgo(index),
    id: fileId(index),
    object_key: `backups/agent-sfo-01/${backupId(index)}.tar`,
    sha256_hex: "b".repeat(64),
    size_bytes: 2_048,
    status: "active",
    ...over,
  };
}

export function plan(
  over: Partial<BackupPolicyRecord> = {},
): BackupPolicyRecord {
  return {
    cadence_error: null,
    catch_up_limit: 4,
    catch_up_policy: "run_all_limited",
    created_at: hoursAgo(900),
    cron_expr: "0 3 * * *",
    definition_revision: 5,
    enabled: true,
    failure_count: 0,
    follow_symlinks: false,
    include_config: true,
    keep_last: 7,
    last_error: null,
    last_run_at: hoursAgo(9),
    max_failures: 9,
    missing_path_policy: "skip",
    name: "nightly config",
    next_run_at: hoursAgo(-15),
    next_runs: [hoursAgo(-15), hoursAgo(-39)],
    paths: ["/etc/hostname", "/etc/ssh"],
    retention_days: 30,
    retry_delay_secs: 777,
    rotation_generation: "keys/v2",
    schedule_id: PLAN_ID,
    selector_expression: "id:agent-sfo-01",
    target_client_ids: ["agent-sfo-01"],
    timezone: "UTC",
    updated_at: hoursAgo(900),
    ...over,
  };
}

/** The schedule a plan runs on; the API lists it among the others. */
export function scheduleOf(
  record: BackupPolicyRecord,
  over: Partial<ScheduleRecord> = {},
): Partial<ScheduleRecord> {
  return {
    cadence_error: record.cadence_error,
    catch_up_limit: record.catch_up_limit,
    catch_up_policy: record.catch_up_policy,
    command_type: "backup",
    is_backup_policy: true,
    created_at: record.created_at,
    cron_expr: record.cron_expr,
    deferred_until: record.deferred_until ?? null,
    max_timeout_secs: record.max_timeout_secs ?? null,
    definition_revision: record.definition_revision,
    deleted_at: null,
    enabled: record.enabled,
    failure_count: record.failure_count,
    id: record.schedule_id,
    last_error: record.last_error,
    last_run_at: record.last_run_at,
    max_failures: record.max_failures,
    name: record.name,
    next_run_at: record.next_run_at,
    next_runs: record.next_runs,
    operation: {
      follow_symlinks: record.follow_symlinks,
      include_config: record.include_config,
      missing_path_policy: record.missing_path_policy,
      paths: record.paths,
      type: "backup",
    },
    retry_delay_secs: record.retry_delay_secs,
    run_on: "all_at_once",
    selector_expression: record.selector_expression,
    target_client_ids: record.target_client_ids,
    timezone: "UTC",
    trigger_kind: "cron",
    updated_at: record.updated_at,
    ...over,
  };
}
