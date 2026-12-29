import { auditSentence, type AuditNames } from "./auditSentence";
import { auditList, auditText, auditTexts, readableCode } from "./auditMetadata";
import { signInFailureLabel } from "./panels/access/sessions";
import type { AuditLogRecord } from "./types";
import type { Tone } from "./ui/display";

export { auditClientIds } from "./auditMetadata";
export type { AuditNames } from "./auditSentence";

/** Something an entry points to that has a page or a record of its own. */
export type AuditReference = {
  id: string;
  kind:
    | "gateway_session"
    | "job"
    | "operator_session"
    | "schedule"
    | "terminal";
};

export type AuditOutcome = { label: string; tone: Tone };

/** One entry of the activity log in words: who did what, and how it went. */
export type AuditPresentation = {
  /** Who it was. Never guessed: an unknown origin says so. */
  actor: string;
  actorDetail: string | null;
  /** The account, if somebody with an account did it. */
  actorId: string | null;
  /** Null when it went as expected, which needs no mention. */
  outcome: AuditOutcome | null;
  references: AuditReference[];
  sourceIp: string | null;
  userAgent: string | null;
  what: string;
};

export function presentAudit(
  audit: AuditLogRecord,
  names?: AuditNames,
): AuditPresentation {
  return {
    ...auditActor(audit, names),
    outcome: auditOutcome(audit),
    references: auditReferences(audit),
    sourceIp: auditTexts(audit, ["remote_ip", "source_ip"]),
    userAgent: auditText(audit, "user_agent"),
    what: auditSentence(audit, names),
  };
}

export const SCHEDULE_ACTOR = "Schedule";
export const SYSTEM_ACTOR = "System";

/** The name of an account, or enough of its id to look it up. */
export function personName(
  operatorId: string,
  names: AuditNames | undefined,
): string {
  return names?.person(operatorId) ?? `Operator ${operatorId.slice(0, 8)}`;
}

function auditActor(
  audit: AuditLogRecord,
  names: AuditNames | undefined,
): Pick<AuditPresentation, "actor" | "actorDetail" | "actorId"> {
  const role = auditText(audit, "operator_role");
  const recorded = auditText(audit, "operator_username");
  const person =
    recorded ?? (audit.actor_id ? personName(audit.actor_id, names) : null);
  // A schedule acts with the permissions of its owner, who did nothing then.
  if (
    auditText(audit, "source_schedule_id") ||
    (audit.action.startsWith("schedule.") &&
      auditText(audit, "origin_kind") === "worker")
  ) {
    return {
      actor: SCHEDULE_ACTOR,
      actorDetail: person ? `Owner ${person}` : null,
      actorId: null,
    };
  }
  if (audit.actor_id && person) {
    return {
      actor: person,
      actorDetail: role ? readableCode(role) : null,
      actorId: audit.actor_id,
    };
  }
  const visitor = auditText(audit, "visitor_id");
  if (auditText(audit, "origin_kind") === "public_share" && visitor) {
    return {
      actor: "Visitor of a shared page",
      actorDetail: `Visitor ${visitor.slice(0, 8)}`,
      actorId: null,
    };
  }
  if (audit.action.startsWith("operator_auth.")) {
    const typed = auditText(audit, "attempted_username");
    return {
      actor: "Not signed in",
      actorDetail: typed ? `Typed the username ${typed}` : null,
      actorId: null,
    };
  }
  const component = auditText(audit, "component");
  return {
    actor: SYSTEM_ACTOR,
    actorDetail: component ? readableCode(component) : null,
    actorId: null,
  };
}

/** How the log's own words for a result are shown. Expected ones are silent. */
const EXPECTED = new Set([
  "accepted",
  "applied",
  "approved",
  "attached",
  "closed",
  "completed",
  "deleted",
  "delivered",
  "disabled",
  "dispatching",
  "enabled",
  "exited",
  "generated",
  "linked_metadata_only",
  "ok",
  "online",
  "opened",
  "opening",
  "pending",
  "published_external",
  "queued",
  "recorded",
  "requested",
  "requested_metadata_only",
  "resized",
  "revoked",
  "running",
  "streaming",
  "succeeded",
  "success",
  "transitioned",
]);

const PROBLEMS: Record<string, AuditOutcome> = {
  aborted: { label: "Aborted", tone: "warn" },
  agent_lost: { label: "Agent restarted", tone: "bad" },
  agent_timeout: { label: "Timed out", tone: "bad" },
  canceled: { label: "Stopped", tone: "warn" },
  canceled_disabled: { label: "Stopped, was turned off", tone: "warn" },
  cancelled: { label: "Stopped", tone: "warn" },
  control_timeout: { label: "No answer", tone: "bad" },
  degraded: { label: "Partly working", tone: "warn" },
  denied: { label: "Refused", tone: "bad" },
  disconnected: { label: "Connection lost", tone: "warn" },
  disconnected_timeout: { label: "Connection lost", tone: "warn" },
  error: { label: "Failed", tone: "bad" },
  execution_canceled: { label: "Stopped", tone: "warn" },
  execution_failed: { label: "Failed", tone: "bad" },
  expired: { label: "Expired", tone: "warn" },
  failed: { label: "Failed", tone: "bad" },
  failure: { label: "Failed", tone: "bad" },
  idle_timeout: { label: "Closed after inactivity", tone: "warn" },
  ignored: { label: "Ignored", tone: "warn" },
  lifecycle_disconnected: { label: "Connection lost", tone: "warn" },
  locked: { label: "Blocked", tone: "bad" },
  missing: { label: "Missing", tone: "warn" },
  offline: { label: "Offline", tone: "bad" },
  partial: { label: "Partly done", tone: "warn" },
  partial_success: { label: "Partly succeeded", tone: "warn" },
  permanently_failed: { label: "Failed", tone: "bad" },
  rejected: { label: "Refused", tone: "bad" },
  skipped: { label: "Skipped", tone: "warn" },
  stale: { label: "Out of date", tone: "warn" },
  throttled: { label: "Blocked", tone: "bad" },
  unavailable: { label: "Not available", tone: "warn" },
  warning: { label: "Warning", tone: "warn" },
};

function auditOutcome(audit: AuditLogRecord): AuditOutcome | null {
  const raw =
    auditText(audit, "result") ??
    (audit.action === "job.target_result" ? auditText(audit, "status") : null);
  if (!raw) return null;
  const value = raw.toLowerCase();
  if (audit.action === "operator_auth.login_failure") {
    return {
      label: signInFailureLabel(auditText(audit, "reason")),
      tone: "warn",
    };
  }
  // Written by two programs: one says "offline", the other "transitioned".
  if (audit.action === "agent.status_offline") return PROBLEMS.offline;
  if (EXPECTED.has(value)) return null;
  return PROBLEMS[value] ?? { label: readableCode(raw), tone: "off" };
}

const JOB_KEYS = [
  "job_id",
  "activation_job_id",
  "last_job_id",
  "left_job_id",
  "right_job_id",
  "rollback_job_id",
  "source_job_id",
];

function auditReferences(audit: AuditLogRecord): AuditReference[] {
  const references: AuditReference[] = [];
  const add = (kind: AuditReference["kind"], id: string | null) => {
    if (
      id &&
      !references.some(
        (reference) => reference.kind === kind && reference.id === id,
      )
    ) {
      references.push({ id, kind });
    }
  };
  for (const key of JOB_KEYS) add("job", auditText(audit, key));
  for (const key of ["agent_lost_job_ids", "skipped_unstarted_job_ids"]) {
    for (const id of auditList(audit, key)) add("job", id);
  }
  add("terminal", auditText(audit, "terminal_session_id"));
  add("operator_session", auditText(audit, "revoked_operator_session_id"));
  add("operator_session", auditText(audit, "operator_session_id"));
  add("gateway_session", auditText(audit, "gateway_session_id"));
  add("schedule", auditText(audit, "schedule_id"));
  add("schedule", auditText(audit, "source_schedule_id"));
  return references;
}
