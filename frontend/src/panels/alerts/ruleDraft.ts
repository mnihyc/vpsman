import { ALL_SERVERS } from "../../serverChoice";
import type {
  AlertPolicyMetaCondition,
  AlertPolicyRuleKind,
  FleetAlertPolicyRecord,
  FleetAlertPolicyRequest,
  PolicyDryRunRequest,
  PolicyDryRunResponse,
  PolicyRuleRecord,
  PolicyRuleRequest,
} from "../../types";
import {
  conditionText,
  defaultClear,
  defaultCondition,
  readCondition,
  type Condition,
} from "./condition";
import { measureById, type MeasureId } from "./measures";

/**
 * An alert rule while someone edits it. A rule has a name, the servers it
 * covers and one or more checks. It is always saved whole: a check or field
 * that is missing from the request is removed by the control plane.
 */

/** How long, or how often, something must be true before it counts. */
export type Hold =
  | { kind: "for"; seconds: number | null }
  | { kind: "now" }
  | { kind: "times"; times: number | null; within: number | null };

/** What decides when a check raises its alert and when the alert is over. */
export type CheckLogic = {
  /** When the alert ends. Empty means "when it is no longer true". */
  clear: string;
  clearHold: Hold;
  /** One-time problems never become untrue, so they close after a while. */
  closeAfter: number | null;
  /** Counted one-time problems: separately for each server, or together. */
  countAcross: "all" | "server";
  hold: Hold;
  kind: AlertPolicyRuleKind;
  source: string;
  when: string;
};

export type CheckDraft = CheckLogic & {
  builtIn: boolean;
  category: string;
  /** The conditions as choices; null while they are written as text. */
  choices: { clear: Condition | null; when: Condition | null };
  detail: string;
  enabled: boolean;
  /** The alert ends on a condition of its own, not when `when` is untrue. */
  endsOwn: boolean;
  id?: string;
  /** Traffic checks only: the interfaces to count, instead of the server's own. */
  interfaces: string;
  key: string;
  name: string;
  severity: string;
  title: string;
};

export type RuleDraft = {
  checks: CheckDraft[];
  enabled: boolean;
  id: string | null;
  name: string;
  notes: string;
  servers: string;
};

/** The longest name the control plane accepts. */
export const MAX_NAME = 128;

/** Every server, and also what belongs to no server, such as most jobs. */
const EVERYTHING = "*";

/**
 * The servers of a rule as they were picked. "All servers" of the picker would
 * leave out what has no server, and a rule about jobs could not be saved.
 */
export function ruleSelector(picked: string): string {
  return picked.trim() === ALL_SERVERS ? EVERYTHING : picked;
}

export function coversAllServers(selector: string): boolean {
  return ruleSelector(selector).trim() === EVERYTHING;
}
const WEEK = 604_800;

/* Record to draft ------------------------------------------------------------- */

export function draftFromRule(rule: FleetAlertPolicyRecord): RuleDraft {
  return {
    checks: rule.rules.map(checkFromRecord),
    enabled: rule.enabled,
    id: rule.id,
    name: rule.name,
    notes: rule.notes ?? "",
    servers: rule.selector_expression,
  };
}

export function checkFromRecord(record: PolicyRuleRecord): CheckDraft {
  const once = record.rule_kind === "occurrence";
  const resolve = record.resolve_meta_condition;
  const source = record.evidence_source;
  const clear = record.resolve_condition_expression ?? "";
  return {
    builtIn: record.system_seed_key !== null,
    category: record.category,
    choices: {
      clear: clear ? readCondition(source, clear) : null,
      when: readCondition(source, record.trigger_condition_expression),
    },
    clear,
    clearHold: once ? { kind: "now" } : holdFromMeta(resolve),
    closeAfter: once
      ? resolve?.kind === "elapsed_since_trigger"
        ? resolve.seconds
        : WEEK
      : null,
    countAcross: record.correlation_mode === "global" ? "all" : "server",
    detail: record.detail_template,
    enabled: record.enabled,
    endsOwn: clear !== "",
    hold: holdFromMeta(record.trigger_meta_condition),
    id: record.id,
    interfaces: record.traffic_selector ?? "",
    key: record.id,
    kind: record.rule_kind,
    name: record.name,
    severity: record.severity,
    source,
    title: record.title_template,
    when: record.trigger_condition_expression,
  };
}

export function holdFromMeta(
  meta: AlertPolicyMetaCondition | null | undefined,
): Hold {
  if (meta?.kind === "sustained") return { kind: "for", seconds: meta.seconds };
  if (meta?.kind === "count") {
    return {
      kind: "times",
      times: meta.confirmations,
      within: meta.within_seconds,
    };
  }
  return { kind: "now" };
}

/** A copy to start a new rule from. It has no ids, so nothing is replaced. */
export function duplicateDraft(
  rule: FleetAlertPolicyRecord,
  takenNames: ReadonlySet<string>,
): RuleDraft {
  const draft = draftFromRule(rule);
  return {
    ...draft,
    checks: draft.checks.map((check) => ({
      ...check,
      builtIn: false,
      id: undefined,
      key: newKey(),
    })),
    enabled: false,
    id: null,
    name: freeName(`${rule.name} copy`, takenNames),
  };
}

export function freeName(name: string, taken: ReadonlySet<string>): string {
  const base = name.slice(0, MAX_NAME - 4).trim();
  if (!taken.has(base)) return base;
  for (let number = 2; ; number += 1) {
    const candidate = `${base} ${number}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/* Draft to request --------------------------------------------------------------- */

export function previewRequest(draft: RuleDraft): PolicyDryRunRequest {
  return {
    id: draft.id ?? undefined,
    name: draft.name.trim(),
    enabled: draft.enabled,
    selector_expression: draft.servers.trim(),
    rules: draft.checks.map(requestFromCheck),
    notes: draft.notes.trim() || null,
  };
}

/** The frozen, previewed request. Nothing typed afterwards can change it. */
export function saveRequest(
  request: PolicyDryRunRequest,
  previewHash: string,
): FleetAlertPolicyRequest {
  return { ...request, confirmed: true, preview_hash: previewHash };
}

export function requestFromCheck(check: CheckDraft): PolicyRuleRequest {
  const once = check.kind === "occurrence";
  return {
    id: check.id,
    name: check.name.trim(),
    enabled: check.enabled,
    rule_kind: check.kind,
    evidence_source: check.source,
    correlation_mode:
      once && check.hold.kind === "times"
        ? countsTogether(check)
          ? "global"
          : "subject"
        : "natural_key",
    trigger_condition_expression: check.when.trim(),
    trigger_meta_condition: metaFromHold(check.hold),
    resolve_condition_expression: once ? null : check.clear.trim() || null,
    resolve_meta_condition: once
      ? { kind: "elapsed_since_trigger", seconds: check.closeAfter ?? 0 }
      : metaFromHold(check.clearHold),
    traffic_selector: check.interfaces.trim() || null,
    severity: check.severity,
    category: check.category,
    title_template: check.title.trim(),
    detail_template: check.detail.trim(),
  };
}

/** Jobs do not belong to one server, so they can only be counted together. */
export function countsTogether(
  check: Pick<CheckLogic, "countAcross" | "source">,
): boolean {
  return check.source === "job.terminal" || check.countAcross === "all";
}

function metaFromHold(hold: Hold): AlertPolicyMetaCondition | null {
  if (hold.kind === "for") {
    return { kind: "sustained", seconds: hold.seconds ?? 0 };
  }
  if (hold.kind === "times") {
    return {
      kind: "count",
      confirmations: hold.times ?? 0,
      within_seconds: hold.within ?? 0,
    };
  }
  return null;
}

/**
 * Problems the control plane found, by position of the check. It lists valid
 * checks and problems apart, both in the order of the request.
 */
export function previewProblems(
  request: PolicyDryRunRequest,
  response: PolicyDryRunResponse,
): Map<number, string> {
  const problems = new Map<number, string>();
  let valid = 0;
  let invalid = 0;
  request.rules.forEach((check, index) => {
    const preview = response.rule_previews[valid];
    if (
      preview?.rule_name === check.name &&
      preview.trigger_condition_expression === check.trigger_condition_expression
    ) {
      valid += 1;
    } else if (invalid < response.validation_errors.length) {
      problems.set(index, response.validation_errors[invalid]);
      invalid += 1;
    }
  });
  return problems;
}

/* Changing a check ------------------------------------------------------------------ */

/** The words a check sends when nobody wrote their own. */
export type CheckTexts = { detail: string; name: string; title: string };

export function newCheck(measureId: MeasureId): CheckDraft {
  const measure = measureById(measureId);
  const once = measure.kind === "occurrence";
  const when = defaultCondition(measureId);
  const clear = once ? null : defaultClear(measureId);
  const texts = defaultTexts(measureId);
  return {
    builtIn: false,
    category: measure.category,
    choices: { clear, when },
    clear: clear ? conditionText(clear, null) : "",
    clearHold:
      once || measureId === "access"
        ? { kind: "now" }
        : { kind: "for", seconds: measure.kind === "metric" ? 120 : 60 },
    closeAfter: once ? WEEK : null,
    countAcross: "server",
    detail: texts.detail,
    enabled: true,
    endsOwn: clear !== null,
    hold:
      once || measureId === "access"
        ? { kind: "now" }
        : { kind: "for", seconds: measure.kind === "metric" ? 300 : 120 },
    id: undefined,
    interfaces: "",
    key: newKey(),
    kind: measure.kind,
    name: texts.name,
    severity:
      measureId === "cpu" ||
      measure.group === "Traffic" ||
      measureId === "load" ||
      measureId === "load_per_core" ||
      measureId === "skipped"
        ? "warning"
        : "critical",
    source: measure.source,
    title: texts.title,
    when: conditionText(when, null),
  };
}

/**
 * Switches what a check measures. Values that belong to the old measure are
 * replaced; words the operator wrote and the severity they chose are kept.
 */
export function withMeasure(check: CheckDraft, measureId: MeasureId): CheckDraft {
  const next = newCheck(measureId);
  const before = checkMeasure(check);
  const written = before ? defaultTexts(before) : null;
  const keep = (value: string, was: string | undefined, fallback: string) =>
    value.trim() && value !== was ? value : fallback;
  return {
    ...next,
    builtIn: check.builtIn,
    detail: keep(check.detail, written?.detail, next.detail),
    enabled: check.enabled,
    id: check.id,
    key: check.key,
    name: keep(check.name, written?.name, next.name),
    severity:
      before && check.severity === newCheck(before).severity
        ? next.severity
        : check.severity,
    title: keep(check.title, written?.title, next.title),
  };
}

export function checkMeasure(check: CheckDraft): MeasureId | null {
  return check.choices.when?.measure ?? null;
}

export type ConditionPart = "clear" | "when";

/** Applies choices, keeping the stored text while it still means the same. */
export function withCondition(
  check: CheckDraft,
  part: ConditionPart,
  condition: Condition,
  stored: string | null,
): CheckDraft {
  return {
    ...check,
    choices: { ...check.choices, [part]: condition },
    [part]: conditionText(condition, stored),
  };
}

/** Takes a condition as written. It stays text until choices are asked for. */
export function withText(
  check: CheckDraft,
  part: ConditionPart,
  text: string,
): CheckDraft {
  return {
    ...check,
    choices: { ...check.choices, [part]: null },
    [part]: text,
  };
}

/** The choices a written condition stands for, or null when it says more. */
export function choicesOf(
  check: CheckDraft,
  part: ConditionPart,
): Condition | null {
  return readCondition(check.source, check[part]);
}

/** Ends the alert when it is no longer true, or on a condition of its own. */
export function withOwnEnd(
  check: CheckDraft,
  own: boolean,
  stored: string | null,
): CheckDraft {
  if (!own) {
    return {
      ...check,
      choices: { ...check.choices, clear: null },
      clear: "",
      endsOwn: false,
    };
  }
  const { when } = check.choices;
  const clear = stored
    ? readCondition(check.source, stored)
    : when && (defaultClear(when.measure) ?? oppositeOf(when));
  return {
    ...check,
    choices: { ...check.choices, clear },
    clear: stored || (clear ? conditionText(clear, null) : ""),
    endsOwn: true,
  };
}

/** "At least 500 GB" ends below 500 GB: the plainest condition of its own. */
function oppositeOf(condition: Condition): Condition | null {
  if (!("compare" in condition)) return null;
  const rising = measureById(condition.measure).rising;
  const between = condition.compare === "between";
  return {
    compare: rising ? "below" : "above",
    measure: condition.measure,
    unit: condition.unit,
    value: !between ? condition.value : rising ? condition.from : condition.to,
  };
}

export function newRuleDraft(checks: CheckDraft[], name = ""): RuleDraft {
  return {
    checks,
    enabled: true,
    id: null,
    name,
    notes: "",
    servers: EVERYTHING,
  };
}

const SHARE = " (1 = 100%)";
const BYTES = " bytes";

const TEXTS: Record<MeasureId, CheckTexts> = {
  access: {
    detail: "{subject.display_name} cannot connect until it gets a new key",
    name: "Access revoked",
    title: "Server access revoked",
  },
  backup: {
    detail: "Backup {evidence.backup_request_id} failed: {evidence.status}",
    name: "Backup failed",
    title: "Backup failed",
  },
  connection: {
    detail: "{subject.display_name} is {evidence.status}",
    name: "Server offline",
    title: "Server offline",
  },
  cpu: metricTexts("High CPU use", "CPU use", "cpu.utilization_ratio", SHARE),
  disk: metricTexts(
    "Disk almost full",
    "free disk space",
    "disk.available_ratio",
    SHARE,
  ),
  job: {
    detail: "Job {evidence.job_id} ({evidence.command_type}): {evidence.status}",
    name: "Job failed",
    title: "Job failed",
  },
  load: metricTexts("High CPU load", "CPU load", "cpu.load_1"),
  load_per_core: metricTexts(
    "High CPU load per core",
    "CPU load per core",
    "cpu.load_saturation",
  ),
  memory: metricTexts(
    "Low memory",
    "free memory",
    "memory.available_ratio",
    SHARE,
  ),
  skipped: {
    detail: "{subject.display_name} skipped a job: {evidence.reason}",
    name: "Job skipped a server",
    title: "Job skipped a server",
  },
  traffic_in: metricTexts(
    "High inbound traffic",
    "inbound traffic this period",
    "traffic.cycle.rx",
    BYTES,
  ),
  traffic_in_share: metricTexts(
    "Inbound quota nearly used",
    "inbound traffic this period",
    "traffic.cycle.rx",
    BYTES,
  ),
  traffic_out: metricTexts(
    "High outbound traffic",
    "outbound traffic this period",
    "traffic.cycle.tx",
    BYTES,
  ),
  traffic_out_share: metricTexts(
    "Outbound quota nearly used",
    "outbound traffic this period",
    "traffic.cycle.tx",
    BYTES,
  ),
  traffic_quota: {
    detail: "{subject.display_name} used {evidence.traffic.cycle_percent}% of its traffic quota",
    name: "Traffic quota nearly used",
    title: "Traffic quota nearly used",
  },
  traffic_total: metricTexts(
    "High traffic",
    "traffic this period",
    "traffic.cycle.total",
    BYTES,
  ),
  traffic_total_share: metricTexts(
    "Traffic quota nearly used",
    "traffic this period",
    "traffic.cycle.total",
    BYTES,
  ),
  tunnel_check: {
    detail: "Tunnel {evidence.interface} on {subject.display_name}: {evidence.reason}",
    name: "Tunnel down",
    title: "Tunnel check failed",
  },
  tunnel_traffic: {
    detail: "Tunnel {evidence.interface} on {subject.display_name}: {evidence.reason}",
    name: "Tunnel traffic not measured",
    title: "Tunnel traffic cannot be measured",
  },
};

/** A number gets into the text as it is stored, so its unit is spelled out. */
function metricTexts(
  title: string,
  what: string,
  field: string,
  unit = "",
): CheckTexts {
  return {
    detail: `{subject.display_name}: ${what} is {evidence.${field}}${unit}. Condition: {policy_rule.trigger_condition_expression}`,
    name: title,
    title,
  };
}

export function defaultTexts(measure: MeasureId): CheckTexts {
  return TEXTS[measure];
}

function newKey(): string {
  return crypto.randomUUID();
}
