import {
  agentSearchFields,
  evaluateSearchExpression,
  parseSearchExpression,
  type SearchExpression,
  type SearchFields,
  type SearchPredicate,
} from "../../searchExpression";
import type {
  AgentView,
  FleetAlertPolicyRecord,
  PolicyRuleRecord,
} from "../../types";

/**
 * Would a webhook or schedule react to an alert of this check? Worked out from
 * its expression and what is known about the alert. What the console cannot
 * know, such as which server it will be, stays "depends".
 */
export type Match = "depends" | "no" | "yes";

export type AlertEdge = "alert.resolved" | "alert.triggered";

export type AlertEventFacts = {
  category: string;
  checkId: string | null;
  checkName: string;
  edge: AlertEdge;
  recordKind: "condition" | "event";
  /** Known only when a certain change ends the alert. */
  resolutionReason?: string;
  ruleId: string | null;
  ruleName: string;
  /** Null: the alert names no server. Undefined: it may be any server. */
  server?: AgentView | null;
  severity: string;
  source: string;
};

/** The alert a check raises, before it is known for which server. */
export function checkEventFacts(
  rule: Pick<FleetAlertPolicyRecord, "id" | "name">,
  check: Pick<
    PolicyRuleRecord,
    | "category"
    | "correlation_mode"
    | "evidence_source"
    | "id"
    | "name"
    | "rule_kind"
    | "severity"
  >,
  edge: AlertEdge,
): AlertEventFacts {
  const nameless =
    check.evidence_source === "job.terminal" ||
    check.correlation_mode === "global";
  return {
    category: check.category,
    checkId: check.id,
    checkName: check.name,
    edge,
    recordKind: check.rule_kind === "occurrence" ? "event" : "condition",
    ruleId: rule.id,
    ruleName: rule.name,
    server: nameless ? null : undefined,
    severity: check.severity,
    source: check.evidence_source,
  };
}

export function eventMatch(expression: string, facts: AlertEventFacts): Match {
  const parsed = parseSearchExpression(expression);
  if (parsed.error || !parsed.expression) return "no";
  // The control plane skips alerts without a server for every expression that
  // mentions servers, even inside a "not".
  if (facts.server === null && mentionsServer(parsed.expression)) return "no";
  return truth(parsed.expression, facts, knownFields(facts));
}

function truth(
  expression: SearchExpression,
  facts: AlertEventFacts,
  known: SearchFields,
): Match {
  switch (expression.type) {
    case "and": {
      const left = truth(expression.left, facts, known);
      const right = truth(expression.right, facts, known);
      if (left === "no" || right === "no") return "no";
      return left === "yes" && right === "yes" ? "yes" : "depends";
    }
    case "or": {
      const left = truth(expression.left, facts, known);
      const right = truth(expression.right, facts, known);
      if (left === "yes" || right === "yes") return "yes";
      return left === "no" && right === "no" ? "no" : "depends";
    }
    case "not": {
      const inner = truth(expression.expression, facts, known);
      return inner === "yes" ? "no" : inner === "no" ? "yes" : "depends";
    }
    case "predicate":
      return predicateTruth(expression, facts, known);
  }
}

function predicateTruth(
  expression: Extract<SearchExpression, { type: "predicate" }>,
  facts: AlertEventFacts,
  known: SearchFields,
): Match {
  const { predicate } = expression;
  if (isServerPredicate(predicate)) {
    if (!facts.server) return "depends";
    return evaluateSearchExpression(expression, agentSearchFields(facts.server))
      ? "yes"
      : "no";
  }
  const decided =
    predicate.type === "event" ||
    ("field" in predicate && known.fields?.[predicate.field.toLowerCase()]);
  if (!decided) return "depends";
  return evaluateSearchExpression(expression, known) ? "yes" : "no";
}

function knownFields(facts: AlertEventFacts): SearchFields {
  const fields: Record<string, string[]> = {
    "alert.category": [facts.category],
    "alert.lifecycle_state": [
      facts.edge === "alert.triggered" ? "triggered" : "resolved",
    ],
    "alert.record_kind": [facts.recordKind],
    "alert.severity": [facts.severity],
    "event.kind": [facts.edge],
    "policy.name": [facts.ruleName],
    "policy_rule.evidence_source": [facts.source],
    "policy_rule.name": [facts.checkName],
  };
  if (facts.ruleId) fields["policy.id"] = [facts.ruleId];
  if (facts.checkId) fields["policy_rule.id"] = [facts.checkId];
  if (facts.resolutionReason) {
    fields["alert.resolution_reason"] = [facts.resolutionReason];
  }
  if (facts.server) fields["alert.client_id"] = [facts.server.id];
  return {
    all: [],
    events: [
      facts.edge,
      `alert.category:${facts.category}`,
      `alert.severity:${facts.severity}`,
    ],
    fields,
  };
}

function mentionsServer(expression: SearchExpression): boolean {
  switch (expression.type) {
    case "and":
    case "or":
      return mentionsServer(expression.left) || mentionsServer(expression.right);
    case "not":
      return mentionsServer(expression.expression);
    case "predicate":
      return isServerPredicate(expression.predicate);
  }
}

const SERVER_FIELD_NAMES = new Set([
  "client_id",
  "display_name",
  "id",
  "last_seen",
  "last_seen_at",
  "name",
  "region",
  "status",
  "tag",
  "tags",
]);

/** Tags, names and other facts of a server, as opposed to facts of the event. */
export function isServerPredicate(predicate: SearchPredicate): boolean {
  switch (predicate.type) {
    case "bare":
    case "untagged":
      return true;
    case "event":
      return false;
    default: {
      const field = predicate.field.toLowerCase();
      return field.startsWith("vps.") || SERVER_FIELD_NAMES.has(field);
    }
  }
}

/** One answer for several checks: "yes" as soon as one of them certainly does. */
export function anyMatch(matches: readonly Match[]): Match {
  if (matches.includes("yes")) return "yes";
  return matches.includes("depends") ? "depends" : "no";
}
