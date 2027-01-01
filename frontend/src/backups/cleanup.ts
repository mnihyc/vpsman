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
  matched: number;
  name: string;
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
      tone: planTone(plan),
    })),
    removed: sum((plan) => plan.pruned_rows),
  };
}

function planTone(plan: BackupPolicyPrunePolicyRecord): Tone {
  switch (plan.status) {
    case "dry_run":
      return plan.matched_rows > 0 ? "info" : "off";
    case "partial_error":
      return "bad";
    case "pruned":
      return "ok";
    default:
      return "off";
  }
}

/** "30 days, at least 7": the newest stay however old they are. */
export function keepsText(plan: {
  keep_last: number;
  retention_days: number;
}): string {
  const days = `${plan.retention_days} ${plan.retention_days === 1 ? "day" : "days"}`;
  return `${days}, at least ${plan.keep_last === 1 ? "one" : plan.keep_last}`;
}
