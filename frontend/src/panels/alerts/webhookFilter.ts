import {
  ALERT_EVENT_CATEGORIES,
  ALERT_EVENT_SEVERITIES,
  JOB_TERMINAL_STATUSES,
} from "../../generated/protocolContracts";
import {
  parseSearchExpression,
  quoteSelectorValue,
  tokenizeSearchExpression,
  type SearchExpression,
  type SearchToken,
} from "../../searchExpression";
import { isServerPredicate } from "./eventMatch";

/**
 * When a webhook sends, as choices and as the expression that is stored. As in
 * alert rules, the text is the truth: choices are offered only when they mean
 * the same, and an expression whose meaning did not change is kept as written.
 */

/** Empty lists mean "any"; an empty `servers` means "whatever the server". */
export type AlertFilter = {
  categories: string[];
  clears: boolean;
  /** One rule, or one check of a rule. */
  rule: { id: string; kind: "check" | "rule" } | null;
  servers: string;
  severities: string[];
  starts: boolean;
  topic: "alerts";
};
export type JobFilter = {
  results: string[];
  schedule: string | null;
  servers: string;
  topic: "jobs";
};
export type ServerFilter = {
  becomes: ServerChange[];
  servers: string;
  topic: "servers";
};
export type ScheduleFilter = {
  events: ScheduleEvent[];
  schedule: string | null;
  servers: string;
  topic: "schedules";
};
export type TimerFilter = {
  every: TimerInterval;
  servers: string;
  topic: "timer";
};
export type CustomFilter = { text: string; topic: "custom" };

export type WebhookFilter =
  | AlertFilter
  | CustomFilter
  | JobFilter
  | ScheduleFilter
  | ServerFilter
  | TimerFilter;
export type WebhookTopic = WebhookFilter["topic"];

export type ServerChange = "offline" | "online";
export type ScheduleEvent = "due" | "failed" | "job_finished";
export type TimerInterval = "1h" | "1min" | "30sec" | "5min";

export const SERVER_CHANGES: readonly ServerChange[] = ["offline", "online"];
export const SCHEDULE_EVENTS: readonly ScheduleEvent[] = [
  "due",
  "job_finished",
  "failed",
];
export const TIMER_INTERVALS: readonly TimerInterval[] = [
  "30sec",
  "1min",
  "5min",
  "1h",
];

export function defaultWebhookFilter(topic: WebhookTopic): WebhookFilter {
  switch (topic) {
    case "alerts":
      return {
        categories: [],
        clears: true,
        rule: null,
        servers: "",
        severities: [],
        starts: true,
        topic,
      };
    case "jobs":
      return {
        results: ["failed", "agent_timeout", "control_timeout"],
        schedule: null,
        servers: "",
        topic,
      };
    case "servers":
      return { becomes: ["offline", "online"], servers: "", topic };
    case "schedules":
      return { events: ["failed"], schedule: null, servers: "", topic };
    case "timer":
      return { every: "1h", servers: "", topic };
    case "custom":
      return { text: "", topic };
  }
}

/* Choices to text -------------------------------------------------------------- */

export function writeWebhookFilter(filter: WebhookFilter): string {
  switch (filter.topic) {
    case "custom":
      return filter.text.trim();
    case "alerts":
      return clauses([
        oneOf([
          ...(filter.starts ? ["alert.triggered"] : []),
          ...(filter.clears ? ["alert.resolved"] : []),
        ]),
        oneOf(
          inOrder(filter.severities, ALERT_EVENT_SEVERITIES).map(
            (severity) => `alert.severity:${severity}`,
          ),
        ),
        oneOf(
          inOrder(filter.categories, ALERT_EVENT_CATEGORIES).map(
            (category) => `alert.category:${category}`,
          ),
        ),
        filter.rule
          ? `${filter.rule.kind === "rule" ? "policy.id" : "policy_rule.id"} = "${filter.rule.id}"`
          : "",
        bracketed(filter.servers),
      ]);
    case "jobs":
      return clauses([
        'event.kind = "job.status"',
        oneOf(
          inOrder(filter.results, JOB_TERMINAL_STATUSES).map(
            (result) => `job.status:${result}`,
          ),
        ),
        filter.schedule ? `job.source_schedule_id = "${filter.schedule}"` : "",
        bracketed(filter.servers),
      ]);
    case "servers":
      return clauses([
        oneOf(
          inOrder(filter.becomes, SERVER_CHANGES).map(
            (state) => `vps.status.become_${state}`,
          ),
        ),
        bracketed(filter.servers),
      ]);
    case "schedules":
      return clauses([
        oneOf(
          inOrder(filter.events, SCHEDULE_EVENTS).map(
            (event) => `schedule.${event}`,
          ),
        ),
        filter.schedule
          ? `schedule.id:${quoteSelectorValue(filter.schedule)}`
          : "",
        bracketed(filter.servers),
      ]);
    case "timer":
      return clauses([`interval.${filter.every}`, bracketed(filter.servers)]);
  }
}

function clauses(parts: string[]): string {
  return parts.filter(Boolean).join(" && ");
}

function oneOf(options: string[]): string {
  return options.length > 1 ? `(${options.join(" || ")})` : (options[0] ?? "");
}

function bracketed(expression: string): string {
  const text = expression.trim();
  return topLevel(text)?.some(({ kind }) => kind === "or") ? `(${text})` : text;
}

/** Always written in the same order, so equal choices give equal text. */
function inOrder(chosen: readonly string[], order: readonly string[]): string[] {
  return order.filter((value) => chosen.includes(value));
}

/** The text to store: the original one unless its meaning changed. */
export function webhookFilterText(
  filter: WebhookFilter,
  stored: string | null,
): string {
  const text = writeWebhookFilter(filter);
  if (
    stored !== null &&
    filter.topic !== "custom" &&
    writeWebhookFilter(readWebhookFilter(stored)) === text
  ) {
    return stored;
  }
  return text;
}

/* Text to choices ----------------------------------------------------------------- */

export function readWebhookFilter(text: string): WebhookFilter {
  return readChoices(text) ?? { text, topic: "custom" };
}

function readChoices(text: string): WebhookFilter | null {
  const parts = conjunctTexts(text);
  if (!parts) return null;
  const found: Partial<Record<ClauseKind, string[]>> = {};
  const servers: string[] = [];
  for (const part of parts) {
    const { error, expression } = parseSearchExpression(part);
    if (error || !expression) return null;
    if (onlyServers(expression)) {
      servers.push(part);
      continue;
    }
    const clause = readClause(expression);
    if (!clause || found[clause.kind]) return null;
    const known = KNOWN_VALUES[clause.kind];
    if (known && !clause.values.every((value) => known.includes(value))) {
      return null;
    }
    found[clause.kind] = clause.values;
  }
  return filterFromClauses(found, serverText(servers));
}

type ClauseKind =
  | "alert.category"
  | "alert.edge"
  | "alert.severity"
  | "event.kind"
  | "interval"
  | "job.source_schedule_id"
  | "job.status"
  | "policy.id"
  | "policy_rule.id"
  | "schedule.event"
  | "schedule.id"
  | "vps.become";

const EVENT_CLAUSES: ReadonlyArray<readonly [ClauseKind, string]> = [
  ["alert.category", "alert.category:"],
  ["alert.severity", "alert.severity:"],
  ["interval", "interval."],
  ["job.status", "job.status:"],
  ["schedule.id", "schedule.id:"],
  ["vps.become", "vps.status.become_"],
];
/** Values this console can show as a choice; any other stays an expression. */
const KNOWN_VALUES: Partial<Record<ClauseKind, readonly string[]>> = {
  "alert.category": ALERT_EVENT_CATEGORIES,
  "alert.severity": ALERT_EVENT_SEVERITIES,
  "event.kind": ["job.status"],
  interval: TIMER_INTERVALS,
  "job.status": JOB_TERMINAL_STATUSES,
  "vps.become": SERVER_CHANGES,
};
const FIELD_CLAUSES = new Set<string>([
  "alert.category",
  "alert.severity",
  "event.kind",
  "job.source_schedule_id",
  "policy.id",
  "policy_rule.id",
]);

/** One clause asks one question; "a || b" is fine while both ask the same. */
function readClause(
  expression: SearchExpression,
): { kind: ClauseKind; values: string[] } | null {
  if (expression.type === "or") {
    const left = readClause(expression.left);
    const right = readClause(expression.right);
    return left && right && left.kind === right.kind
      ? { kind: left.kind, values: [...left.values, ...right.values] }
      : null;
  }
  if (expression.type !== "predicate") return null;
  const { predicate } = expression;
  if (predicate.type === "event") {
    const { value } = predicate;
    if (value === "alert.triggered" || value === "alert.resolved") {
      return { kind: "alert.edge", values: [value] };
    }
    if (/^schedule\.(?:due|job_finished|failed)$/.test(value)) {
      return { kind: "schedule.event", values: [value.slice("schedule.".length)] };
    }
    const known = EVENT_CLAUSES.find(([, prefix]) => value.startsWith(prefix));
    return known
      ? { kind: known[0], values: [value.slice(known[1].length)] }
      : null;
  }
  if (predicate.type === "comparison") {
    const field = predicate.field.toLowerCase();
    return predicate.operator === "=" &&
      FIELD_CLAUSES.has(field) &&
      !hasWildcard(predicate.value)
      ? { kind: field as ClauseKind, values: [predicate.value] }
      : null;
  }
  if (predicate.type === "membership") {
    const field = predicate.field.toLowerCase();
    return !predicate.negated &&
      FIELD_CLAUSES.has(field) &&
      predicate.values.every(
        (value) => value.type === "literal" && !hasWildcard(value.value),
      )
      ? {
          kind: field as ClauseKind,
          values: predicate.values.map((value) => value.value),
        }
      : null;
  }
  return null;
}

function filterFromClauses(
  found: Partial<Record<ClauseKind, string[]>>,
  servers: string,
): WebhookFilter | null {
  const kinds = new Set(Object.keys(found) as ClauseKind[]);
  const only = (...allowed: ClauseKind[]) =>
    [...kinds].every((kind) => allowed.includes(kind));
  const single = (kind: ClauseKind) => {
    const values = found[kind];
    return values && values.length === 1 ? values[0] : null;
  };
  // More than one rule or schedule needs the expression.
  for (const kind of [
    "event.kind",
    "interval",
    "job.source_schedule_id",
    "policy.id",
    "policy_rule.id",
    "schedule.id",
  ] as const) {
    if (kinds.has(kind) && !single(kind)) return null;
  }
  if (
    (kinds.has("alert.edge") ||
      kinds.has("alert.category") ||
      kinds.has("alert.severity")) &&
    only(
      "alert.category",
      "alert.edge",
      "alert.severity",
      "policy.id",
      "policy_rule.id",
    ) &&
    !(kinds.has("policy.id") && kinds.has("policy_rule.id"))
  ) {
    // Severity and category are only known for alerts, so without a start or
    // clear clause the webhook sends for both.
    const edges = found["alert.edge"] ?? ["alert.triggered", "alert.resolved"];
    const rule = single("policy.id");
    const check = single("policy_rule.id");
    return {
      categories: found["alert.category"] ?? [],
      clears: edges.includes("alert.resolved"),
      rule: rule
        ? { id: rule, kind: "rule" }
        : check
          ? { id: check, kind: "check" }
          : null,
      servers,
      severities: found["alert.severity"] ?? [],
      starts: edges.includes("alert.triggered"),
      topic: "alerts",
    };
  }
  if (
    kinds.has("event.kind") &&
    only("event.kind", "job.source_schedule_id", "job.status")
  ) {
    return {
      results: found["job.status"] ?? [],
      schedule: single("job.source_schedule_id"),
      servers,
      topic: "jobs",
    };
  }
  if (kinds.has("vps.become") && only("vps.become")) {
    return {
      becomes: found["vps.become"] as ServerChange[],
      servers,
      topic: "servers",
    };
  }
  if (kinds.has("schedule.event") && only("schedule.event", "schedule.id")) {
    return {
      events: found["schedule.event"] as ScheduleEvent[],
      schedule: single("schedule.id"),
      servers,
      topic: "schedules",
    };
  }
  if (kinds.has("interval") && only("interval")) {
    return {
      every: single("interval") as TimerInterval,
      servers,
      topic: "timer",
    };
  }
  return null;
}

function hasWildcard(value: string): boolean {
  return value.includes("*") || value.includes("?");
}

function onlyServers(expression: SearchExpression): boolean {
  switch (expression.type) {
    case "and":
    case "or":
      return onlyServers(expression.left) && onlyServers(expression.right);
    case "not":
      return onlyServers(expression.expression);
    case "predicate":
      return isServerPredicate(expression.predicate);
  }
}

/* Splitting the text ------------------------------------------------------------------ */

/** The parts of "a && b && c" exactly as written, or null when it is not one. */
function conjunctTexts(text: string): string[] | null {
  const { error, tokens } = tokenizeSearchExpression(text, true);
  if (error || tokens.some(({ kind }) => kind === "comment")) return null;
  const top = topLevel(text);
  if (!top || top.length === 0) return null;
  if (top.some(({ kind }) => kind === "or")) {
    // "alert.triggered || alert.resolved" is still one question.
    return [text.trim()];
  }
  const parts: string[] = [];
  let start = 0;
  for (const token of top) {
    if (token.kind !== "and") continue;
    parts.push(text.slice(start, token.start).trim());
    start = token.end;
  }
  parts.push(text.slice(start).trim());
  return parts.flatMap((part) => {
    const inner = withoutBrackets(part);
    return inner === part ? [part] : (conjunctTexts(inner) ?? [part]);
  });
}

/** Tokens that are not inside brackets, or null when the text cannot be read. */
function topLevel(text: string): SearchToken[] | null {
  const { error, tokens } = tokenizeSearchExpression(text);
  if (error) return null;
  let depth = 0;
  return tokens.filter(({ kind }) => {
    if (kind === "left_paren" || kind === "left_bracket") {
      depth += 1;
      return depth === 1;
    }
    if (kind === "right_paren" || kind === "right_bracket") {
      depth -= 1;
      return depth === 0;
    }
    return depth === 0;
  });
}

/** "(a || b)" as "a || b"; "(a) || (b)" stays as it is. */
function withoutBrackets(text: string): string {
  const top = topLevel(text);
  return top?.length === 2 &&
    top[0].kind === "left_paren" &&
    top[1].kind === "right_paren"
    ? withoutBrackets(text.slice(top[0].end, top[1].start).trim())
    : text;
}

function serverText(parts: string[]): string {
  if (parts.length < 2) return parts[0] ?? "";
  return parts.map(bracketed).join(" && ");
}
