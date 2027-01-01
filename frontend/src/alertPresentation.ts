import { ALERT_EVENT_SEVERITIES } from "./generated/protocolContracts";
import { isObject } from "./jsonObject";
import type { FleetAlertRecord } from "./types";
import type { Tone } from "./ui/display";

export type AlertLifecycleState =
  | "triggered"
  | "persisting"
  | "unknown"
  | "resolved";
export type AlertRecordKind = "condition" | "event";
export type AlertOperatorState =
  | "open"
  | "acknowledged"
  | "muted"
  | "escalated";

export type FleetAlertPresentation = {
  actionable: boolean;
  active: boolean;
  current: boolean;
  lifecycleState: AlertLifecycleState | null;
  malformed: boolean;
  operatorState: AlertOperatorState | null;
  recordKind: AlertRecordKind | null;
  resolvableIncident: boolean;
};

const ALERT_LIFECYCLE_STATES = new Set<AlertLifecycleState>([
  "triggered",
  "persisting",
  "unknown",
  "resolved",
]);
const ALERT_RECORD_KINDS = new Set<AlertRecordKind>(["condition", "event"]);
const ALERT_OPERATOR_STATES = new Set<AlertOperatorState>([
  "open",
  "acknowledged",
  "muted",
  "escalated",
]);
const CONDITION_AUTOMATIC_RESOLUTION_REASONS = new Set([
  "condition_recovered",
  "recovery_expression_matched",
  "source_scope_exited",
  "policy_scope_exited",
  "policy_scope_changed",
  "policy_disabled",
  "policy_changed",
  "policy_deleted",
]);
const OCCURRENCE_AUTOMATIC_RESOLUTION_REASONS = new Set([
  "policy_time_elapsed",
  "source_scope_exited",
  "policy_scope_exited",
  "policy_scope_changed",
  "policy_disabled",
  "policy_changed",
  "policy_deleted",
]);
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * What an alert asks of a person. Every current alert has exactly one of
 * these, so the counts of a list always add up.
 */
export type AlertStateKey =
  | "acknowledged"
  | "attention"
  | "ended"
  | "muted"
  | "no_data"
  | "unreadable"
  | "urgent";

export type AlertState = { key: AlertStateKey; label: string; tone: Tone };

export function alertState(alert: FleetAlertRecord): AlertState {
  const facts = presentFleetAlert(alert);
  if (facts.malformed) {
    return { key: "unreadable", label: "Cannot be read", tone: "warn" };
  }
  if (!facts.current) {
    return { key: "ended", label: alertEnd(alert)?.label ?? "Ended", tone: "off" };
  }
  if (facts.operatorState === "muted") {
    return { key: "muted", label: "Muted", tone: "off" };
  }
  if (facts.operatorState === "acknowledged") {
    return { key: "acknowledged", label: "Acknowledged", tone: "off" };
  }
  if (!facts.active) return { key: "no_data", label: "No data", tone: "off" };
  return facts.operatorState === "escalated"
    ? { key: "urgent", label: "Urgent", tone: "bad" }
    : {
        key: "attention",
        label: "Open",
        tone: alertSeverityTone(alert.severity),
      };
}

/** Why an alert is over. "edited" ends say nothing about the problem itself. */
export type AlertEnd = {
  kind: "edited" | "expired" | "gone" | "person" | "recovered";
  label: string;
};

const ALERT_ENDS: Record<string, AlertEnd> = {
  condition_recovered: { kind: "recovered", label: "Back to normal" },
  operator_resolved: { kind: "person", label: "Closed by hand" },
  policy_changed: { kind: "edited", label: "Rule changed" },
  policy_deleted: { kind: "edited", label: "Rule deleted" },
  policy_disabled: { kind: "edited", label: "Rule turned off" },
  policy_scope_changed: { kind: "edited", label: "Rule covers other servers now" },
  policy_scope_exited: { kind: "gone", label: "Server left the rule" },
  policy_time_elapsed: { kind: "expired", label: "Closed after its time limit" },
  recovery_expression_matched: { kind: "recovered", label: "Back to normal" },
  source_scope_exited: { kind: "gone", label: "What it watched is gone" },
};

export function alertEnd(alert: FleetAlertRecord): AlertEnd | null {
  const facts = presentFleetAlert(alert);
  if (facts.malformed || facts.lifecycleState !== "resolved") return null;
  return ALERT_ENDS[alert.lifecycle.resolution_reason ?? ""] ?? null;
}

export function alertSeverityLabel(severity: string): string {
  switch (severity) {
    case "critical":
      return "Critical";
    case "warning":
      return "Warning";
    case "info":
      return "Info";
    default:
      return readableAlertToken(severity);
  }
}

/** For a choice, the most serious one first. */
export const SEVERITY_OPTIONS = [...ALERT_EVENT_SEVERITIES]
  .reverse()
  .map((value) => ({
    label: alertSeverityLabel(value),
    value: value as string,
  }));

export function alertSeverityTone(severity: string): Tone {
  switch (severity) {
    case "critical":
      return "bad";
    case "warning":
      return "warn";
    default:
      return "info";
  }
}

export function presentFleetAlert(
  alert: FleetAlertRecord,
): FleetAlertPresentation {
  const recordKind = knownToken(alert.record_kind, ALERT_RECORD_KINDS);
  const lifecycleState = validLifecycleState(alert.lifecycle, recordKind);
  const operatorState = knownToken(alert.operator_state, ALERT_OPERATOR_STATES);
  const malformed =
    recordKind === null || lifecycleState === null || operatorState === null;
  const active =
    !malformed &&
    (lifecycleState === "triggered" || lifecycleState === "persisting");
  const current = !malformed && lifecycleState !== "resolved";
  const operatorActionable =
    operatorState === "open" || operatorState === "escalated";

  return {
    actionable: active && operatorActionable,
    active,
    current,
    lifecycleState,
    malformed,
    operatorState,
    recordKind,
    resolvableIncident:
      !malformed &&
      recordKind === "event" &&
      (lifecycleState === "triggered" || lifecycleState === "persisting"),
  };
}

export function isActionableFleetAlert(alert: FleetAlertRecord): boolean {
  return presentFleetAlert(alert).actionable;
}

export function alertOperatorStateLabel(
  operatorState: AlertOperatorState | string | null | undefined,
): string {
  switch (operatorState) {
    case "open":
      return "Not looked at";
    case "acknowledged":
      return "Acknowledged";
    case "muted":
      return "Muted";
    case "escalated":
      return "Urgent";
    default:
      return "Cannot be read";
  }
}

export function alertRecordKindLabel(
  recordKind: AlertRecordKind | string | null | undefined,
): string {
  switch (recordKind) {
    case "condition":
      return "Ongoing";
    case "event":
      return "One-time";
    default:
      return "Cannot be read";
  }
}

export function alertCategoryLabel(category: unknown): string {
  switch (category) {
    case "agent_status":
      return "Connection";
    case "backup":
      return "Backups";
    case "agent_update":
      return "Agent updates";
    case "capability_degraded":
      return "Missing capability";
    case "job":
      return "Jobs";
    case "network":
      return "Tunnels";
    case "resource":
      return "Resources";
    case "traffic":
      return "Traffic";
    default:
      return typeof category === "string" && category.trim()
        ? readableAlertToken(category)
        : "Other";
  }
}

/** Last resort for a value this console does not know yet. */
function readableAlertToken(value: string): string {
  const words = value
    .split(/[_:\-.]+/)
    .filter(Boolean)
    .join(" ");
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Unknown";
}

function knownToken<T extends string>(
  value: unknown,
  accepted: Set<T>,
): T | null {
  return typeof value === "string" && accepted.has(value as T)
    ? (value as T)
    : null;
}

function validLifecycleState(
  value: unknown,
  recordKind: AlertRecordKind | null,
): AlertLifecycleState | null {
  if (!isObject(value)) {
    return null;
  }
  const state = knownToken(value.state, ALERT_LIFECYCLE_STATES);
  if (
    state === null ||
    !Number.isInteger(value.trigger_generation) ||
    (value.trigger_generation as number) <= 0 ||
    !validTimestamp(value.triggered_at) ||
    !validTimestamp(value.last_confirmed_at) ||
    !nullableTimestamp(value.resolved_at) ||
    !nullableString(value.resolution_reason) ||
    !nullableString(value.resolution_note) ||
    !nullableString(value.resolution_actor_id)
  ) {
    return null;
  }

  const hasNoResolution =
    value.resolved_at === null &&
    value.resolution_reason === null &&
    value.resolution_note === null &&
    value.resolution_actor_id === null;
  if (state === "triggered" || state === "persisting") {
    return validTimestamp(value.last_confirmed_at) &&
      atOrAfter(value.last_confirmed_at, value.triggered_at) &&
      hasNoResolution
      ? state
      : null;
  }
  if (state === "unknown") {
    return recordKind === "condition" &&
      hasNoResolution &&
      atOrAfter(value.last_confirmed_at, value.triggered_at)
      ? state
      : null;
  }
  if (
    !validTimestamp(value.last_confirmed_at) ||
    !validTimestamp(value.resolved_at) ||
    typeof value.resolution_reason !== "string" ||
    !value.resolution_reason.trim()
  ) {
    return null;
  }
  if (
    !atOrAfter(value.last_confirmed_at, value.triggered_at) ||
    !atOrAfter(value.resolved_at, value.triggered_at) ||
    !atOrAfter(value.resolved_at, value.last_confirmed_at)
  ) {
    return null;
  }
  if (value.resolution_reason === "operator_resolved") {
    if (
      recordKind !== "event" ||
      typeof value.resolution_note !== "string" ||
      !value.resolution_note.trim() ||
      typeof value.resolution_actor_id !== "string" ||
      !UUID_PATTERN.test(value.resolution_actor_id)
    ) {
      return null;
    }
  } else {
    const automaticReasonValid =
      (recordKind === "condition" &&
        CONDITION_AUTOMATIC_RESOLUTION_REASONS.has(value.resolution_reason)) ||
      (recordKind === "event" &&
        OCCURRENCE_AUTOMATIC_RESOLUTION_REASONS.has(value.resolution_reason));
    if (
      !automaticReasonValid ||
      value.resolution_note !== null ||
      value.resolution_actor_id !== null
    ) {
      return null;
    }
  }
  return state;
}

function nullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function nullableTimestamp(value: unknown): value is string | null {
  return value === null || validTimestamp(value);
}

function validTimestamp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    Number.isFinite(Date.parse(value))
  );
}

function atOrAfter(value: string, lowerBound: string): boolean {
  return Date.parse(value) >= Date.parse(lowerBound);
}
