import type { FrozenJob } from "../frozenJob";
import {
  reviewedJobTimeout,
  DEFAULT_MAX_JOB_TIMEOUT_SECS,
} from "../jobMaxTimeout";
import {
  buildPrivilegeAssertion,
  buildPrivilegeForJobOperation,
  canonicalDbPrivilegeIntent,
  parseCommandArgv,
  textPayloadHashHex,
  type PrivilegeMaterial,
} from "../privilege";
import { selectorExpressionForClientIds } from "../searchExpression";
import type {
  BackupArtifactRecord,
  BackupRequestRecord,
  CreateMigrationLinkRequest,
  CreateRestorePlanRequest,
  JobOperation,
  RestorePlanRecord,
} from "../types";
import type { FileTransferSessionRecord } from "../typesFileTransfer";

/**
 * Restoring a backup: its file is copied to the server first, then the agent
 * there unpacks it into a folder of its own. Nothing the server uses is
 * overwritten.
 */

/**
 * A backup holds up to 16,384 files, and the agent waits for the disk twice
 * per file. This is enough for 25 ms each time, which only slow disks need.
 * The command after a restore shares it.
 */
export const DEFAULT_RESTORE_SECS = 900;

/** The most files one undo can put back. */
export { MAX_RESTORE_ROLLBACK_FILES as UNDO_MAX_FILES } from "../generated/protocolContracts";

/** The agent takes at most this many parts (lifecycle/restore.rs). */
const AFTER_COMMAND_MAX_PARTS = 32;

/** What is wrong with the command that runs after a restore, or null. */
export function afterCommandProblem(command: string): string | null {
  if (!command.trim()) return null;
  let argv: string[];
  try {
    argv = parseCommandArgv(command);
  } catch (error) {
    return error instanceof Error ? error.message : "Cannot be read";
  }
  if (!argv[0]?.startsWith("/")) {
    return "Start with the full path of the program, such as /usr/bin/systemctl";
  }
  return argv.length > AFTER_COMMAND_MAX_PARTS
    ? `At most ${AFTER_COMMAND_MAX_PARTS} parts`
    : null;
}

/** Where the agent unpacks a backup. */
export function restoreFolder(backupId: string, serverId: string): string {
  return `/var/lib/vpsman/restores/${folderName(backupId)}/${folderName(serverId)}`;
}

function folderName(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 120) || "unknown";
}

const COPY_PREFIX = "/tmp/vpsman-restore-";

/** Where the backup file is copied to on the server. */
export function copyPath(backupId: string): string {
  return `${COPY_PREFIX}${backupId.replace(/[^a-zA-Z0-9-]/g, "-")}.tar`;
}

/** Whether a transfer was such a copy, which only the restore needs. */
export function isRestoreCopy(path: string): boolean {
  return path.startsWith(COPY_PREFIX);
}

/* The copied file ------------------------------------------------------------- */

/** A finished upload on the server that is exactly the stored backup file. */
export type CopiedFile = {
  key: string;
  observedAt: string;
  path: string;
  sessionId: string;
  sha256Hex: string;
  sizeBytes: number;
};

/**
 * Finished uploads that match the stored file by size and SHA-256, newest
 * first. Path, size and hash of a restore always come from such a record.
 */
export function copiedFiles(
  transfers: readonly FileTransferSessionRecord[],
  file: Pick<BackupArtifactRecord, "sha256_hex" | "size_bytes"> | null,
  serverId: string,
): CopiedFile[] {
  if (!file || !serverId) return [];
  const sha = file.sha256_hex.toLowerCase();
  return transfers
    .filter(
      (transfer) =>
        transfer.client_id === serverId &&
        transfer.direction === "upload" &&
        transfer.status === "completed" &&
        transfer.path.startsWith("/") &&
        transfer.size_bytes === file.size_bytes &&
        transfer.sha256_hex?.toLowerCase() === sha,
    )
    .sort((left, right) => right.observed_at.localeCompare(left.observed_at))
    .map((transfer) => ({
      key: `${transfer.client_id}:${transfer.session_id}`,
      observedAt: transfer.observed_at,
      path: transfer.path,
      sessionId: transfer.session_id,
      sha256Hex: transfer.sha256_hex ?? "",
      sizeBytes: transfer.size_bytes ?? 0,
    }));
}

/* Restore job ------------------------------------------------------------------ */

export type RestoreRun = {
  /** Program and arguments to start after the files are in place. */
  afterCommand: string;
  copy: CopiedFile;
  dryRun: boolean;
  folder: string | null;
  scope: Pick<BackupRequestRecord, "id" | "include_config" | "paths">;
  serverId: string;
  timeLimitSecs: number;
  /** Go on although the agent there does not run as root. */
  withoutRoot: boolean;
};

/** The reviewed restore. Signed and sent exactly like this. */
export function freezeRestoreJob(run: RestoreRun): FrozenJob {
  const { copy, scope } = run;
  if (!scope.include_config && scope.paths.length === 0) {
    throw new Error("This backup contains nothing that can be restored");
  }
  if (scope.include_config && !run.folder?.trim()) {
    throw new Error("Agent settings can only be restored into a folder");
  }
  const sha256Hex = copy.sha256Hex.trim().toLowerCase();
  if (
    !copy.path.startsWith("/") ||
    !Number.isSafeInteger(copy.sizeBytes) ||
    copy.sizeBytes <= 0 ||
    !/^[0-9a-f]{64}$/.test(sha256Hex)
  ) {
    throw new Error("The copied file cannot be used. Copy the backup again");
  }
  const operation: JobOperation = {
    type: "restore",
    source_backup_request_id: scope.id,
    archive_transfer_session_id: copy.sessionId,
    paths: scope.paths,
    include_config: scope.include_config,
    destination_root: run.folder?.trim() || null,
    archive_path: copy.path.trim(),
    archive_size_bytes: copy.sizeBytes,
    archive_sha256_hex: sha256Hex,
    dry_run: run.dryRun,
    post_restore_argv: run.afterCommand.trim()
      ? parseCommandArgv(run.afterCommand)
      : [],
  };
  return {
    job_id: crypto.randomUUID(),
    selector_expression: selectorExpressionForClientIds([run.serverId]),
    target_client_ids: [run.serverId],
    destructive: !run.dryRun,
    confirmed: true,
    command: "restore",
    argv: [],
    operation,
    max_timeout_secs: reviewedJobTimeout(run.timeLimitSecs),
    force_unprivileged: run.withoutRoot,
    privileged: true,
  };
}

/** Puts back what a restore wrote, from the list in the restore's own output. */
export function freezeUndoJob(
  operation: JobOperation,
  serverId: string,
  { timeLimitSecs, withoutRoot }: Pick<RestoreRun, "timeLimitSecs" | "withoutRoot">,
): FrozenJob {
  return {
    job_id: crypto.randomUUID(),
    selector_expression: selectorExpressionForClientIds([serverId]),
    target_client_ids: [serverId],
    destructive: true,
    confirmed: true,
    command: "restore_rollback",
    argv: [],
    operation,
    max_timeout_secs: reviewedJobTimeout(timeLimitSecs),
    force_unprivileged: withoutRoot,
    privileged: true,
  };
}

/* Moving to another server ------------------------------------------------------ */

const NO_TRANSFER = "00000000-0000-0000-0000-000000000000";

/**
 * Save a recovery plan without copying files or recording a replacement.
 */
export async function signRestorePlan(
  {
    folder,
    note,
    scope,
    serverId,
  }: Pick<RestoreRun, "folder" | "scope" | "serverId"> & { note: string | null },
  privilegeMaterial: PrivilegeMaterial,
): Promise<CreateRestorePlanRequest> {
  const operation: JobOperation = {
    type: "restore",
    source_backup_request_id: scope.id,
    archive_transfer_session_id: NO_TRANSFER,
    paths: scope.paths,
    include_config: scope.include_config,
    destination_root: folder?.trim() || null,
    archive_size_bytes: null,
    archive_sha256_hex: null,
  };
  const { privilegeAssertion } = await buildPrivilegeForJobOperation({
    clientIds: [serverId],
    commandType: "restore",
    operation,
    privilegeMaterial,
    selectorExpression: selectorExpressionForClientIds([serverId]),
    maxTimeoutSecs: DEFAULT_MAX_JOB_TIMEOUT_SECS,
  });
  return {
    source_backup_request_id: scope.id,
    target_client_id: serverId,
    paths: scope.paths,
    include_config: scope.include_config,
    destination_root: folder?.trim() || null,
    confirmed: true,
    note,
    privilege_assertion: privilegeAssertion,
  };
}

/** The text whose hash is signed for "this server replaces that one". */
export function replacementPayloadText(
  plan: RestorePlanRecord,
  note: string | null,
): string {
  return JSON.stringify({
    destination_root: plan.destination_root ?? null,
    include_config: plan.include_config,
    note,
    paths: plan.paths,
    restore_plan_id: plan.id,
    source_backup_request_id: plan.source_backup_request_id,
    source_client_id: plan.source_client_id,
    target_client_id: plan.target_client_id,
    version: 1,
  });
}

/** The note cannot change once saved, so a saved one has to be sent again as it is. */
export async function signReplacement(
  plan: RestorePlanRecord,
  note: string | null,
  privilegeMaterial: PrivilegeMaterial,
): Promise<CreateMigrationLinkRequest> {
  const payloadHash = await textPayloadHashHex(
    replacementPayloadText(plan, note),
  );
  return {
    restore_plan_id: plan.id,
    confirmed: true,
    note,
    privilege_assertion: await buildPrivilegeAssertion({
      intent: canonicalDbPrivilegeIntent({
        action: "migration.link",
        target: plan.id,
        selectorExpression: null,
        resolvedTargets: [plan.source_client_id, plan.target_client_id],
        confirmed: true,
        payloadHash,
      }),
      privilegeMaterial,
    }),
  };
}
