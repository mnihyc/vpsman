import {
  MAX_RESTORE_ROLLBACK_FILES,
  MAX_RESTORE_ROLLBACK_MANIFEST_BYTES,
} from "../generated/protocolContracts";
import type {
  JobOperation,
  JobOutputRecord,
  RestoreRollbackFile,
} from "../types";
import { base64ToBytes } from "../fileTransfer";
import { decodeOutputPreview } from "../utils";

/** What the agent reported about a restore or its undo, read from the output. */

type RestoreStatusFile = {
  archive_path?: string;
  destination_path?: string;
  rollback_path?: string | null;
  sha256_hex?: string;
  size_bytes?: number;
};

/** How the command after the restore ended (lifecycle/restore.rs). */
type AgentCommand = {
  exit_code?: number | null;
  reason?: string;
  status?: string;
  stderr_preview?: string;
  stdout_preview?: string;
};

type AgentStatus = {
  report_parts?: number;
  report_bytes?: number;
  index?: number;
  data?: string;
  destination_root?: string | null;
  failed_count?: number;
  failures?: Array<{ destination_path?: string; error?: string }>;
  matched_count?: number;
  post_restore?: AgentCommand;
  restored_count?: number;
  restored_files?: RestoreStatusFile[];
  rollback_available?: boolean;
  rolled_back_count?: number;
  status?: string;
  type?: string;
};

export type RestoreOutcome =
  | { files: number; kind: "tested" }
  | {
      /** The command that ran afterwards failed. The files are there anyway. */
      failedCommand: FailedCommand | null;
      files: number;
      folder: string | null;
      kind: "restored";
      incompleteReport?: boolean;
      undoable: boolean;
    };

type FailedCommand = {
  /** "ended with exit code 1", completes "the command afterwards ...". */
  how: string;
  /** The start of what it has printed, errors first. */
  printed: string | null;
};

function failedCommand(status: AgentStatus): FailedCommand | null {
  if (status.status !== "post_restore_failed") return null;
  const command = status.post_restore ?? {};
  const printed = [command.stderr_preview, command.stdout_preview]
    .flatMap((text) => text?.trim() || [])
    .join("\n");
  return {
    how:
      command.status === "timed_out"
        ? "took too long"
        : command.status === "canceled"
          ? "was stopped"
          : typeof command.exit_code === "number"
            ? `ended with exit code ${command.exit_code}`
            : "failed",
    printed: printed || null,
  };
}

function canUndo(status: AgentStatus): boolean {
  const count = status.restored_files?.length ?? 0;
  return (
    status.rollback_available === true &&
    count > 0 &&
    count <= MAX_RESTORE_ROLLBACK_FILES &&
    (status.restored_count ?? count) === count
  );
}

export function restoreOutcome(
  outputs: readonly JobOutputRecord[],
  serverId: string,
): RestoreOutcome | null {
  const status = agentStatus(outputs, serverId, "restore");
  if (!status) return null;
  if (status.status === "rehearsed") {
    return { files: status.matched_count ?? 0, kind: "tested" };
  }
  return {
    failedCommand: failedCommand(status),
    files: status.restored_count ?? status.restored_files?.length ?? 0,
    folder: status.destination_root ?? null,
    kind: "restored",
    ...(status.report_parts !== undefined ? { incompleteReport: true } : {}),
    undoable: canUndo(status),
  };
}

export type UndoOutcome = {
  failures: Array<{ path: string; reason: string }>;
  undone: number;
  /** Files from the source still to undo after this selection. */
  remaining?: number;
};

export function undoOutcome(
  outputs: readonly JobOutputRecord[],
  serverId: string,
): UndoOutcome | null {
  const status = agentStatus(outputs, serverId, "restore_rollback");
  return (
    status && {
      failures: (status.failures ?? []).map((failure) => ({
        path: failure.destination_path ?? "unknown file",
        reason: failure.error ?? "no reason given",
      })),
      undone: status.rolled_back_count ?? 0,
    }
  );
}

/**
 * The undo of a restore. Also possible when the command after the restore
 * failed (exit code 1): the files are in place then, and this is when an undo
 * matters most.
 */
export function undoOperation(
  restoreJobId: string,
  serverId: string,
  outputs: readonly JobOutputRecord[],
): Extract<JobOperation, { type: "restore_rollback" }> {
  const status = agentStatus(outputs, serverId, "restore");
  if (!status) {
    throw new Error("The restore has not reported which files it wrote");
  }
  if (
    (status.restored_count ?? status.restored_files?.length ?? 0) >
    MAX_RESTORE_ROLLBACK_FILES
  ) {
    throw new Error(`Undo is limited to ${MAX_RESTORE_ROLLBACK_FILES} files`);
  }
  if (status.report_parts !== undefined) {
    throw new Error("Undo needs the complete restore report");
  }
  if (!status.rollback_available) {
    if (status.restored_count || status.restored_files?.length)
      throw new Error("The agent did not offer undo for this restore");
    throw new Error("This run wrote no files, so there is nothing to undo");
  }
  const files = (status.restored_files ?? []).map(undoFile);
  if (new Set(files.map((f) => f.destination_path)).size !== files.length) {
    throw new Error(
      "The restore report contains repeated destinations. Check the original job.",
    );
  }
  if (!canUndo(status)) {
    throw new Error("The restore has not reported which files it wrote");
  }
  return {
    type: "restore_rollback",
    source_restore_job_id: restoreJobId,
    restored_files: files,
  };
}

/** A review must cover exactly the file list the API can accept. */
export function undoSelectionProblem(
  files: readonly RestoreRollbackFile[],
): string | null {
  if (!files.length) return "Choose at least one file to undo.";
  if (files.length > MAX_RESTORE_ROLLBACK_FILES)
    return `Select at most ${MAX_RESTORE_ROLLBACK_FILES} files.`;
  if (
    new TextEncoder().encode(JSON.stringify(files)).length >
    MAX_RESTORE_ROLLBACK_MANIFEST_BYTES
  )
    return "The selected paths are too long for one job. Choose fewer files and undo the rest separately.";
  return null;
}

function undoFile(file: RestoreStatusFile): RestoreRollbackFile {
  if (
    typeof file.archive_path !== "string" ||
    typeof file.destination_path !== "string" ||
    !file.destination_path.startsWith("/") ||
    typeof file.size_bytes !== "number" ||
    !Number.isSafeInteger(file.size_bytes) ||
    file.size_bytes < 0 ||
    typeof file.sha256_hex !== "string" ||
    !/^[0-9a-f]{64}$/i.test(file.sha256_hex)
  ) {
    throw new Error("The restore reported a file that cannot be read");
  }
  return {
    archive_path: file.archive_path,
    destination_path: file.destination_path,
    rollback_path: file.rollback_path ?? null,
    restored_size_bytes: file.size_bytes,
    restored_sha256_hex: file.sha256_hex,
  };
}

function agentStatus(
  outputs: readonly JobOutputRecord[],
  serverId: string,
  type: string,
): AgentStatus | null {
  for (const output of outputs) {
    if (
      output.client_id !== serverId ||
      output.stream !== "status" ||
      !output.done
    ) {
      continue;
    }
    const status = parseStatus(output.data_base64);
    if (status?.type !== type) continue;
    if (status.report_parts === undefined) return status;
    const complete = readReport(outputs, output.job_id, serverId, status);
    if (complete) return complete;
    // The final row still tells us how many files were written. Never
    // authorize undo from that summary, or assume zero rollback failures.
    if (type === "restore" && typeof status.restored_count === "number") {
      return {
        ...status,
        restored_files: undefined,
        rollback_available: false,
      };
    }
    return null;
  }
  return null;
}

function readReport(
  outputs: readonly JobOutputRecord[],
  jobId: string,
  serverId: string,
  status: AgentStatus,
): AgentStatus | null {
  // A summary alone cannot authorize rollback of a subset of files.
  const parts = outputs
    .filter(
      (row) =>
        row.job_id === jobId &&
        row.client_id === serverId &&
        row.stream === "status" &&
        !row.done,
    )
    .map((row) => parseStatus(row.data_base64))
    .filter((part): part is AgentStatus => part?.type === "restore_report_part")
    .sort((a, b) => (a.index ?? -1) - (b.index ?? -1));
  if (
    parts.length !== status.report_parts ||
    parts.some((part, i) => part.index !== i || typeof part.data !== "string")
  )
    return null;
  // The agent splits on whole base64 groups. Decode UTF-8 only once,
  // because a filename can span two parts.
  try {
    const bytes = base64ToBytes(parts.map((part) => part.data).join(""));
    if (bytes.length !== status.report_bytes) return null;
    const parsed = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    ) as AgentStatus;
    return parsed?.type === status.type && parsed.status === status.status
      ? parsed
      : null;
  } catch {
    return null;
  }
}

function parseStatus(dataBase64: string): AgentStatus | null {
  try {
    const parsed: unknown = JSON.parse(decodeOutputPreview(dataBase64));
    return typeof parsed === "object" && parsed !== null
      ? (parsed as AgentStatus)
      : null;
  } catch {
    // A failed job ends with plain text instead of a report.
    return null;
  }
}
