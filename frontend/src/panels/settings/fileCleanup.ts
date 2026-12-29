import { ApiResponseError } from "../../api";
import { errorText } from "../../errorText";
import { formatTime } from "../../utils";
import type {
  ArtifactCleanupPreviewRecord,
  ServerJobRecord,
} from "../../types";

export type FileType = "backup_artifact" | "file_transfer" | "job_output";
export type FileState = "active" | "both" | "delete_failed";

export const FILE_TYPES: ReadonlyArray<{
  detail: string;
  label: string;
  value: FileType;
}> = [
  {
    detail: "Output that was too long to be kept in the database",
    label: "Job output",
    value: "job_output",
  },
  {
    detail: "Files on their way to servers, and files fetched from them",
    label: "Transferred files",
    value: "file_transfer",
  },
  {
    detail: "Only archives that the backup history no longer needs",
    label: "Backups",
    value: "backup_artifact",
  },
];

/**
 * Files that are still being written or already being deleted match a question
 * without a state, too, but the control plane passes over them. A clean-up is
 * therefore always about these two states.
 */
export const FILE_STATES: ReadonlyArray<{ label: string; value: FileState }> = [
  { label: "Stored", value: "active" },
  { label: "Could not be deleted earlier", value: "delete_failed" },
  { label: "Both", value: "both" },
];

const STATE_QUESTION: Record<FileState, string> = {
  active: 'artifact.status = "active"',
  both: '(artifact.status = "active" || artifact.status = "delete_failed")',
  delete_failed: 'artifact.status = "delete_failed"',
};

export type CleanupChoice = {
  /** A condition written by hand. */
  condition: string;
  days: number | null;
  path: string;
  state: FileState;
  types: readonly FileType[];
};

export const FIRST_CHOICE: CleanupChoice = {
  condition: "",
  days: 30,
  path: "",
  state: "active",
  types: ["job_output", "file_transfer"],
};

export const MAX_DAYS = 3650;

export function daysProblem(days: number | null): string | null {
  return days !== null &&
    Number.isInteger(days) &&
    days >= 0 &&
    days <= MAX_DAYS
    ? null
    : `Enter 0 to ${MAX_DAYS} days.`;
}

/** What is missing before anybody can say what matches, or null. */
export function cleanupProblem(choice: CleanupChoice): string | null {
  return choice.types.length === 0
    ? "Choose at least one kind of file."
    : daysProblem(choice.days);
}

/** Files stored before this day, in UTC, are old enough: "2026-11-29". */
export function cutoffDate(days: number, nowMs: number): string {
  return new Date(nowMs - days * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, "2026-11-29".length);
}

/**
 * The question to the control plane. The age becomes a fixed day here, so the
 * answer and the deletion are about the very same files.
 */
export function cleanupExpression(
  { condition, days, path, state }: CleanupChoice,
  nowMs: number,
): string {
  return [
    days !== null && days > 0
      ? `artifact.created_at < "${cutoffDate(days, nowMs)}T00:00:00Z"`
      : null,
    STATE_QUESTION[state],
    path.trim() ? `artifact.object = "${quoted(path.trim())}*"` : null,
    condition.trim() ? `(${condition.trim()})` : null,
  ]
    .filter(Boolean)
    .join(" && ");
}

function quoted(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export type CleanupCount = {
  /** Files eligible for deletion at the time of this review. */
  deleted: number;
  /** Matching files that stay, because something still uses them. */
  kept: number;
};

/**
 * Null when the answer does not say enough to delete by: how old the files are,
 * how many are protected, and at least some of them by name.
 */
export function cleanupCount(
  preview: ArtifactCleanupPreviewRecord,
): CleanupCount | null {
  if (preview.matched_count === 0) return { deleted: 0, kept: 0 };
  const known =
    Boolean(preview.oldest_created_at && preview.newest_created_at) &&
    (preview.deletable_bytes === undefined ||
      (Number.isFinite(preview.deletable_bytes) &&
        preview.deletable_bytes >= 0 &&
        preview.deletable_bytes <= preview.matched_bytes)) &&
    typeof preview.retained_count === "number" &&
    typeof preview.reference_protected_count === "number" &&
    [
      preview.retained_count,
      preview.reference_protected_count,
      preview.in_progress_count ?? 0,
    ].every((count) => Number.isSafeInteger(count) && count >= 0) &&
    preview.retained_count +
      preview.reference_protected_count +
      (preview.in_progress_count ?? 0) ===
      preview.matched_count &&
    ((preview.representative_objects?.length ?? 0) > 0 ||
      Boolean(preview.full_list_download_url));
  return known
    ? {
        deleted: preview.retained_count!,
        kept: preview.reference_protected_count!,
      }
    : null;
}

/** How old the matching files are: "3 Jan 2026, 10:15 to 14 May 2026, 08:00". */
export function storedBetween(preview: ArtifactCleanupPreviewRecord): string {
  const [first, last] = [
    preview.oldest_created_at,
    preview.newest_created_at,
  ].map((time) => (time ? formatTime(time) : "–"));
  return first === last ? first : `${first} to ${last}`;
}

/** The answer is about this expression and these kinds, not an older question. */
export function answersQuestion(
  preview: ArtifactCleanupPreviewRecord,
  expression: string,
  types: readonly string[],
): boolean {
  return (
    preview.expression === expression &&
    preview.domains.length === types.length &&
    types.every((type) => preview.domains.includes(type))
  );
}

/** The control plane names transfers by their direction. */
const STORED_AS: Record<string, FileType> = {
  file_transfer_handoff: "file_transfer",
  file_transfer_source: "file_transfer",
};

export function fileTypeLabel(type: string): string {
  const known = STORED_AS[type] ?? type;
  return FILE_TYPES.find((entry) => entry.value === known)?.label ?? type;
}

export function fileTypeLabels(types: readonly string[]): string {
  return types.map(fileTypeLabel).join(", ");
}

/** The control plane stops counting there, so the question has to be smaller. */
const MOST_FILES = 10_000;

const REFUSALS: Record<string, string> = {
  artifact_cleanup_expression_invalid:
    "The condition cannot be read. Correct it and check again.",
  artifact_cleanup_preview_hash_mismatch:
    "The files changed since you looked. Close this and check again what would be deleted.",
  artifact_cleanup_review_scope_too_large: `More than ${MOST_FILES.toLocaleString("en-US")} files match, which is too many for one clean-up. Choose fewer kinds or older files first.`,
  operator_scope_insufficient:
    "Your account may not delete files of these kinds.",
  server_job_not_found_or_not_queued:
    "It has started already, so it cannot be canceled any more.",
};

export function cleanupRefusal(error: unknown): string {
  return (
    (error instanceof ApiResponseError && REFUSALS[error.code]) ||
    errorText(error)
  );
}

/* Clean-ups of the past --------------------------------------------------------------- */

/** "118 of 120 files deleted, 2 kept". */
export function cleanupResult(job: ServerJobRecord): string {
  const matched = fileCount(job.matched_count);
  switch (job.status) {
    case "queued":
      return `${matched} to check`;
    case "running":
      return `${job.deleted_count.toLocaleString("en-US")} of ${matched} deleted so far`;
    case "canceled":
      return "Nothing deleted";
    default: {
      if (job.deleted_count === job.matched_count)
        return `${fileCount(job.deleted_count)} deleted`;
      const meta = job.metadata;
      const skipped =
        meta && typeof meta === "object" && !Array.isArray(meta)
          ? meta.skipped_count
          : null;
      const extra =
        typeof skipped === "number" && skipped > 0
          ? `, ${skipped.toLocaleString("en-US")} skipped`
          : "";
      return `${job.deleted_count.toLocaleString("en-US")} of ${matched} deleted${extra}`;
    }
  }
}

/** Kinds of files the clean-up was about, as far as the record says. */
export function cleanupTypes(job: ServerJobRecord): string[] {
  const { metadata } = job;
  const domains =
    metadata && typeof metadata === "object" && !Array.isArray(metadata)
      ? metadata.domains
      : null;
  return Array.isArray(domains)
    ? domains.filter((domain): domain is string => typeof domain === "string")
    : [];
}

export function cleanupError(job: ServerJobRecord): string | null {
  return job.error === "actor_authority_revoked"
    ? "The account that started it may no longer delete these files."
    : job.error;
}

export function fileCount(count: number): string {
  return count === 1 ? "1 file" : `${count.toLocaleString("en-US")} files`;
}
