import type {
  JobOperation,
  JobOutputRecord,
  RestoreRollbackFile,
} from "../types";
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
    undoable:
      status.rollback_available === true &&
      (status.restored_files?.length ?? 0) > 0,
  };
}

export type UndoOutcome = {
  failures: Array<{ path: string; reason: string }>;
  undone: number;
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
): JobOperation {
  const status = agentStatus(outputs, serverId, "restore");
  if (!status) {
    throw new Error("The restore has not reported which files it wrote");
  }
  if (!status.rollback_available) {
    throw new Error("This run wrote no files, so there is nothing to undo");
  }
  const files = (status.restored_files ?? []).map(undoFile);
  if (files.length === 0) {
    throw new Error("The restore has not reported which files it wrote");
  }
  return {
    type: "restore_rollback",
    source_restore_job_id: restoreJobId,
    restored_files: files,
  };
}

function undoFile(file: RestoreStatusFile): RestoreRollbackFile {
  if (
    typeof file.archive_path !== "string" ||
    typeof file.destination_path !== "string" ||
    typeof file.size_bytes !== "number" ||
    typeof file.sha256_hex !== "string"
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
    if (status?.type === type) return status;
  }
  return null;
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
