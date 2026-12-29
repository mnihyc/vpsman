import { readableCode } from "../../auditMetadata";
import type {
  HistoryRetentionPolicyRecord,
  HistoryRetentionPolicyRequest,
  HistoryRetentionPruneDomainRecord,
  HistoryRetentionPruneRequest,
  HistoryRetentionPruneResponse,
} from "../../types";

/* What the control plane keeps ---------------------------------------------- */

export type HistoryKind = {
  /** Permission to change it, besides "Retention and cleanup". */
  changeScope: string;
  contains: string;
  /** Its name in a retention policy and, unless `exportName`, in an export. */
  domain: string;
  exportName?: string;
  label: string;
  minimumDays: number;
  /** How detail gets coarser with age. Only for measurements. */
  older?: string;
  /** In a sentence: "Cleaned up job output". */
  phrase: string;
  readScope: string;
  /** The worker trims measurements; everything else waits for a cleanup. */
  removal: "automatic" | "manual";
};

const MEASUREMENTS =
  "Exact values are kept for 1 day. After that, detail gets coarser with age, from one value per minute to one per day.";

export const HISTORY_KINDS: readonly HistoryKind[] = [
  {
    changeScope: "audit:read",
    contains: "Who did what",
    domain: "audit_logs",
    label: "Activity log",
    minimumDays: 1,
    phrase: "the activity log",
    readScope: "audit:read",
    removal: "manual",
  },
  {
    changeScope: "jobs:write",
    contains: "What commands printed, with stored result files",
    domain: "job_outputs",
    label: "Job output",
    minimumDays: 1,
    phrase: "job output",
    readScope: "jobs:read",
    removal: "manual",
  },
  {
    changeScope: "inventory:write",
    contains: "When servers went online, offline or changed state",
    domain: "client_status_history",
    label: "Server status history",
    minimumDays: 1,
    phrase: "the server status history",
    readScope: "fleet:read",
    removal: "manual",
  },
  {
    changeScope: "inventory:write",
    contains: "Past connections of the agents",
    domain: "gateway_sessions",
    label: "Server connections",
    minimumDays: 1,
    phrase: "the connection history",
    readScope: "fleet:read",
    removal: "manual",
  },
  {
    changeScope: "inventory:write",
    contains: "CPU, load, memory and disks",
    domain: "telemetry_rollups",
    label: "Server metrics",
    minimumDays: 1,
    older: MEASUREMENTS,
    phrase: "server metrics",
    readScope: "fleet:read",
    removal: "automatic",
  },
  {
    changeScope: "inventory:write",
    contains: "Speed of every network interface",
    domain: "telemetry_network_rates",
    label: "Network rates",
    minimumDays: 1,
    older: MEASUREMENTS,
    phrase: "network rates",
    readScope: "fleet:read",
    removal: "automatic",
  },
  {
    changeScope: "inventory:write",
    contains: "How much was sent and received, for quotas and billing",
    domain: "traffic_counter_rollups",
    exportName: "traffic_counter_samples",
    label: "Traffic totals",
    // Without a full month, usage in a billing period cannot be added up.
    minimumDays: 32,
    older:
      "Totals are kept per hour for 91 days. After that, detail gets coarser with age, to one value per day.",
    phrase: "traffic totals",
    readScope: "fleet:read",
    removal: "automatic",
  },
  {
    changeScope: "network:write",
    contains: "Latency and loss of the ping targets",
    domain: "telemetry_ping_rollups",
    label: "Ping history",
    minimumDays: 1,
    older: MEASUREMENTS,
    phrase: "the ping history",
    readScope: "network:read",
    removal: "automatic",
  },
  {
    changeScope: "network:write",
    contains: "Tunnel checks and speed tests",
    domain: "network_observations",
    label: "Network measurements",
    minimumDays: 1,
    older:
      "Tests somebody started are kept as they are. Automatic checks are exact for 1 day; after that, detail gets coarser with age.",
    phrase: "network measurements",
    readScope: "network:read",
    removal: "automatic",
  },
  {
    changeScope: "inventory:write",
    contains: "Load and queues of the control plane itself",
    domain: "system_metric_rollups",
    label: "Control plane metrics",
    minimumDays: 1,
    older: MEASUREMENTS,
    phrase: "control plane metrics",
    readScope: "fleet:read",
    removal: "automatic",
  },
];

/** The kind behind a policy. One added on the server first has no details. */
export function historyKind(domain: string): HistoryKind {
  return (
    HISTORY_KINDS.find((kind) => kind.domain === domain) ?? {
      changeScope: "history:write",
      contains: "",
      domain,
      label: readableCode(domain),
      minimumDays: 1,
      phrase: readableCode(domain).toLowerCase(),
      readScope: "fleet:read",
      removal: "manual",
    }
  );
}

/** Stored for another purpose, with no period of its own, but exportable. */
export const EXPORT_ONLY: ReadonlyArray<{
  contains: string;
  domain: string;
  label: string;
  /** The policy that decides whether it may be exported, if there is one. */
  policy: string | null;
  readScope: string;
}> = [
  {
    contains: "Every value of the last day",
    domain: "telemetry_samples",
    label: "Recent samples",
    policy: null,
    readScope: "fleet:read",
  },
  {
    contains: "Which backups exist",
    domain: "backup_artifacts",
    label: "Backup records",
    policy: null,
    readScope: "backups:read",
  },
  {
    contains: "Tunnels and how well they worked",
    domain: "topology_history",
    label: "Network layout",
    policy: "network_observations",
    readScope: "network:read",
  },
];

/** "30 days", "1 year", "10 years". */
export function keptFor(days: number): string {
  if (days >= 365 && days % 365 === 0) {
    const years = days / 365;
    return years === 1 ? "1 year" : `${years} years`;
  }
  return days === 1 ? "1 day" : `${days} days`;
}

/* Settings of one kind ------------------------------------------------------ */

export type RetentionDraft = {
  days: string;
  exportAllowed: boolean;
  enabled: boolean;
  note: string;
  limit: string;
  metadataOnly: boolean;
};

export function retentionDraft(
  policy: HistoryRetentionPolicyRecord,
): RetentionDraft {
  return {
    days: String(policy.retention_days),
    exportAllowed: policy.export_enabled,
    enabled: policy.enabled,
    note: policy.notes ?? "",
    limit: String(policy.prune_limit),
    metadataOnly: policy.metadata_only,
  };
}

export function sameDraft(
  left: RetentionDraft,
  right: RetentionDraft,
): boolean {
  return (
    left.days.trim() === right.days.trim() &&
    left.limit.trim() === right.limit.trim() &&
    left.exportAllowed === right.exportAllowed &&
    left.note.trim() === right.note.trim() &&
    left.enabled === right.enabled &&
    left.metadataOnly === right.metadataOnly
  );
}

export type RetentionProblems = {
  days?: string;
  limit?: string;
  note?: string;
};

const MAXIMUM_DAYS = 3650;
const MAXIMUM_LIMIT = 100_000;

export function retentionProblems(
  draft: RetentionDraft,
  kind: HistoryKind,
): RetentionProblems {
  const problems: RetentionProblems = {};
  const days = wholeNumber(draft.days);
  if (days === null || days < kind.minimumDays || days > MAXIMUM_DAYS) {
    problems.days = `Enter ${kind.minimumDays} to ${MAXIMUM_DAYS.toLocaleString("en")} days.`;
  }
  const limit = wholeNumber(draft.limit);
  if (limit === null || limit < 1 || limit > MAXIMUM_LIMIT) {
    problems.limit = `Enter 1 to ${MAXIMUM_LIMIT.toLocaleString("en")}.`;
  }
  if (new TextEncoder().encode(draft.note.trim()).length > 1000) {
    problems.note = "Use up to 1,000 bytes for the note.";
  }
  return problems;
}

function wholeNumber(value: string): number | null {
  return /^\d{1,9}$/.test(value.trim()) ? Number(value.trim()) : null;
}

export function policyRequest(
  policy: HistoryRetentionPolicyRecord,
  draft: RetentionDraft,
): HistoryRetentionPolicyRequest {
  // A saved setting can change elsewhere while this panel is open.
  // Never send unrelated values from the original form.
  const patch: HistoryRetentionPolicyRequest = {
    domain: policy.domain,
    confirmed: true,
  };
  if (Number(draft.days) !== policy.retention_days)
    patch.retention_days = Number(draft.days);
  if (Number(draft.limit) !== policy.prune_limit)
    patch.prune_limit = Number(draft.limit);
  if (draft.enabled !== policy.enabled) patch.enabled = draft.enabled;
  if (draft.exportAllowed !== policy.export_enabled)
    patch.export_enabled = draft.exportAllowed;
  if (draft.metadataOnly !== policy.metadata_only)
    patch.metadata_only = draft.metadataOnly;
  if (draft.note.trim() !== (policy.notes ?? "")) {
    if (draft.note.trim()) patch.notes = draft.note.trim();
    else patch.clear_notes = true;
  }
  return patch;
}

/* Cleanup: look first, then delete exactly what was looked at --------------- */

export type CleanupReview = {
  preview: HistoryRetentionPruneDomainRecord;
  /** Sent as it is once confirmed. */
  request: HistoryRetentionPruneRequest;
};

export function cleanupPreviewRequest(
  policy: HistoryRetentionPolicyRecord,
): HistoryRetentionPruneRequest {
  return {
    confirmed: false,
    domain: policy.domain,
    dry_run: true,
    metadata_only: policy.metadata_only,
    preview_hash: null,
  };
}

/** Null when the answer does not speak about the kind that was asked for. */
export function cleanupReview(
  asked: HistoryRetentionPruneRequest,
  response: HistoryRetentionPruneResponse,
): CleanupReview | null {
  const preview = response.domains.find(
    (domain) => domain.domain === asked.domain,
  );
  if (
    !preview ||
    response.domains.length !== 1 ||
    !response.dry_run ||
    (preview.matched_rows > 0 &&
      (!/^[a-f0-9]{64}$/i.test(response.preview_hash) ||
        preview.status !== "dry_run" ||
        !preview.enabled)) ||
    (asked.metadata_only != null &&
      preview.metadata_only !== asked.metadata_only)
  )
    return null;
  return {
    preview,
    request: {
      confirmed: true,
      domain: asked.domain,
      dry_run: false,
      metadata_only: asked.metadata_only,
      preview_hash: response.preview_hash,
    },
  };
}

/** What a confirmed cleanup will do, in words. */
export function cleanupWords(
  { preview }: CleanupReview,
  limit: number,
): string[] {
  const files = preview.object_keys.length;
  return [
    `They are older than ${keptFor(preview.retention_days)}.`,
    files === 0
      ? null
      : preview.metadata_only
        ? `${countOf(files, "stored file")} ${files === 1 ? "stays" : "stay"}, but nothing refers to ${files === 1 ? "it" : "them"} any more.`
        : `${countOf(files, "stored file")} ${files === 1 ? "is" : "are"} deleted with them.`,
    preview.matched_rows >= limit
      ? "That is as many as one cleanup deletes. Clean up again afterwards for the rest."
      : null,
    "This cannot be undone.",
  ].filter((sentence) => sentence !== null);
}

export function countOf(count: number, one: string): string {
  const many = one.endsWith("y") ? `${one.slice(0, -1)}ies` : `${one}s`;
  return `${count.toLocaleString("en")} ${count === 1 ? one : many}`;
}
