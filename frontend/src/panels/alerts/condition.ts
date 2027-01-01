import {
  parseSearchExpression,
  type SearchExpression,
} from "../../searchExpression";
import {
  measureById,
  NUMBER_FIELDS,
  type FixedMeasureId,
  type MeasureId,
  type NumberMeasureId,
} from "./measures";

/**
 * A check's condition as choices a person can make, and as the exact text the
 * control plane stores.
 *
 * The stored text is the truth. `readCondition` returns choices only when they
 * mean exactly the same as the text; anything else stays text. `conditionText`
 * hands back the stored text untouched while the choices still mean what was
 * read, because saving a different text closes the rule's open alerts.
 */

export type Compare = "above" | "at_least" | "at_most" | "below";
export type SizeUnit = "B" | "GB" | "GiB" | "MB" | "MiB" | "TB" | "TiB";

export type NumberCondition = {
  compare: Compare;
  measure: NumberMeasureId;
  /** The other end of a range that was chosen before. It is not stored. */
  second?: string;
  /** Only for amounts of traffic. */
  unit: SizeUnit | null;
  value: string;
};
export type RangeCondition = {
  compare: "between";
  from: string;
  fromIncluded: boolean;
  measure: NumberMeasureId;
  to: string;
  toIncluded: boolean;
  unit: SizeUnit | null;
};
export type ConnectionState =
  | "disconnected"
  | "never"
  | "offline"
  | "online"
  | "stale";
export type ConnectionCondition = {
  /** False reads "is not". */
  is: boolean;
  measure: "connection";
  states: ConnectionState[];
};
export type JobResult =
  | "agent_timeout"
  | "canceled"
  | "control_timeout"
  | "failed"
  | "partial_success"
  | "rejected";
export type JobCondition = {
  jobs: "any" | "except" | "only";
  measure: "job";
  /** Job types; "*" stands for any text. Not used while any job counts. */
  names: string[];
  results: JobResult[];
};
export type FixedCondition = { measure: FixedMeasureId };

export type Condition =
  | ConnectionCondition
  | FixedCondition
  | JobCondition
  | NumberCondition
  | RangeCondition;

export const CONNECTION_STATES: readonly ConnectionState[] = [
  "offline",
  "disconnected",
  "stale",
  "never",
  "online",
];
export const JOB_RESULTS: readonly JobResult[] = [
  "failed",
  "agent_timeout",
  "control_timeout",
  "partial_success",
  "canceled",
  "rejected",
];

const FIXED_TEXT: Record<FixedMeasureId, string> = {
  access: "evidence.status = revoked",
  backup: "evidence.status = execution_failed",
  skipped: "evidence.status = skipped",
  tunnel_check: "evidence.adapter.success = false",
  tunnel_traffic: "evidence.traffic.status != ok",
};

/* Choices to text ------------------------------------------------------------ */

const COMPARE_SIGN: Record<Compare, string> = {
  above: ">",
  at_least: ">=",
  at_most: "<=",
  below: "<",
};

export function writeCondition(condition: Condition): string {
  if ("compare" in condition) {
    const { field, quota } = NUMBER_FIELDS[condition.measure];
    const literal = (value: string) =>
      quota
        ? `${quota} * ${toStored(condition.measure, value)}`
        : `${toStored(condition.measure, value)}${condition.unit && condition.unit !== "B" ? condition.unit : ""}`;
    if (condition.compare === "between") {
      return [
        `${field} ${condition.fromIncluded ? ">=" : ">"} ${literal(condition.from)}`,
        `${field} ${condition.toIncluded ? "<=" : "<"} ${literal(condition.to)}`,
      ].join(" && ");
    }
    return `${field} ${COMPARE_SIGN[condition.compare]} ${literal(condition.value)}`;
  }
  if (condition.measure === "connection") {
    const states = CONNECTION_STATES.filter((state) =>
      condition.states.includes(state),
    );
    return statusIn(states, !condition.is);
  }
  if (condition.measure === "job") {
    const results = JOB_RESULTS.filter((result) =>
      condition.results.includes(result),
    );
    const result = statusIn(results, false);
    if (condition.jobs === "any") return result;
    const names = `evidence.command_type in [${condition.names.map(quoted).join(", ")}]`;
    return condition.jobs === "only"
      ? `${result} && ${names}`
      : `${result} && !(${names})`;
  }
  return FIXED_TEXT[condition.measure];
}

function statusIn(values: readonly string[], negated: boolean) {
  return values.length === 1
    ? `evidence.status ${negated ? "!=" : "="} ${values[0]}`
    : `evidence.status ${negated ? "not in" : "in"} [${values.join(", ")}]`;
}

function quoted(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** The text to store: the original one unless its meaning changed. */
export function conditionText(
  condition: Condition,
  stored: string | null,
): string {
  if (stored !== null) {
    const before = readCondition(measureById(condition.measure).source, stored);
    if (before && sameCondition(before, condition)) return stored;
  }
  return writeCondition(condition);
}

function sameCondition(left: Condition, right: Condition): boolean {
  return writeCondition(left) === writeCondition(right);
}

/* Text to choices ------------------------------------------------------------ */

export function readCondition(source: string, text: string): Condition | null {
  if (source === "telemetry.combined") return readMetricCondition(text);
  const parsed = parseSearchExpression(text);
  if (parsed.error || !parsed.expression || hasComment(text)) return null;
  const parts = conjuncts(parsed.expression);
  switch (source) {
    case "agent.status": {
      const status = parts.length === 1 && valuesOf(parts[0], "evidence.status");
      if (!status || !status.values.every(isConnectionState)) return null;
      return {
        is: !status.negated,
        measure: "connection",
        states: status.values as ConnectionState[],
      };
    }
    case "agent.access":
      return fixed(parts, "access", "evidence.status", "revoked", false);
    case "tunnel.adapter":
      return fixed(parts, "tunnel_check", "evidence.adapter.success", "false", false);
    case "tunnel.traffic":
      return fixed(parts, "tunnel_traffic", "evidence.traffic.status", "ok", true);
    case "backup.failure":
      return fixed(parts, "backup", "evidence.status", "execution_failed", false);
    case "job.capability":
      return fixed(parts, "skipped", "evidence.status", "skipped", false);
    case "job.terminal":
      return readJobCondition(parts);
    default:
      return null;
  }
}

function fixed(
  parts: SearchExpression[],
  measure: FixedMeasureId,
  field: string,
  value: string,
  negated: boolean,
): FixedCondition | null {
  const found = parts.length === 1 && valuesOf(parts[0], field);
  return found &&
    found.negated === negated &&
    found.values.length === 1 &&
    found.values[0] === value
    ? { measure }
    : null;
}

function readJobCondition(parts: SearchExpression[]): JobCondition | null {
  if (parts.length < 1 || parts.length > 2) return null;
  const status = parts.findIndex((part) => valuesOf(part, "evidence.status"));
  if (status < 0) return null;
  const results = valuesOf(parts[status], "evidence.status");
  if (!results || results.negated || !results.values.every(isJobResult)) {
    return null;
  }
  const condition = {
    measure: "job" as const,
    results: results.values as JobResult[],
  };
  if (parts.length === 1) return { ...condition, jobs: "any", names: [] };
  const names = valuesOf(parts[1 - status], "evidence.command_type");
  if (!names) return null;
  return {
    ...condition,
    jobs: names.negated ? "except" : "only",
    names: names.values,
  };
}

function isConnectionState(value: string): value is ConnectionState {
  return (CONNECTION_STATES as readonly string[]).includes(value);
}

function isJobResult(value: string): value is JobResult {
  return (JOB_RESULTS as readonly string[]).includes(value);
}

/** "a && b && c" as a list; anything else is one part. */
function conjuncts(expression: SearchExpression): SearchExpression[] {
  return expression.type === "and"
    ? [...conjuncts(expression.left), ...conjuncts(expression.right)]
    : [expression];
}

/** The plain values one field is compared with, or null for anything else. */
function valuesOf(
  expression: SearchExpression,
  field: string,
): { negated: boolean; values: string[] } | null {
  if (expression.type === "not") {
    const inner = valuesOf(expression.expression, field);
    return inner && { negated: !inner.negated, values: inner.values };
  }
  if (expression.type !== "predicate") return null;
  const predicate = expression.predicate;
  if (predicate.type === "comparison" && predicate.field === field) {
    if (predicate.operator !== "=" && predicate.operator !== "!=") return null;
    return {
      negated: predicate.operator === "!=",
      values: [predicate.value.toLowerCase()],
    };
  }
  if (predicate.type === "membership" && predicate.field === field) {
    if (predicate.values.some((value) => value.type === "regex")) return null;
    return {
      negated: predicate.negated,
      values: predicate.values.map((value) => value.value.toLowerCase()),
    };
  }
  return null;
}

/** Notes in a condition would be lost by rewriting it, so it stays text. */
function hasComment(text: string): boolean {
  const withoutStrings = text.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, "");
  return withoutStrings.includes("#") || withoutStrings.includes("/*");
}

/* The metric language ---------------------------------------------------------- */

type MetricComparison = {
  field: string;
  number: string;
  quota: string | null;
  sign: string;
  unit: SizeUnit | null;
};

function readMetricCondition(text: string): Condition | null {
  if (hasComment(text)) return null;
  const tokens = text.match(/[A-Za-z_][\w.]*|[\d.]+[A-Za-z]*|&&|[<>]=?|[()*]|\S/g);
  if (!tokens) return null;
  const comparisons = readComparisons(tokens);
  if (!comparisons || comparisons.length > 2) return null;
  const first = comparisons[0];
  const measure = measureOf(first);
  if (!measure) return null;
  if (comparisons.length === 1) {
    const compare = (Object.keys(COMPARE_SIGN) as Compare[]).find(
      (candidate) => COMPARE_SIGN[candidate] === first.sign,
    );
    const value = toShown(measure, first.number);
    return compare && value !== null
      ? { compare, measure, unit: first.unit, value }
      : null;
  }
  const second = comparisons[1];
  if (measureOf(second) !== measure || second.unit !== first.unit) return null;
  const low = comparisons.find((part) => part.sign.startsWith(">"));
  const high = comparisons.find((part) => part.sign.startsWith("<"));
  const from = low && toShown(measure, low.number);
  const to = high && toShown(measure, high.number);
  return low && high && from && to
    ? {
        compare: "between",
        from,
        fromIncluded: low.sign === ">=",
        measure,
        to,
        toIncluded: high.sign === "<=",
        unit: first.unit,
      }
    : null;
}

function readComparisons(tokens: string[]): MetricComparison[] | null {
  let position = 0;
  const all = readAnd();
  return all && position === tokens.length ? all : null;

  function readAnd(): MetricComparison[] | null {
    const list = readOne();
    while (list && /^(?:&&|and)$/i.test(tokens[position] ?? "")) {
      position += 1;
      const next = readOne();
      if (!next) return null;
      list.push(...next);
    }
    return list;
  }

  function readOne(): MetricComparison[] | null {
    if (tokens[position] === "(") {
      position += 1;
      const inner = readAnd();
      if (!inner || tokens[position] !== ")") return null;
      position += 1;
      return inner;
    }
    const [field, sign, next] = tokens.slice(position, position + 3);
    if (!field || !/^[a-z]/i.test(field) || !/^[<>]=?$/.test(sign ?? "")) {
      return null;
    }
    position += 3;
    const quota = /^[a-z]/i.test(next ?? "") ? next : null;
    if (quota) {
      if (tokens[position] !== "*") return null;
      position += 1;
    }
    const literal = quota ? tokens[position] : next;
    if (quota) position += 1;
    const match = /^(\d*\.?\d+|\d+\.)([A-Za-z]*)$/.exec(literal ?? "");
    if (!match) return null;
    const unit = match[2] ? sizeUnit(match[2]) : null;
    if (match[2] && !unit) return null;
    return [{ field, number: match[1], quota, sign, unit }];
  }
}

function sizeUnit(text: string): SizeUnit | null {
  const units: SizeUnit[] = ["B", "MB", "GB", "TB", "MiB", "GiB", "TiB"];
  return (
    units.find((unit) => unit.toLowerCase() === text.toLowerCase()) ?? null
  );
}

function measureOf(comparison: MetricComparison): NumberMeasureId | null {
  const found = (Object.keys(NUMBER_FIELDS) as NumberMeasureId[]).find(
    (id) =>
      NUMBER_FIELDS[id].field === comparison.field &&
      (NUMBER_FIELDS[id].quota ?? null) === comparison.quota,
  );
  if (!found) return null;
  // A size such as 500GB only makes sense for an amount of traffic.
  return comparison.unit && measureById(found).input !== "size" ? null : found;
}

/* Numbers -------------------------------------------------------------------------- */

const PLAIN_NUMBER = /^\d+(?:\.\d+)?$/;

/** 0.9 is stored, 90 is shown. Moves the decimal point in text, so 0.07 is 7. */
export function shiftDecimal(value: string, places: number): string {
  const [whole = "", fraction = ""] = value.split(".");
  const digits = `${whole}${fraction}`;
  let point = whole.length + places;
  let padded = digits;
  if (point <= 0) {
    padded = "0".repeat(1 - point) + padded;
    point = 1;
  }
  if (point > padded.length) padded = padded.padEnd(point, "0");
  const left = padded.slice(0, point).replace(/^0+(?=\d)/, "");
  const right = padded.slice(point).replace(/0+$/, "");
  return right ? `${left}.${right}` : left;
}

function toShown(measure: NumberMeasureId, stored: string): string | null {
  const plain = stored.startsWith(".")
    ? `0${stored}`
    : stored.endsWith(".")
      ? stored.slice(0, -1)
      : stored;
  return PLAIN_NUMBER.test(plain)
    ? shiftDecimal(plain, NUMBER_FIELDS[measure].shift)
    : null;
}

function toStored(measure: NumberMeasureId, shown: string): string {
  const plain = shown.trim();
  return PLAIN_NUMBER.test(plain)
    ? shiftDecimal(plain, -NUMBER_FIELDS[measure].shift)
    : plain;
}

/* Problems and defaults -------------------------------------------------------------- */

/** What is wrong with the choices, or null when the condition can be saved. */
export function conditionProblem(condition: Condition): string | null {
  if ("compare" in condition) {
    const percent = measureById(condition.measure).input === "percent";
    const overQuota = condition.measure.startsWith("traffic_");
    const wrong = (value: string) =>
      !PLAIN_NUMBER.test(value.trim())
        ? "Enter a number"
        : percent && !overQuota && Number(value) > 100
          ? "Enter a percentage up to 100"
          : null;
    if (condition.compare !== "between") {
      return (
        wrong(condition.value) ??
        (measureById(condition.measure).input === "size" &&
        Number(condition.value) <= 0
          ? "Enter an amount above 0"
          : null)
      );
    }
    return (
      wrong(condition.from) ??
      wrong(condition.to) ??
      (Number(condition.from) >= Number(condition.to)
        ? "The second number must be higher than the first"
        : null)
    );
  }
  if (condition.measure === "connection") {
    return condition.states.length === 0 ? "Choose at least one state" : null;
  }
  if (condition.measure === "job") {
    if (condition.results.length === 0) return "Choose at least one result";
    return condition.jobs !== "any" && condition.names.length === 0
      ? "Choose at least one kind of job"
      : null;
  }
  return null;
}

/**
 * Another comparison of the same number. A range has two ends, a limit has
 * one: the end that is not needed waits until a range is chosen again.
 */
export function withCompare(
  condition: NumberCondition | RangeCondition,
  compare: Compare | "between",
): NumberCondition | RangeCondition {
  const { input, rising } = measureById(condition.measure);
  const { measure, unit } = condition;
  if (condition.compare === "between") {
    if (compare === "between") return condition;
    const { from, to } = condition;
    return {
      compare,
      measure,
      second: rising ? to : from,
      unit,
      value: rising ? from : to,
    };
  }
  if (compare !== "between") return { ...condition, compare };
  const { second, value } = condition;
  return {
    compare,
    from: rising ? value : (second ?? "0"),
    fromIncluded: Boolean(rising),
    measure,
    to: rising ? (second ?? (input === "percent" ? "100" : "")) : value,
    toIncluded: !rising,
    unit,
  };
}

/** The condition a person most likely wants when they pick a measure. */
export function defaultCondition(measure: MeasureId): Condition {
  switch (measure) {
    case "connection":
      return { is: true, measure, states: ["offline"] };
    case "job":
      return {
        jobs: "any",
        measure,
        names: [],
        results: ["failed", "agent_timeout", "control_timeout"],
      };
    case "access":
    case "backup":
    case "skipped":
    case "tunnel_check":
    case "tunnel_traffic":
      return { measure };
    default: {
      const size = measureById(measure).input === "size";
      return {
        compare: measureById(measure).rising ? "at_least" : "at_most",
        measure,
        unit: size ? "GB" : null,
        value: DEFAULT_LIMIT[measure],
      };
    }
  }
}

/**
 * A calmer limit for clearing the alert, so a value that hovers around the
 * limit does not start and clear it again and again. Null means "when it is no
 * longer true", which is right for states.
 */
export function defaultClear(measure: MeasureId): Condition | null {
  switch (measure) {
    case "connection":
      return { is: true, measure, states: ["online"] };
    case "cpu":
      return { compare: "below", measure, unit: null, value: "75" };
    case "disk":
    case "memory":
      return { compare: "above", measure, unit: null, value: "20" };
    case "load_per_core":
      return { compare: "below", measure, unit: null, value: "0.8" };
    default:
      return null;
  }
}

const DEFAULT_LIMIT: Record<NumberMeasureId, string> = {
  cpu: "90",
  disk: "10",
  load: "8",
  load_per_core: "1",
  memory: "10",
  traffic_in: "500",
  traffic_in_share: "80",
  traffic_out: "500",
  traffic_out_share: "80",
  traffic_quota: "80",
  traffic_total: "500",
  traffic_total_share: "80",
};

