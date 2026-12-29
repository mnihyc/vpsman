import type {
  BackupPolicyPrunePolicyRecord,
  BackupPolicyPruneRequest,
  BackupPolicyPruneResponse,
} from "../types";
import type { Tone } from "../ui/display";

/**
 * Removing backups that are older than their plan keeps them. A plan always
 * keeps its newest ones, whatever their age.
 */
export type CleanupChoice = {
  /** Remove the records but leave the files in storage. */
  recordsOnly: boolean;
  /** Null: every plan. */
  scheduleId: string | null;
};

export function cleanupPreviewRequest(
  choice: CleanupChoice,
): BackupPolicyPruneRequest {
  return {
    schedule_id: choice.scheduleId,
    dry_run: true,
    metadata_only: choice.recordsOnly,
    preview_hash: null,
    confirmed: false,
  };
}

/** Deletes exactly what the preview listed; the control plane checks the hash. */
export function cleanupRequest(
  choice: CleanupChoice,
  preview: BackupPolicyPruneResponse,
): BackupPolicyPruneRequest {
  return {
    schedule_id: choice.scheduleId,
    dry_run: false,
    metadata_only: choice.recordsOnly,
    preview_hash: preview.preview_hash,
    confirmed: true,
  };
}

type CleanupPlanRow = {
  id: string;
  keeps: string;
  label: string;
  matched: number;
  name: string;
  removed: number;
  tone: Tone;
};

export type CleanupSummary = {
  errors: string[];
  matched: number;
  plans: CleanupPlanRow[];
  removed: number;
};

export function summarizeCleanup(
  response: BackupPolicyPruneResponse,
): CleanupSummary {
  const sum = (pick: (plan: BackupPolicyPrunePolicyRecord) => number) =>
    response.policies.reduce((total, plan) => total + pick(plan), 0);
  return {
    errors: response.policies.flatMap((plan) => plan.object_delete_errors),
    matched: sum((plan) => plan.matched_rows),
    plans: response.policies.map((plan) => ({
      id: plan.schedule_id,
      keeps: keepsText(plan),
      matched: plan.matched_rows,
      name: plan.name,
      removed: plan.pruned_rows,
      ...planLook(plan),
    })),
    removed: sum((plan) => plan.pruned_rows),
  };
}

function planLook(plan: BackupPolicyPrunePolicyRecord): {
  label: string;
  tone: Tone;
} {
  switch (plan.status) {
    case "dry_run":
      return plan.matched_rows > 0
        ? { label: `${plan.matched_rows} to remove`, tone: "info" }
        : { label: "Nothing to remove", tone: "off" };
    case "no_matches":
      return { label: "Nothing to remove", tone: "off" };
    case "partial_error":
      return { label: "Some files could not be deleted", tone: "bad" };
    case "pruned":
      return { label: `${plan.pruned_rows} removed`, tone: "ok" };
    default:
      return { label: plan.status.replace(/_/g, " "), tone: "off" };
  }
}

/** "30 days, always the newest 7". */
export function keepsText(plan: {
  keep_last: number;
  retention_days: number;
}): string {
  const days = `${plan.retention_days} ${plan.retention_days === 1 ? "day" : "days"}`;
  return `${days}, always the newest ${plan.keep_last === 1 ? "one" : plan.keep_last}`;
}
