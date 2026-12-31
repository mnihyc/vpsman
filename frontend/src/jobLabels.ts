import {
  JOB_TARGET_TERMINAL_STATUSES,
  JOB_TERMINAL_STATUSES,
  type GeneratedJobCommandType,
  type GeneratedJobStatus,
  type GeneratedJobTargetStatus,
  type GeneratedServerJobStatus,
} from "./generated/protocolContracts";
import type { JobApprovalRecord } from "./types";
import type { Tone } from "./ui/display";

/**
 * The words and colors for jobs, everywhere in the console. Import from here
 * instead of formatting `command_type` or `status` yourself.
 */

export type StateLook = {
  /** Still changing, so the dot may pulse. */
  active?: boolean;
  label: string;
  tone: Tone;
};

/* What a job does ------------------------------------------------------------ */

const JOB_TYPE_LABELS: Record<GeneratedJobCommandType, string> = {
  agent_restart: "Restart agent",
  agent_stop: "Stop agent",
  agent_update: "Download agent build",
  agent_update_activate: "Switch to new agent",
  agent_update_check: "Agent update",
  agent_update_rollback: "Roll back agent",
  backup: "Backup",
  config_read: "Read agent settings",
  file_archive_tar: "Download folder",
  file_chmod: "Change file mode",
  file_chown: "Change file owner",
  file_copy: "Copy file",
  file_delete: "Delete file",
  file_download: "Download file",
  file_list_dir: "List folder",
  file_mkdir: "Create folder",
  file_pull: "Read file",
  file_push: "Send file",
  file_push_chunked: "Send file",
  file_read_text: "Read text file",
  file_rename: "Rename file",
  file_stat: "File details",
  file_transfer_abort: "Upload: cancel",
  file_transfer_chunk: "Upload: part",
  file_transfer_commit: "Upload: finish",
  file_transfer_download_chunk: "Download: part",
  file_transfer_download_start: "Download file",
  file_transfer_start: "Upload file",
  file_write_text: "Save text file",
  network_interfaces: "List network interfaces",
  network_probe: "Test tunnel",
  network_routing_apply: "Apply routing",
  network_routing_status: "Read routing state",
  network_speed_test: "Speed test",
  network_status: "Read network state",
  network_traffic_import_vnstat: "Import vnStat traffic",
  package_update_apply: "Install OS updates",
  package_update_batch: "Install OS updates",
  package_update_plan: "Check for OS updates",
  process_list: "List processes",
  process_logs: "Read process log",
  process_restart: "Restart process",
  process_start: "Start process",
  process_status: "Read process state",
  process_stop: "Stop process",
  restore: "Restore backup",
  restore_rollback: "Undo restore",
  runtime_config_sync: "Apply settings",
  service_action: "Change service",
  service_inventory: "List services",
  service_logs: "Read service log",
  shell_argv: "Command",
  shell_pty: "Command in a terminal",
  shell_script: "Script",
  storage_inventory: "Read disks",
  terminal_open: "Terminal",
  user_sessions: "List logged-in users",
};

const SCHEDULED_PREFIX = "scheduled_";

/** The type without the marker the worker adds to jobs it starts itself. */
export function baseJobType(commandType: string): string {
  return commandType.startsWith(SCHEDULED_PREFIX)
    ? commandType.slice(SCHEDULED_PREFIX.length)
    : commandType;
}

/** What the job does, for example "Restart process". */
export function jobTypeLabel(commandType: string): string {
  const base = baseJobType(commandType);
  return (
    (JOB_TYPE_LABELS as Record<string, string>)[base] ??
    sentence(base.replace(/_/g, " "))
  );
}

/* State of a whole job ------------------------------------------------------- */

const JOB_STATUS_LOOKS: Record<GeneratedJobStatus, StateLook> = {
  agent_timeout: { label: "Timed out", tone: "bad" },
  canceled: { label: "Stopped", tone: "off" },
  completed: { label: "Succeeded", tone: "ok" },
  control_timeout: { label: "No answer", tone: "bad" },
  failed: { label: "Failed", tone: "bad" },
  partial_success: { label: "Partly succeeded", tone: "warn" },
  queued: { active: true, label: "Waiting", tone: "info" },
  rejected: { label: "Not started", tone: "bad" },
  running: { active: true, label: "Running", tone: "info" },
  skipped: { label: "Skipped", tone: "off" },
};

export function jobStatusLook(status: string): StateLook {
  return (
    (JOB_STATUS_LOOKS as Record<string, StateLook>)[status] ??
    unknownState(status)
  );
}

export function jobIsFinal(status: string | null | undefined): boolean {
  return (JOB_TERMINAL_STATUSES as readonly string[]).includes(status ?? "");
}

/* State of a job on one server ------------------------------------------------ */

const TARGET_STATUS_LOOKS: Record<GeneratedJobTargetStatus, StateLook> = {
  agent_lost: { label: "Agent restarted", tone: "bad" },
  agent_timeout: { label: "Timed out", tone: "bad" },
  canceled: { label: "Stopped", tone: "off" },
  completed: { label: "Succeeded", tone: "ok" },
  control_timeout: { label: "No answer", tone: "bad" },
  dispatching: { active: true, label: "Starting", tone: "info" },
  failed: { label: "Failed", tone: "bad" },
  queued: { active: true, label: "Waiting", tone: "info" },
  rejected: { label: "Refused", tone: "bad" },
  running: { active: true, label: "Running", tone: "info" },
  skipped: { label: "Skipped", tone: "off" },
};

/**
 * One server's part of a job. Pass `offline` when the server is not connected:
 * a job that is "starting" there is really waiting for the server.
 */
export function targetStatusLook(
  status: string,
  { offline = false }: { offline?: boolean } = {},
): StateLook {
  if (offline && status === "dispatching") {
    return { active: true, label: "Waiting for server", tone: "info" };
  }
  return (
    (TARGET_STATUS_LOOKS as Record<string, StateLook>)[status] ??
    unknownState(status)
  );
}

export function targetIsFinal(status: string | null | undefined): boolean {
  return (JOB_TARGET_TERMINAL_STATUSES as readonly string[]).includes(
    status ?? "",
  );
}

/* Reasons --------------------------------------------------------------------- */

/**
 * Reason codes the control plane and the agent write into `message`, either
 * alone or as "code: sentence". Keys are matched anywhere in the message,
 * first match wins, so put the more specific code first.
 */
const REASONS: ReadonlyArray<readonly [code: string, sentence: string]> = [
  ["target_never_connected", "This server has never connected, so nothing was sent"],
  ["target_suspended", "This server is suspended, so nothing was sent"],
  ["fixed_target_unavailable", "This server no longer exists or its access was revoked"],
  ["busy_agent_active_jobs", "Another job was running there; agent updates need the server to be idle"],
  ["exclusive_command_already_active", "Another job that must run alone was active there"],
  ["network_speed_test_peer_unavailable", "The server at the other end of the tunnel could not take part"],
  ["no_reply", "No reply"],
  ["ping_exit:Some(1)", "No reply"],
  ["ping_exit", "Ping could not run"],
  ["ping_measurement_incomplete", "The answer of ping could not be read"],
  ["ping_output_unparseable", "The answer of ping could not be read"],
  ["target agent lacks agent update capability", "The agent there may not update itself"],
  ["target agent lacks restore capability", "The agent there may not restore files"],
  ["target agent lacks process limit capability", "The agent there cannot limit processes"],
  ["target agent lacks root runtime network capability", "The agent there cannot change the network"],
  ["agent_update_check: asset_missing", "The release has no agent for this architecture"],
  ["agent_update_check: unsupported_arch", "This agent does not support updates on its architecture"],
  ["agent_update_check: downgrade_blocked", "The available build is older than the running one"],
  ["agent_update_check: version_not_orderable", "The running version and release version could not be compared"],
  ["agent update activation heartbeat reported artifact hash", "The agent reconnected with a different build"],
  ["registered agent update artifact missing", "The build selected for this server is not registered"],
  ["agent_update_release_missing", "This agent build is not registered as a release"],
  ["agent_update_release_unavailable", "The agent release could not be checked"],
  ["agent_update_restart_missing_heartbeat", "The agent did not come back after the update"],
  ["agent update activation restart did not reconnect", "The agent did not come back after the update"],
  ["agent_process_restarted", "The agent restarted before it reported a result"],
  ["agent_incarnation_mismatch", "The agent restarted before it reported a result"],
  ["agent_not_online", "The server was offline"],
  ["agent_session_closed", "The connection to the server broke off"],
  ["agent_session_command_queue_full", "The server had too many commands waiting"],
  ["gateway_control_url_missing", "The control plane has no gateway configured"],
  ["unsupported_command_version", "The agent there is too old for this; update it first"],
  ["agent_rejected_unsupported_command_version", "The agent there is too old for this; update it first"],
  ["agent_returned_lower_command_version", "The agent there is too old for this; update it first"],
  ["package_update_confirmation_stale", "The updates changed since the list was made; check again and review the new list"],
  ["package_update_plan_too_large", "There are more updates than can be reviewed; install some on the server first"],
  ["host_package_provider_changed", "The package manager there changed; check for updates again"],
  ["host_package_provider_mismatch", "The package manager there changed; check for updates again"],
  ["host_package_command_timed_out", "The package manager did not finish in time"],
  ["backup scope exceeds uncompressed payload limit", "The chosen files are larger than this server's backup limit"],
  ["backup archive exceeds archive limit", "The backup is larger than this server's limit"],
  ["backup file count limit exceeded", "Too many files for one backup"],
  ["backup scanned path limit exceeded", "Too many files and folders to look through"],
  ["backup scope captured no regular files", "None of the chosen paths has any files on this server"],
  ["backup path is a symlink", "A chosen path is a symbolic link; turn on \"Follow symbolic links\" to back up what it points to"],
  ["restore scope matched no archive entries", "The backup has none of the chosen files"],
  ["restore archive size mismatch", "The file on the server is not the stored backup; copy it again"],
  ["restore archive sha256 mismatch", "The file on the server is not the stored backup; copy it again"],
  ["restore archive exceeds configured limit", "The backup is larger than this server accepts"],
  ["command_timeout", "Stopped at the time limit"],
  ["control_deadline_elapsed", "No result before the time limit"],
  ["control deadline elapsed", "No result before the time limit"],
  ["operator_aborted_rollout", "Stopped before this server's turn"],
  ["operator_cancel_requested", "Stopped by an operator"],
  ["operator_stopped_job", "Stopped by an operator"],
  ["command_canceled", "Stopped by an operator"],
];

const STATUS_REASONS: Partial<Record<GeneratedJobTargetStatus, string>> = {
  agent_lost: "The agent restarted before it reported a result",
  agent_timeout: "Stopped at the time limit",
  canceled: "Stopped before it finished",
  control_timeout: "No result before the time limit",
  rejected: "The agent refused it without giving a reason",
};

/** The sentence for a message that carries one of these codes. */
export function knownReason(message: string): string | null {
  return REASONS.find(([code]) => message.includes(code))?.[1] ?? null;
}

type TargetReasonInput = {
  exit_code?: number | null;
  message?: string | null;
  status: string;
};

/** Update receipts are useful even for a successful job. The server may
 * already be current or still need the operator to activate its download. */
export function targetDetail(target: TargetReasonInput): string | null {
  if (target.status === "running" && target.message === "Waiting for the updated agent to reconnect") {
    return target.message;
  }
  if (target.status !== "completed") return targetReason(target);
  switch (target.message) {
    case "agent_update_check: current":
      return "Already up to date";
    case "agent_update: staged":
      return "Downloaded, ready to switch";
    case "agent_update_activation: activated_pending_restart":
      return "Installed, restart not verified";
    case "agent_update_rollback: rolled_back_pending_restart":
      return "Previous build restored, restart required";
    case "agent update activation heartbeat verified after restart":
      return "Restarted with the verified build";
    default:
      return null;
  }
}

/**
 * Why a server did not succeed, in one line, or null when there is nothing to
 * explain. The unchanged `message` belongs into the technical details.
 */
export function targetReason(target: TargetReasonInput): string | null {
  if (target.status === "completed") return null;
  const message = target.message?.trim() ?? "";
  const known = knownReason(message);
  if (known) return known;
  const active = !targetIsFinal(target.status);
  if (message && message !== target.status && message !== "accepted") {
    // An unfinished target carries progress notes, not a reason.
    if (active || APPLYING.test(message)) return null;
    return sentence(withoutCode(message));
  }
  if (active) return null;
  if (target.exit_code !== null && target.exit_code !== undefined) {
    return `Exit code ${target.exit_code}`;
  }
  return (
    (STATUS_REASONS as Record<string, string | undefined>)[target.status] ??
    null
  );
}

/**
 * Says why settings were sent, not why they could not be applied. That is in
 * the result of the job.
 */
const APPLYING = /^runtime_config_sync: [a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;

/** "some_code: Readable sentence" without the code. A code alone becomes words. */
function withoutCode(message: string): string {
  const [, text] =
    message.match(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)+:\s+(\S[\s\S]*)$/) ?? [];
  const said = text ?? message;
  return /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/.test(said)
    ? said.replace(/_/g, " ")
    : said;
}

/* Counting servers -------------------------------------------------------------- */

export type OutcomeCounts = {
  /** Not final yet, whatever the reason. */
  active: number;
  failed: number;
  skipped: number;
  stopped: number;
  succeeded: number;
  total: number;
  /** Those of the active ones whose turn has not come. */
  waiting: number;
};

export function countOutcomes(
  statuses: Iterable<string>,
  expected = 0,
): OutcomeCounts {
  const counts: OutcomeCounts = {
    active: 0,
    failed: 0,
    skipped: 0,
    stopped: 0,
    succeeded: 0,
    total: 0,
    waiting: 0,
  };
  for (const status of statuses) {
    counts.total += 1;
    if (status === "completed") counts.succeeded += 1;
    else if (status === "skipped") counts.skipped += 1;
    else if (status === "canceled") counts.stopped += 1;
    else if (targetIsFinal(status)) counts.failed += 1;
    else {
      counts.active += 1;
      if (status === "queued") counts.waiting += 1;
    }
  }
  // Servers the control plane accepted but has not listed yet.
  const missing = Math.max(0, expected - counts.total);
  counts.active += missing;
  counts.waiting += missing;
  counts.total += missing;
  return counts;
}

/**
 * "3 failed, 94 succeeded, 2 running". Empty groups are left out. Pass how
 * many were sent to a server that is not connected.
 */
export function outcomeText(counts: OutcomeCounts, offline = 0): string {
  const running = counts.active - counts.waiting - offline;
  const parts = [
    counts.failed > 0 && `${counts.failed} failed`,
    counts.succeeded > 0 && `${counts.succeeded} succeeded`,
    running > 0 && `${running} running`,
    counts.waiting > 0 && `${counts.waiting} waiting`,
    offline > 0 &&
      `${offline} waiting for ${offline === 1 ? "an offline server" : "offline servers"}`,
    counts.skipped > 0 && `${counts.skipped} skipped`,
    counts.stopped > 0 && `${counts.stopped} stopped`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : "No servers";
}

export function outcomeTone(counts: OutcomeCounts): Tone {
  if (counts.active > 0) return "info";
  if (counts.failed > 0) return counts.succeeded > 0 ? "warn" : "bad";
  if (counts.succeeded > 0) return "ok";
  return "off";
}

/* Approvals, staged runs, maintenance --------------------------------------------- */

const APPROVAL_LOOKS: Record<"approved" | "pending" | "rejected", StateLook> = {
  approved: { label: "Approved", tone: "ok" },
  pending: { label: "Waiting for approval", tone: "warn" },
  rejected: { label: "Rejected", tone: "off" },
};

export function approvalStatusLook({
  job_recorded,
  status,
}: Pick<JobApprovalRecord, "job_recorded" | "status">): StateLook {
  if (status === "approved" && job_recorded === false) {
    return { label: "Approved, not started", tone: "warn" };
  }
  return (
    (APPROVAL_LOOKS as Record<string, StateLook>)[status] ??
    unknownState(status)
  );
}

const MAINTENANCE_LOOKS: Record<GeneratedServerJobStatus, StateLook> = {
  canceled: { label: "Canceled", tone: "off" },
  completed: { label: "Done", tone: "ok" },
  failed: { label: "Failed", tone: "bad" },
  queued: { active: true, label: "Waiting", tone: "info" },
  running: { active: true, label: "Running", tone: "info" },
};

/** Jobs of the control plane itself, such as cleaning up stored files. */
export function maintenanceStatusLook(status: string): StateLook {
  return (
    (MAINTENANCE_LOOKS as Record<string, StateLook>)[status] ??
    unknownState(status)
  );
}

/* Lengths of time ------------------------------------------------------------------ */

/** "45 s", "4 min 10 s", "1 h", "2 d 3 h". Never more than two units. */
export function durationText(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const units = [
    [86_400, "d"],
    [3_600, "h"],
    [60, "min"],
    [1, "s"],
  ] as const;
  const index = units.findIndex(([size]) => total >= size);
  if (index < 0) return "0 s";
  const [size, unit] = units[index];
  const amount = Math.floor(total / size);
  const next = units[index + 1];
  const rest = next ? Math.floor((total % size) / next[0]) : 0;
  return rest > 0 ? `${amount} ${unit} ${rest} ${next[1]}` : `${amount} ${unit}`;
}

/* Helpers ----------------------------------------------------------------------- */

function unknownState(value: string): StateLook {
  return { label: sentence(value.replace(/_/g, " ")) || "Unknown", tone: "off" };
}

/** Starts with a capital letter. */
export function sentence(value: string): string {
  const text = value.trim();
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}
