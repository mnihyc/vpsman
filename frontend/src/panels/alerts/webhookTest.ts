import { presentFleetAlert } from "../../alertPresentation";
import type {
  AgentView,
  FleetAlertRecord,
  WebhookRuleDeliveryRecord,
  WebhookRuleDryRunRecord,
  WebhookRuleRecord,
} from "../../types";
import { alertDataSource, alertRule, alertSummary } from "./alertSummary";
import { eventMatch, type AlertEdge, type Match } from "./eventMatch";
import { eventIdOfAlert } from "./messages";
import type { WebhookFilter } from "./webhookFilter";

/**
 * What a webhook can be tested with. A real event carries everything the
 * webhook looks at. A blank event only has its kind, so a condition on
 * severity, category, rule or server can never match it.
 */
export type TestEvent = {
  alert: FleetAlertRecord | null;
  /** Null: the control plane makes up a blank event. */
  id: string | null;
  kind: string;
  /** Whether this webhook would react to it, as far as the console can tell. */
  match: Match;
};

const EVENTS_OFFERED = 20;

/** Recent alerts of this webhook, newest first, without those it already sent. */
export function alertTestEvents({
  alerts,
  deliveries,
  expression,
  kept,
  servers,
  webhookId,
}: {
  alerts: readonly FleetAlertRecord[];
  deliveries: readonly WebhookRuleDeliveryRecord[];
  expression: string;
  /** Chosen already: they stay, even when the webhook has just sent them. */
  kept: ReadonlySet<string>;
  servers: ReadonlyMap<string, AgentView>;
  webhookId: string | null;
}): TestEvent[] {
  const sent = new Set(
    deliveries
      .filter((delivery) => delivery.rule_id === webhookId)
      .map((delivery) => delivery.event_id),
  );
  return alerts
    .flatMap((alert) => {
      const facts = presentFleetAlert(alert);
      if (facts.malformed) return [];
      const edges: AlertEdge[] = facts.current
        ? ["alert.triggered"]
        : ["alert.resolved", "alert.triggered"];
      return edges.flatMap((edge) => {
        const id = eventIdOfAlert(
          alert.id,
          edge === "alert.triggered" ? "triggered" : "resolved",
        );
        if (!id || (sent.has(id) && !kept.has(id))) return [];
        const match = eventMatch(expression, alertFacts(alert, edge, servers));
        return match === "no"
          ? []
          : [{ alert, at: eventTime(alert, edge), id, kind: edge, match }];
      });
    })
    .sort((left, right) => right.at - left.at || left.id.localeCompare(right.id))
    .filter(({ id }, index) => index < EVENTS_OFFERED || kept.has(id))
    .map(({ at: _at, ...event }) => event);
}

function alertFacts(
  alert: FleetAlertRecord,
  edge: AlertEdge,
  servers: ReadonlyMap<string, AgentView>,
): Parameters<typeof eventMatch>[1] {
  const rule = alertRule(alert);
  return {
    category: alert.category,
    checkId: rule?.checkId || null,
    checkName: rule?.checkName ?? "",
    edge,
    recordKind: alert.record_kind === "event" ? "event" : "condition",
    resolutionReason: alert.lifecycle.resolution_reason ?? undefined,
    ruleId: rule?.ruleId || null,
    ruleName: rule?.ruleName ?? "",
    // A server that was deleted meanwhile leaves the question open.
    server: alert.client_id ? servers.get(alert.client_id) : null,
    severity: alert.severity,
    source: alertDataSource(alert) ?? "",
  };
}

function eventTime(alert: FleetAlertRecord, edge: AlertEdge): number {
  return Date.parse(
    edge === "alert.triggered"
      ? alert.lifecycle.triggered_at
      : (alert.lifecycle.resolved_at ?? alert.lifecycle.triggered_at),
  );
}

/** "CPU use 94% on edge-1, started" */
export function testEventLabel(
  event: TestEvent,
  serverName: (id: string) => string,
): string {
  if (!event.alert) return "Blank event";
  const { title } = alertSummary(event.alert);
  const where = event.alert.client_id
    ? ` on ${serverName(event.alert.client_id)}`
    : "";
  return `${title}${where}, ${event.kind === "alert.triggered" ? "started" : "cleared"}`;
}

/** The kind of event a blank test uses for these choices. */
export function blankEventKind(filter: WebhookFilter): string {
  switch (filter.topic) {
    case "alerts":
      return filter.starts || !filter.clears ? "alert.triggered" : "alert.resolved";
    case "jobs":
      return "job.status";
    case "servers":
      return `vps.status.become_${filter.becomes[0] ?? "offline"}`;
    case "schedules":
      return `schedule.${filter.events[0] ?? "failed"}`;
    case "timer":
      return `interval.${filter.every}`;
    case "custom":
      return "alert.triggered";
  }
}

export type TestOutcome = {
  matched: boolean;
  /** Set when nothing would be sent, or when the result needs care. */
  reason: string | null;
};

/** What a preview says. It never sends anything. */
export function previewOutcome(
  preview: WebhookRuleDryRunRecord,
  event: Pick<TestEvent, "id" | "kind">,
): TestOutcome {
  if (preview.validation_errors.length > 0) {
    return { matched: false, reason: preview.validation_errors.join(" ") };
  }
  if (!preview.delivery) {
    return {
      matched: false,
      reason: event.id
        ? "This webhook does not react to that event, or the event is no longer stored."
        : "A blank event has no severity, category, rule or server, so this webhook does not react to it. Choose a real alert.",
    };
  }
  const context = preview.payload_context;
  const real =
    context !== null &&
    typeof context === "object" &&
    !Array.isArray(context) &&
    "alert" in context;
  return {
    matched: true,
    reason:
      event.id && event.kind.startsWith("alert.") && !real
        ? "That event is no longer stored, so this shows a blank one."
        : null,
  };
}

/** Why a confirmed test put nothing on its way. */
export function nothingSentReason(webhook: Pick<WebhookRuleRecord, "enabled">): string {
  return webhook.enabled
    ? "Nothing was sent: this webhook already sent a message for this event. Choose another one."
    : "Nothing was sent, because this webhook is off. Turn it on and test again.";
}
