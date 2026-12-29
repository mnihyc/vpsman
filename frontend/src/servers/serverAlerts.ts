import { isActionableFleetAlert } from "../alertPresentation";
import { alertSummary, type AlertSummary } from "../panels/alerts/alertSummary";
import type { FleetAlertRecord } from "../types";

/** A measured value of a server that an alert rule can watch. */
export type ServerMetric = "cpu" | "disk" | "load" | "memory" | "traffic";

export type ServerAlerts = {
  /** The list of alerts was cut off, so there may be more. */
  atLeast: boolean;
  /** An alert already says that a backup failed. */
  backup: boolean;
  critical: number;
  info: number;
  /** False when alerts could not be loaded; then the counts mean nothing. */
  known: boolean;
  /** What a single alert is about: it says more than "1 critical alert". */
  only: { pressing: AlertSummary | null; warning: AlertSummary | null };
  /** Marked urgent by an operator. */
  urgent: number;
  warning: number;
  /** Color of a value while an alert about it is active. */
  tones: Partial<Record<ServerMetric, "bad" | "warn">>;
};

const FIELDS: ReadonlyArray<readonly [RegExp, ServerMetric]> = [
  [/\bcpu\.utilization/, "cpu"],
  [/\bcpu\.load/, "load"],
  [/\bmemory\./, "memory"],
  [/\bdisk\./, "disk"],
  [/\btraffic\./, "traffic"],
];

/** The values an alert is about, read from the condition that raised it. */
function alertMetrics(alert: FleetAlertRecord): ServerMetric[] {
  const condition = ruleCondition(alert.evidence);
  if (condition === null)
    return alert.category === "traffic" ? ["traffic"] : [];
  return FIELDS.filter(([field]) => field.test(condition)).map(
    ([, metric]) => metric,
  );
}

export function alertsByServer(
  alerts: readonly FleetAlertRecord[],
): Map<string, FleetAlertRecord[]> {
  const byServer = new Map<string, FleetAlertRecord[]>();
  for (const alert of alerts) {
    if (!alert.client_id || !isActionableFleetAlert(alert)) continue;
    const known = byServer.get(alert.client_id);
    if (known) known.push(alert);
    else byServer.set(alert.client_id, [alert]);
  }
  return byServer;
}

/**
 * Counts what still needs a person. `offline` leaves out alerts about the
 * connection: the server's state already says it.
 */
export function serverAlerts(
  alerts: readonly FleetAlertRecord[],
  source: { capped: boolean; known: boolean; offline: boolean },
): ServerAlerts {
  const counted = source.offline
    ? alerts.filter((alert) => alert.category !== "agent_status")
    : alerts;
  const result: ServerAlerts = {
    atLeast: source.capped,
    backup: counted.some((alert) => alert.category === "backup"),
    critical: 0,
    info: 0,
    known: source.known,
    only: { pressing: null, warning: null },
    tones: {},
    urgent: 0,
    warning: 0,
  };
  const pressing: FleetAlertRecord[] = [];
  const warnings: FleetAlertRecord[] = [];
  for (const alert of counted) {
    const tone =
      alert.severity === "critical"
        ? "bad"
        : alert.severity === "warning"
          ? "warn"
          : null;
    if (tone === "bad") {
      result.critical += 1;
      pressing.push(alert);
    } else if (alert.operator_state === "escalated") {
      result.urgent += 1;
      pressing.push(alert);
    } else if (tone === "warn") {
      result.warning += 1;
      warnings.push(alert);
    } else result.info += 1;
    if (!tone) continue;
    for (const metric of alertMetrics(alert)) {
      if (result.tones[metric] !== "bad") result.tones[metric] = tone;
    }
  }
  if (pressing.length === 1) result.only.pressing = alertSummary(pressing[0]);
  if (warnings.length === 1) result.only.warning = alertSummary(warnings[0]);
  return result;
}

function ruleCondition(evidence: unknown): string | null {
  const rule = record(record(evidence)?.policy_rule);
  const condition = rule?.trigger_condition_expression;
  return typeof condition === "string" ? condition : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
