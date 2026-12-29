import { agentStatusPresentation } from "../../agentDisplayState";
import { jobTypeLabel } from "../../jobLabels";
import { formatByteCount } from "../../telemetryMetrics";
import type { AlertPolicyRuleKind, FleetAlertRecord } from "../../types";
import {
  conditionWords,
  checkWords,
  lowerFirst,
  type CheckWords,
} from "./checkWords";
import { readCondition, type SizeUnit } from "./condition";
import {
  measureById,
  measuredValue,
  MEASURES,
  NUMBER_FIELDS,
  type DataSource,
  type NumberMeasureId,
} from "./measures";
import { defaultTexts, holdFromMeta, type CheckLogic } from "./ruleDraft";

/**
 * What an alert says, taken from the data it carries. The built-in rules use
 * one general title for many problems ("Resource policy threshold reached"),
 * so for those the fact itself becomes the title: "CPU use 94%". A title that
 * an operator wrote is always shown as written.
 */
export type AlertSummary = {
  /** One more fact, such as "limit 90%". May be empty. */
  note: string;
  title: string;
};

export function alertSummary(alert: FleetAlertRecord): AlertSummary {
  const fact = alertFact(alert);
  if (fact && GENERAL_TITLES.has(alert.title)) return fact;
  return {
    note:
      fact && repeatsCondition(alert)
        ? [fact.title, fact.note].filter(Boolean).join(", ")
        : alert.detail,
    title: alert.title,
  };
}

/** The rule's own text, or null when it adds nothing to the facts. */
export function alertText(alert: FleetAlertRecord): string | null {
  const text = alert.detail.trim();
  if (!text || text === alert.title.trim()) return null;
  return alertFact(alert) &&
    (GENERAL_TITLES.has(alert.title) || repeatsCondition(alert))
    ? null
    : text;
}

/** "edge-1 matched policy condition cpu.load_1 > 4" is not written for people. */
function repeatsCondition(alert: FleetAlertRecord): boolean {
  const expression = alertRule(alert)?.expression;
  return Boolean(expression) && alert.detail.includes(expression as string);
}

/** Titles of the built-in rules and of the ones this console suggests. */
const GENERAL_TITLES = new Set([
  "Agent is not online",
  "Backup request failed",
  "Job requires operator attention",
  "Operation skipped because the agent lacks a required capability",
  "Resource policy threshold reached",
  "Traffic quota threshold reached",
  "Tunnel adapter status failed",
  "Tunnel interface counters are degraded",
  "VPS access revoked",
  ...MEASURES.map((measure) => defaultTexts(measure.id).title),
]);

function alertFact(alert: FleetAlertRecord): AlertSummary | null {
  const evidence = record(alert.evidence);
  const data = record(evidence?.source);
  if (!data) return null;
  switch (alertDataSource(alert)) {
    case "agent.status": {
      const atStart = record(
        record(evidence?.trigger_evidence_snapshot)?.source,
      );
      const status = text(data.status);
      const before = text(atStart?.status);
      // An alert stays open until the server has been back for long enough.
      return status === "online" && before && before !== status
        ? { note: "online again", title: connectionTitle(before) }
        : { note: "", title: connectionTitle(status) };
    }
    case "agent.access":
      return { note: "", title: "Server access revoked" };
    case "tunnel.adapter":
      return {
        note: tunnelNote(
          data,
          record(data.adapter)?.success === true && "works again",
        ),
        title: "Tunnel check failed",
      };
    case "tunnel.traffic":
      return {
        note: tunnelNote(
          data,
          record(data.traffic)?.status === "ok" && "measured again",
        ),
        title: "Tunnel traffic cannot be measured",
      };
    case "job.terminal": {
      const targets = data.target_count;
      return {
        note:
          typeof targets === "number"
            ? `${targets} ${targets === 1 ? "server" : "servers"}`
            : "",
        title: `${jobTypeLabel(text(data.command_type))} ${jobResultWords(text(data.status))}`,
      };
    }
    case "backup.failure": {
      const paths = Array.isArray(data.paths) ? data.paths.map(String) : [];
      return {
        note:
          paths.length > 1
            ? `${paths[0]} and ${paths.length - 1} more`
            : (paths[0] ?? ""),
        title: "Backup failed",
      };
    }
    case "job.capability":
      return {
        note: text(data.hint),
        title: `${jobTypeLabel(text(data.command_type))} skipped`,
      };
    case "telemetry.combined":
      return measuredFact(alert, data);
    default:
      return null;
  }
}

function connectionTitle(status: string): string {
  if (status === "never") return "Server has never connected";
  if (status === "disconnected") return "Server disconnected";
  return `Server ${agentStatusPresentation(status).label.toLowerCase()}`;
}

/** "fra-sfo: adapter exited" */
function tunnelNote(
  data: Record<string, unknown>,
  recovered: string | false,
): string {
  const name = text(record(data.plan)?.name) || text(data.interface);
  return [name, recovered || reasonWords(text(data.reason))]
    .filter(Boolean)
    .join(": ");
}

/** Agents report some reasons as one token, such as "gre1_not_found". */
function reasonWords(reason: string): string {
  return /^\w+$/.test(reason) ? reason.replace(/_/g, " ") : reason;
}

const JOB_RESULTS: Record<string, string> = {
  agent_timeout: "timed out",
  canceled: "was stopped",
  control_timeout: "gave no answer",
  failed: "failed",
  partial_success: "succeeded only partly",
  rejected: "was not started",
};

function jobResultWords(status: string): string {
  return JOB_RESULTS[status] ?? `ended as ${status.replace(/_/g, " ")}`;
}

function measuredFact(
  alert: FleetAlertRecord,
  data: Record<string, unknown>,
): AlertSummary | null {
  const expression = alertRule(alert)?.expression ?? "";
  const condition = readCondition("telemetry.combined", expression);
  if (condition && "compare" in condition) {
    const value = measuredValue(condition.measure, data);
    if (value === null) return { note: "", title: conditionWords(condition) };
    const { label } = measureById(condition.measure);
    return {
      note:
        condition.compare === "between"
          ? conditionWords(condition).slice(`${label} is `.length)
          : `limit ${valueWords(condition.measure, Number(condition.value), condition.unit, true)}`,
      title: `${label} ${valueWords(condition.measure, value, condition.unit)}`,
    };
  }
  const values = mentionedMeasures(expression).flatMap((measure) => {
    const value = measuredValue(measure, data);
    return value === null
      ? []
      : [`${measureById(measure).label} ${valueWords(measure, value, null)}`];
  });
  return values.length > 0
    ? {
        note: "",
        title: [values[0], ...values.slice(1).map(lowerFirst)].join(", "),
      }
    : null;
}

/* The values over time ----------------------------------------------------------- */

export type AlertValue = {
  /** Null when the alert is still open or nothing was stored. */
  atEnd: string | null;
  atStart: string | null;
  label: string;
  latest: string | null;
};

/** Every number the rule looks at: when it started, last seen, when it ended. */
export function alertValues(alert: FleetAlertRecord): AlertValue[] {
  if (alertDataSource(alert) !== "telemetry.combined") return [];
  const evidence = record(alert.evidence);
  const expression = alertRule(alert)?.expression ?? "";
  const condition = readCondition("telemetry.combined", expression);
  const measures =
    condition && "compare" in condition
      ? [condition.measure]
      : mentionedMeasures(expression);
  const unit = condition && "compare" in condition ? condition.unit : null;
  return measures.flatMap((measure) => {
    const at = (data: unknown) => {
      const value = measuredValue(measure, data);
      return value === null ? null : valueWords(measure, value, unit);
    };
    const value: AlertValue = {
      atEnd: at(record(evidence?.resolution_evidence_snapshot)?.source),
      atStart: at(
        record(evidence?.trigger_evidence_snapshot)?.source ?? evidence?.source,
      ),
      label: measureById(measure).label,
      latest: at(evidence?.source),
    };
    return value.atStart || value.latest || value.atEnd ? [value] : [];
  });
}

/** The numbers a condition reads, for conditions with more than one of them. */
function mentionedMeasures(expression: string): NumberMeasureId[] {
  return MEASURES.flatMap(({ hidden, id, source }) => {
    if (hidden || source !== "telemetry.combined") return [];
    const measure = id as NumberMeasureId;
    const { field } = NUMBER_FIELDS[measure];
    return new RegExp(`(^|[^\\w.])${field.replace(/\./g, "\\.")}(?![\\w.])`).test(
      expression,
    )
      ? [measure]
      : [];
  });
}

const SIZE_BYTES: Record<SizeUnit, number> = {
  B: 1,
  GB: 1e9,
  GiB: 1024 ** 3,
  MB: 1e6,
  MiB: 1024 ** 2,
  TB: 1e12,
  TiB: 1024 ** 4,
};

/**
 * A measured number the way the rule's limit is written. The limit itself is
 * already in that unit, so it is only formatted.
 */
function valueWords(
  measure: NumberMeasureId,
  value: number,
  unit: SizeUnit | null,
  inUnit = false,
): string {
  switch (measureById(measure).input) {
    case "percent":
      return `${rounded(value, 1)}%`;
    case "size":
      return unit
        ? `${rounded(inUnit ? value : value / SIZE_BYTES[unit], 1)} ${unit}`
        : formatByteCount(value);
    default:
      return rounded(value, 2);
  }
}

function rounded(value: number, digits: number): string {
  return value.toLocaleString("en", {
    maximumFractionDigits: digits,
    useGrouping: false,
  });
}

/* The rule behind it ----------------------------------------------------------------- */

export type AlertRule = {
  checkId: string;
  checkName: string;
  expression: string;
  ruleId: string;
  ruleName: string;
};

/** The rule and check as they were when the alert was last confirmed. */
export function alertRule(alert: FleetAlertRecord): AlertRule | null {
  const evidence = record(alert.evidence);
  const policy = record(evidence?.policy);
  const check = record(evidence?.policy_rule);
  if (!text(policy?.name)) return null;
  return {
    checkId: text(check?.id),
    checkName: text(check?.name),
    expression: text(check?.trigger_condition_expression),
    ruleId: text(policy?.id),
    ruleName: text(policy?.name),
  };
}

/** What the check asked for, in words, or null when the alert does not say. */
export function alertCheckWords(alert: FleetAlertRecord): CheckWords | null {
  const check = record(record(alert.evidence)?.policy_rule);
  const source = alertDataSource(alert);
  const when = text(check?.trigger_condition_expression);
  if (!check || !source || !when) return null;
  const resolve = storedMeta(check.resolve_meta_condition);
  const logic: CheckLogic = {
    clear: text(check.resolve_condition_expression),
    clearHold: holdFromMeta(resolve),
    closeAfter: resolve?.kind === "elapsed_since_trigger" ? resolve.seconds : null,
    // An alert that counted across servers does not name one.
    countAcross: alert.client_id ? "server" : "all",
    hold: holdFromMeta(storedMeta(check.trigger_meta_condition)),
    kind: text(check.rule_kind) as AlertPolicyRuleKind,
    source,
    when,
  };
  return checkWords(logic);
}

/** An alert stores its timing with one shared name for the length. */
function storedMeta(value: unknown): Parameters<typeof holdFromMeta>[0] {
  const meta = record(value);
  const seconds = Number(meta?.window_seconds);
  switch (meta?.kind) {
    case "sustained":
      return { kind: "sustained", seconds };
    case "elapsed_since_trigger":
      return { kind: "elapsed_since_trigger", seconds };
    case "count":
      return {
        confirmations: Number(meta.confirmations),
        kind: "count",
        within_seconds: seconds,
      };
    default:
      return null;
  }
}

/** What kind of data raised it, read from the data itself. */
export function alertDataSource(alert: FleetAlertRecord): DataSource | null {
  const data = record(record(alert.evidence)?.source);
  if (!data) return null;
  if (data.cpu || data.memory || data.disk || record(data.traffic)?.cycle) {
    return "telemetry.combined";
  }
  if (data.backup_request_id) return "backup.failure";
  if (data.job_id) {
    return data.status === "skipped" ? "job.capability" : "job.terminal";
  }
  if (data.plan || data.interface) {
    return "adapter" in data ? "tunnel.adapter" : "tunnel.traffic";
  }
  if (data.status === "revoked") return "agent.access";
  return text(data.status) ? "agent.status" : null;
}

/* What to look at next ------------------------------------------------------------------ */

export type AlertCause =
  | { id: string; kind: "backup" | "job" | "server" | "tunnel" }
  | null;

/** The object that has the problem, when the console has a page for it. */
export function alertCause(alert: FleetAlertRecord): AlertCause {
  const data = record(record(alert.evidence)?.source);
  switch (alert.target_kind) {
    case "agent":
    case "client":
      return alert.client_id ? { id: alert.client_id, kind: "server" } : null;
    case "tunnel": {
      const plan = text(record(data?.plan)?.id);
      return plan ? { id: plan, kind: "tunnel" } : null;
    }
    case "job":
      return { id: alert.target_id, kind: "job" };
    case "job_target":
      return { id: alert.target_id.split(":")[0], kind: "job" };
    case "backup_request":
      return { id: alert.target_id, kind: "backup" };
    default:
      return null;
  }
}

/* Reading stored data -------------------------------------------------------------------- */

export function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
