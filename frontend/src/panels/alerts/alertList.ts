import {
  alertSeverityLabel,
  alertSeverityTone,
  alertState,
  presentFleetAlert,
  type AlertStateKey,
} from "../../alertPresentation";
import type { FleetAlertRecord } from "../../types";
import type { Tone } from "../../ui/display";
import { alertRule, alertSummary } from "./alertSummary";

/** The filters of the list of current alerts. */
export type AlertView =
  | "acknowledged"
  | "all"
  | "attention"
  | "muted"
  | "no_data";

export const ALERT_VIEWS: ReadonlyArray<{ label: string; value: AlertView }> = [
  { label: "Needs attention", value: "attention" },
  { label: "Acknowledged", value: "acknowledged" },
  { label: "Muted", value: "muted" },
  { label: "No data", value: "no_data" },
  { label: "All", value: "all" },
];

const VIEW_OF_STATE: Record<AlertStateKey, AlertView | null> = {
  acknowledged: "acknowledged",
  attention: "attention",
  ended: null,
  muted: "muted",
  no_data: "no_data",
  // Only listed under "All"; the page says so when there are any.
  unreadable: null,
  urgent: "attention",
};

export function alertsInView(
  alerts: readonly FleetAlertRecord[],
  view: AlertView,
): FleetAlertRecord[] {
  return alerts.filter((alert) => {
    const { key } = alertState(alert);
    return view === "all" ? key !== "ended" : VIEW_OF_STATE[key] === view;
  });
}

export function countAlertViews(
  alerts: readonly FleetAlertRecord[],
): Record<AlertView, number> {
  const counts: Record<AlertView, number> = {
    acknowledged: 0,
    all: 0,
    attention: 0,
    muted: 0,
    no_data: 0,
  };
  for (const alert of alerts) {
    const { key } = alertState(alert);
    if (key === "ended") continue;
    counts.all += 1;
    const view = VIEW_OF_STATE[key];
    if (view) counts[view] += 1;
  }
  return counts;
}

/* Order ------------------------------------------------------------------------ */

const STATE_RANK: Record<AlertStateKey, number> = {
  urgent: 0,
  attention: 1,
  unreadable: 2,
  no_data: 3,
  acknowledged: 4,
  muted: 5,
  ended: 6,
};
const SEVERITY_RANK: Record<string, number> = { critical: 0, info: 2, warning: 1 };

/** What needs a person first: urgent, then severity, then the newest. */
export function byImportance(
  left: FleetAlertRecord,
  right: FleetAlertRecord,
): number {
  return (
    STATE_RANK[alertState(left).key] - STATE_RANK[alertState(right).key] ||
    severityRank(left.severity) - severityRank(right.severity) ||
    startedAt(right) - startedAt(left) ||
    left.id.localeCompare(right.id)
  );
}

export function severityRank(severity: string): number {
  return SEVERITY_RANK[severity] ?? 3;
}

/** "1 critical, 4 warning": how bad it is, without relying on color. */
export function severityCounts(alerts: readonly FleetAlertRecord[]): string {
  const counts = new Map<string, number>();
  for (const { severity } of alerts) {
    counts.set(severity, (counts.get(severity) ?? 0) + 1);
  }
  return [...counts]
    .sort(([left], [right]) => severityRank(left) - severityRank(right))
    .map(
      ([severity, count]) =>
        `${count} ${alertSeverityLabel(severity).toLowerCase()}`,
    )
    .join(", ");
}

function startedAt(alert: FleetAlertRecord): number {
  const time = Date.parse(alert.lifecycle?.triggered_at ?? "");
  return Number.isFinite(time) ? time : 0;
}

/** One row per alert; a later entry replaces an earlier one with the same id. */
export function mergeAlerts(
  ...lists: ReadonlyArray<readonly FleetAlertRecord[]>
): FleetAlertRecord[] {
  const byId = new Map<string, FleetAlertRecord>();
  for (const alert of lists.flat()) byId.set(alert.id, alert);
  return [...byId.values()];
}

/** How long an alert lasted, or null while it is open. */
export function lastedSeconds(alert: FleetAlertRecord): number | null {
  const facts = presentFleetAlert(alert);
  if (facts.malformed || facts.current || !alert.lifecycle.resolved_at) {
    return null;
  }
  return Math.round(
    (Date.parse(alert.lifecycle.resolved_at) -
      Date.parse(alert.lifecycle.triggered_at)) /
      1000,
  );
}

/* One rule or one server ----------------------------------------------------------- */

export type AlertNarrow = { id: string; kind: "rule" | "server" };

/** The address "…/alerts/rule-<id>" shows the alerts of one rule. */
export function narrowFromTab(tab: string | null): AlertNarrow | null {
  const match = /^(rule|server)-(.+)$/.exec(tab ?? "");
  return match ? { id: match[2], kind: match[1] as AlertNarrow["kind"] } : null;
}

export function matchesNarrow(
  alert: FleetAlertRecord,
  narrow: AlertNarrow,
): boolean {
  return narrow.kind === "server"
    ? alert.client_id === narrow.id
    : alertRule(alert)?.ruleId === narrow.id;
}

/* Home --------------------------------------------------------------------------- */

export type AlertLine = {
  alert: FleetAlertRecord;
  clientId: string | null;
  id: string;
  /** One line of reason; may be empty. */
  note: string;
  startedAt: string;
  title: string;
  tone: Tone;
  urgent: boolean;
};

/** The alerts that need a person, most important first, one line each. */
export function alertsNeedingAttention(
  alerts: readonly FleetAlertRecord[],
): AlertLine[] {
  return alertsInView(alerts, "attention")
    .sort(byImportance)
    .map((alert) => ({
      alert,
      clientId: alert.client_id,
      id: alert.id,
      ...alertSummary(alert),
      startedAt: alert.lifecycle.triggered_at,
      tone: alertSeverityTone(alert.severity),
      urgent: alertState(alert).key === "urgent",
    }));
}
