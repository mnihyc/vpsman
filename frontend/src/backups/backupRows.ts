import type {
  BackupArtifactRecord,
  BackupPolicyRecord,
  BackupRequestRecord,
} from "../types";
import { timestampMillis } from "../utils";
import { fileOf } from "./protection";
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

const DAY_MS = 86_400_000;

/** Every backup, and every file nobody claims, newest first. */
export function backupRows(
  backups: readonly BackupRequestRecord[],
  artifacts: readonly BackupArtifactRecord[],
  jobStates: ReadonlyMap<string, string>,
  plans: readonly BackupPolicyRecord[],
  now = Date.now(),
): BackupRow[] {
  const keptDays = new Map(
    plans.map((plan) => [plan.schedule_id, plan.retention_days]),
  );
  /** Days its plan keeps it, once they are over. */
  const expiredAfter = (backup: BackupRequestRecord): number | null => {
    const days = keptDays.get(backup.source_schedule_id ?? "");
    return days !== undefined &&
      now - timestampMillis(backup.created_at) > days * DAY_MS
      ? days
      : null;
  };
  const files = new Map(artifacts.map((file) => [file.id, file]));
  const claimed = new Set(backups.map((backup) => backup.artifact_id));
  const rows: BackupRow[] = backups.map((backup) => {
    const file = fileOf(backup, files);
    return {
      backup,
      clientId: backup.client_id,
      createdAt: backup.created_at,
      file,
      id: backup.id,
      state: backupRunState(
        backup,
        file,
        (backup.source_job_id && jobStates.get(backup.source_job_id)) || null,
        expiredAfter(backup),
      ),
    };
  });
  for (const file of artifacts) {
    if (claimed.has(file.id)) continue;
    rows.push({
      backup: null,
      clientId: file.client_id,
      createdAt: file.created_at,
      file,
      id: file.id,
      state: {
        code: "file_only",
        detail:
          "Its backup is older than the ones loaded here, or was deleted. Without it the file cannot be restored or downloaded.",
        label: "File only",
        tone: "off",
      },
    });
  }
  return rows.sort(
    (left, right) =>
      timestampMillis(right.createdAt) - timestampMillis(left.createdAt),
  );
}

/** Jobs are only needed for backups whose record leaves the end open. */
export function needsJobState(backup: BackupRequestRecord): boolean {
  return (
    backup.status === "requested_metadata_only" && backup.source_job_id !== null
  );
}

/** What the control plane writes by itself (jobs/job_dispatcher.rs). */
const LINKED_BY_ITSELF = "auto-linked from backup job ";

/** A note somebody wrote, not the one that only repeats the job. */
export function writtenNote({
  note,
}: Pick<BackupRequestRecord, "note">): string | null {
  return note && !note.startsWith(LINKED_BY_ITSELF) ? note : null;
}

/** Bytes of all stored files that can be read. */
export function storedBytes(rows: readonly BackupRow[]): number {
  return rows.reduce(
    (sum, { file }) =>
      sum + (file?.content_available ? file.size_bytes : 0),
    0,
  );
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
