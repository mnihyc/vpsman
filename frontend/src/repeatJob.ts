import type { JobOperation } from "./types";

/**
 * Operations that mean the same when they are sent once more. The others are
 * tied to a state that has passed (a plan, a transfer, a session, a settings
 * revision) and are repeated on the page they come from.
 */
const REPEATABLE: ReadonlySet<JobOperation["type"]> = new Set([
  "agent_restart",
  "agent_stop",
  "agent_update",
  "agent_update_activate",
  "agent_update_check",
  "agent_update_rollback",
  "backup",
  "file_archive_tar",
  "file_chmod",
  "file_chown",
  "file_copy",
  "file_delete",
  "file_download",
  "file_list_dir",
  "file_mkdir",
  "file_pull",
  "file_push",
  "file_push_chunked",
  "file_read_text",
  "file_rename",
  "file_stat",
  "file_write_text",
  "network_interfaces",
  "network_traffic_import_vnstat",
  "package_update_plan",
  "process_list",
  "process_logs",
  "process_restart",
  "process_start",
  "process_status",
  "process_stop",
  "service_inventory",
  "service_logs",
  "shell",
  "shell_script",
  "storage_inventory",
  "user_sessions",
]);

export function canRepeat(operation: JobOperation): boolean {
  return REPEATABLE.has(operation.type);
}

const REPEATABLE_TYPES: ReadonlySet<string> = new Set([
  ...REPEATABLE,
  "shell_argv",
  "shell_pty",
]);

/** The same, before the stored request has been read. */
export function mayRepeat(baseJobType: string): boolean {
  return REPEATABLE_TYPES.has(baseJobType);
}
