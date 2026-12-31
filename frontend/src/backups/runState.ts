import { targetIsFinal, targetStatusLook } from "../jobLabels";
import type { BackupArtifactRecord, BackupRequestRecord } from "../types";
import type { Tone } from "../ui/display";
import { formatFullTime } from "../utils";
import { fileIsUsable } from "./protection";

/**
 * A cleanup receipt proves an archive was detached. Age is insufficient
 * because a plan can protect its newest copies beyond the day limit.
 */
export type BackupRunState = {
  code: /** A recorded retention action removed the artifact link. */
    | "cleaned_up"
    | "failed"
    | "file_missing"
    /** A stored file without a backup that could name its contents. */
    | "file_only"
    | "no_file"
    | "ready"
    | "running"
    | "stopped";
  /** One sentence for the sheet; null when the label says it all. */
  detail: string | null;
  label: string;
  /** Still changing, so the dot may pulse. */
  pulse?: boolean;
  tone: Tone;
};

export function backupRunState(
  backup: Pick<BackupRequestRecord, "status" | "artifact_pruned_at">,
  file: BackupArtifactRecord | null,
  /** State of the job that made it; null when it is not known here. */
  jobStatus: string | null,
): BackupRunState {
  switch (backup.status) {
    case "artifact_metadata_recorded":
      return fileIsUsable(file)
        ? { code: "ready", detail: null, label: "Ready", tone: "ok" }
        : {
            code: "file_missing",
            detail: `The backup was made, but its file cannot be read (${file ? fileStateLabel(file.status).toLowerCase() : "not in the list"}).`,
            label: "File missing",
            tone: "bad",
          };
    case "execution_failed":
      // The server did its part, so the file can still be made from its output.
      return jobStatus === "completed"
        ? {
            code: "no_file",
            detail:
              "The server made the backup, but its file could not be stored.",
            label: "Failed",
            tone: "bad",
          }
        : { code: "failed", detail: null, label: "Failed", tone: "bad" };
    case "execution_canceled":
      return { code: "stopped", detail: null, label: "Stopped", tone: "off" };
    default:
      break;
  }
  if (backup.artifact_pruned_at) {
    return {
      code: "cleaned_up",
      detail: `Cleanup removed the link to this file on ${formatFullTime(backup.artifact_pruned_at)}.`,
      label: "Cleaned up",
      tone: "off",
    };
  }
  if (jobStatus === "canceled" || jobStatus === "skipped") {
    const look = targetStatusLook(jobStatus);
    return {
      code: "stopped",
      label: look.label,
      tone: look.tone,
      detail: null,
    };
  }
  if (
    jobStatus &&
    jobStatus !== "partial_success" &&
    !targetIsFinal(jobStatus)
  ) {
    const look = targetStatusLook(jobStatus);
    return {
      code: "running",
      detail: null,
      label: look.label,
      pulse: true,
      tone: "info",
    };
  }
  if (
    jobStatus &&
    jobStatus !== "completed" &&
    jobStatus !== "partial_success"
  ) {
    const look = targetStatusLook(jobStatus);
    return { code: "failed", detail: null, label: look.label, tone: look.tone };
  }
  return {
    code: "no_file",
    detail: jobStatus
      ? "The job finished, but no file is stored. It was cleaned up, or it could not be saved."
      : "No file is stored for this backup.",
    label: "No file",
    tone: "warn",
  };
}

const FILE_STATES: Record<string, string> = {
  active: "Stored",
  creating: "Being saved",
  delete_failed: "Could not be deleted",
  deleted: "Deleted",
  deleting: "Being deleted",
  missing: "Missing in storage",
  tombstoned: "Record only",
};

export function fileStateLabel(status: string): string {
  return FILE_STATES[status] ?? status.replace(/_/g, " ");
}

/** The name a downloaded backup gets: server, backup and file. */
export function downloadName(
  file: Pick<BackupArtifactRecord, "client_id" | "id">,
  backup: Pick<BackupRequestRecord, "id">,
): string {
  const server =
    file.client_id.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 120) || "unknown";
  return `${server}-${backup.id.slice(0, 8)}-${file.id.slice(0, 8)}.tar`;
}

/** Where a file uploaded by hand is stored. */
export function objectKeyFor(
  backup: Pick<BackupRequestRecord, "client_id" | "id" | "artifact_pruned_at">,
): string {
  const name = backup.artifact_pruned_at
    ? `${backup.id}-replacement-${Date.parse(backup.artifact_pruned_at)}`
    : backup.id;
  return `backups/${backup.client_id}/${name}.tar`;
}
