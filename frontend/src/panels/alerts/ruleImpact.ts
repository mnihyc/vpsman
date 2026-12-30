import { presentFleetAlert } from "../../alertPresentation";
import type {
  AgentView,
  FleetAlertPolicyRecord,
  FleetAlertRecord,
  PolicyDryRunRequest,
  PolicyDryRunResponse,
  PolicyRuleRecord,
  PolicyRuleRequest,
  ScheduleRecord,
  WebhookRuleRecord,
} from "../../types";
import { alertRule } from "./alertSummary";
import {
  anyMatch,
  checkEventFacts,
  eventMatch,
  type AlertEdge,
  type AlertEventFacts,
  type Match,
} from "./eventMatch";

/**
 * Changing, turning off or deleting a rule closes its open alerts, and closing
 * an alert is a real event: webhooks send it and schedules may start a job.
 * This works out what will happen, so the person hears it before saving.
 */
export type RuleImpact = {
  /** Open alerts that will be closed. */
  ends: FleetAlertRecord[];
  /** Schedules that start a job when an alert ends. */
  schedules: ScheduleRecord[];
  webhooks: WebhookRuleRecord[];
};

/** The checks whose open alerts end when this request is saved. */
export function checksThatEnd(
  rule: FleetAlertPolicyRecord,
  request: PolicyDryRunRequest,
): Set<string> {
  if (
    rule.enabled !== (request.enabled ?? true) ||
    rule.selector_expression !== request.selector_expression
  ) {
    return new Set(rule.rules.map((check) => check.id));
  }
  const next = new Map(request.rules.map((check) => [check.id, check]));
  return new Set(
    rule.rules
      .filter((check) => {
        const changed = next.get(check.id);
        return !changed || !changed.enabled || !sameCheck(check, changed);
      })
      .map((check) => check.id),
  );
}

/** Name, notes and order of a rule change nothing; any field of a check does. */
function sameCheck(before: PolicyRuleRecord, after: PolicyRuleRequest): boolean {
  return (
    before.name === after.name &&
    before.enabled === after.enabled &&
    before.rule_kind === after.rule_kind &&
    before.evidence_source === after.evidence_source &&
    before.correlation_mode === after.correlation_mode &&
    (before.traffic_selector ?? null) === (after.traffic_selector ?? null) &&
    before.trigger_condition_expression === after.trigger_condition_expression &&
    sameMeta(before.trigger_meta_condition, after.trigger_meta_condition) &&
    (before.resolve_condition_expression ?? null) ===
      (after.resolve_condition_expression ?? null) &&
    sameMeta(before.resolve_meta_condition, after.resolve_meta_condition) &&
    before.severity === after.severity &&
    before.category === after.category &&
    before.title_template === after.title_template &&
    before.detail_template === after.detail_template
  );
}

type Meta = PolicyRuleRequest["trigger_meta_condition"];

function sameMeta(left: Meta, right: Meta): boolean {
  return metaKey(left) === metaKey(right);
}

function metaKey(meta: Meta): string {
  if (!meta || meta.kind === "immediate") return "";
  return meta.kind === "count"
    ? `count:${meta.confirmations}:${meta.within_seconds}`
    : `${meta.kind}:${meta.seconds}`;
}

/**
 * Alerts to expect right after saving, because a condition is already true.
 * Only checks that are new, changed or start over count: the others go on as
 * they are.
 */
export type ComingAlerts = {
  count: number;
  /** False when a condition first has to stay true for a while. */
  immediate: boolean;
};

export function comingAlerts(
  rule: FleetAlertPolicyRecord | null,
  request: PolicyDryRunRequest,
  response: PolicyDryRunResponse,
): ComingAlerts {
  const coming: ComingAlerts = { count: 0, immediate: true };
  if (request.enabled === false) return coming;
  const startsOver = rule ? checksThatEnd(rule, request) : new Set<string>();
  request.rules.forEach((check, index) => {
    const already = response.rule_previews[index]?.true_count ?? 0;
    const fresh = !rule || !check.id || startsOver.has(check.id);
    if (check.enabled === false || !fresh || already === 0) return;
    coming.count += already;
    if (metaKey(check.trigger_meta_condition)) coming.immediate = false;
  });
  return coming;
}

/** Open alerts raised by any of these checks. */
export function openAlertsOf(
  checkIds: ReadonlySet<string>,
  alerts: readonly FleetAlertRecord[],
): FleetAlertRecord[] {
  return alerts.filter((alert) => {
    const checkId = alertRule(alert)?.checkId;
    return (
      Boolean(checkId) &&
      checkIds.has(checkId as string) &&
      presentFleetAlert(alert).current
    );
  });
}

/** The reviewed rule revision and checks are fixed. Open incidents can change. */
export type RuleChange = {
  rule: FleetAlertPolicyRecord;
  checkIds: ReadonlySet<string>;
  reason:
    | "policy_changed"
    | "policy_deleted"
    | "policy_disabled"
    | "policy_scope_changed";
};

export function ruleImpact({
  alerts,
  checkIds,
  reason,
  rule,
  schedules,
  servers,
  webhooks,
}: RuleChange & {
  alerts: readonly FleetAlertRecord[];
  schedules: readonly ScheduleRecord[];
  servers: ReadonlyMap<string, AgentView>;
  webhooks: readonly WebhookRuleRecord[];
}): RuleImpact {
  const ends = openAlertsOf(checkIds, alerts);
  const events = ends.flatMap((alert) => {
    const check = rule.rules.find(
      (candidate) => candidate.id === alertRule(alert)?.checkId,
    );
    return check
      ? [
          {
            ...checkEventFacts(rule, check, "alert.resolved"),
            resolutionReason: reason,
            server: alert.client_id ? servers.get(alert.client_id) : null,
          },
        ]
      : [];
  });
  return { ends, ...listeners(events, webhooks, schedules) };
}

function listeners(
  events: AlertEventFacts[],
  webhooks: readonly WebhookRuleRecord[],
  schedules: readonly ScheduleRecord[],
): Pick<RuleImpact, "schedules" | "webhooks"> {
  const hears = (expression: string | null) =>
    expression !== null &&
    events.some((event) => eventMatch(expression, event) !== "no");
  return {
    schedules: schedules.filter(
      (schedule) =>
        schedule.enabled &&
        !schedule.deleted_at &&
        schedule.trigger_kind === "event" &&
        hears(schedule.event_expression),
    ),
    webhooks: webhooks.filter(
      (webhook) => webhook.enabled && hears(webhook.expression),
    ),
  };
}

/** Webhooks and schedules that hear about closing exactly these alerts. */
export function closingImpact(
  alerts: readonly FleetAlertRecord[],
  rules: readonly FleetAlertPolicyRecord[],
  webhooks: readonly WebhookRuleRecord[],
  schedules: readonly ScheduleRecord[],
  servers: ReadonlyMap<string, AgentView>,
): Pick<RuleImpact, "schedules" | "webhooks"> {
  const events = alerts.map((alert): AlertEventFacts => {
    const facts = alertRule(alert);
    const check = rules
      .find((rule) => rule.id === facts?.ruleId)
      ?.rules.find((candidate) => candidate.id === facts?.checkId);
    return {
      category: alert.category,
      checkId: facts?.checkId || null,
      checkName: facts?.checkName ?? "",
      edge: "alert.resolved",
      recordKind: "event",
      resolutionReason: "operator_resolved",
      ruleId: facts?.ruleId || null,
      ruleName: facts?.ruleName ?? "",
      server: alert.client_id ? servers.get(alert.client_id) : null,
      severity: alert.severity,
      source: check?.evidence_source ?? "",
    };
  });
  return listeners(events, webhooks, schedules);
}

/* Who is told in general ------------------------------------------------------------ */

export type Listener = {
  clears: Match;
  starts: Match;
  webhook: WebhookRuleRecord;
};

/** What has to be known about a check to say who hears about its alerts. */
export type HeardCheck = Parameters<typeof checkEventFacts>[1];

/** Webhooks that react to alerts of these checks, now or once they are on. */
export function listenersOf(
  rule: Pick<FleetAlertPolicyRecord, "id" | "name">,
  checks: readonly HeardCheck[],
  webhooks: readonly WebhookRuleRecord[],
): Listener[] {
  const match = (webhook: WebhookRuleRecord, edge: AlertEdge) =>
    anyMatch(
      checks.map((check) =>
        eventMatch(webhook.expression, checkEventFacts(rule, check, edge)),
      ),
    );
  return webhooks
    .map((webhook) => ({
      clears: match(webhook, "alert.resolved"),
      starts: match(webhook, "alert.triggered"),
      webhook,
    }))
    .filter(({ clears, starts }) => clears !== "no" || starts !== "no");
}

/** The words for one listener: what it sends, and whether that is certain. */
export function listenerWords({ clears, starts, webhook }: Listener): string {
  const what =
    starts !== "no" && clears !== "no"
      ? "when it starts and clears"
      : starts !== "no"
        ? "when it starts"
        : "when it clears";
  const certain = (starts === "no" || starts === "yes") && (clears === "no" || clears === "yes");
  return [
    what,
    !certain && "for some servers",
    !webhook.enabled && "but it is off",
  ]
    .filter(Boolean)
    .join(", ");
}

/** Schedules that run when an alert of these checks starts or clears. */
export function schedulesOf(
  rule: Pick<FleetAlertPolicyRecord, "id" | "name">,
  checks: readonly PolicyRuleRecord[],
  schedules: readonly ScheduleRecord[],
): ScheduleRecord[] {
  return schedules.filter(
    (schedule) =>
      schedule.trigger_kind === "event" &&
      !schedule.deleted_at &&
      schedule.event_expression !== null &&
      checks.some((check) =>
        (["alert.triggered", "alert.resolved"] as const).some(
          (edge) =>
            eventMatch(
              schedule.event_expression as string,
              checkEventFacts(rule, check, edge),
            ) !== "no",
        ),
      ),
  );
}
