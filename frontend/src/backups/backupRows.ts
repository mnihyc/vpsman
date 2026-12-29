import type { BackupArtifactRecord, BackupRequestRecord } from "../types";
import { backupTime } from "./protection";
import { backupRunState, type BackupRunState } from "./runState";

/** One backup of one server with its file, as the history lists it. */
export type BackupRow = {
  /** Null for a stored file whose backup is not among the loaded ones. */
  backup: BackupRequestRecord | null;
  clientId: string;
  createdAt: string;
  file: BackupArtifactRecord | null;
  id: string;
  state: BackupRunState;
};

/** Each item comes from one database snapshot, including the state of
 * the job on this exact server. An unlinked file has no backup order. */
export type BackupEvidence = {
  backup: BackupRequestRecord | null;
  artifact: BackupArtifactRecord | null;
  target_status: string | null;
};

export function backupRow({
  backup,
  artifact,
  target_status,
}: BackupEvidence): BackupRow {
  if (backup) {
    const file =
      artifact?.id === backup.artifact_id &&
      artifact?.client_id === backup.client_id
        ? artifact
        : null;
    return {
      backup,
      clientId: backup.client_id,
      createdAt: backupTime(backup),
      file,
      id: backup.id,
      state: backupRunState(backup, file, target_status),
    };
  }
  if (!artifact) throw new Error("Missing backup and file");
  return {
    backup: null,
    clientId: artifact.client_id,
    createdAt: artifact.created_at,
    file: artifact,
    id: artifact.id,
    state: {
      code: "file_only",
      detail:
        "No backup request links to this file. It cannot be restored or downloaded from this list.",
      label: "File only",
      tone: "off",
    },
  };
}

/** What the control plane writes by itself (jobs/job_dispatcher.rs). */
const LINKED_BY_ITSELF = "auto-linked from backup job ";

/** A note somebody wrote, not the one that only repeats the job. */
export function writtenNote({
  note,
}: Pick<BackupRequestRecord, "note">): string | null {
  return note && !note.startsWith(LINKED_BY_ITSELF) ? note : null;
}

/** "/etc/nginx and 3 more", "Agent settings". */
export function contentsText(scope: {
  include_config: boolean;
  paths: readonly string[];
}): string {
  const [first, ...rest] = scope.paths;
  if (!first) return "Agent settings";
  const more = rest.length + (scope.include_config ? 1 : 0);
  return more > 0 ? `${first} and ${more} more` : first;
}
