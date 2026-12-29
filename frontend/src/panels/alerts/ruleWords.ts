import type { FleetAlertPolicyRecord, FleetAlertRecord } from "../../types";
import { alertSeverityLabel, presentFleetAlert } from "../../alertPresentation";
import { alertRule } from "./alertSummary";
import { checkLine, limitWords, list, upperFirst } from "./checkWords";
import { measureById, MEASURES, type MeasureId } from "./measures";
import {
  checkFromRecord,
  checkMeasure,
  coversAllServers,
  type CheckDraft,
} from "./ruleDraft";
import { usesTraffic } from "./ruleProblems";

/** What a rule watches, in one line. Its sheet has every detail. */
export function ruleWatches(rule: FleetAlertPolicyRecord): string {
  const checks = rule.rules
    .filter((check) => check.enabled)
    .map(checkFromRecord);
  if (checks.length === 0) {
    return rule.rules.length === 1 ? "Its check is off" : "All checks are off";
  }
  if (checks.length === 1) return checkLine(checks[0]);
  const topics = [...new Set(checks.map(checkTopic))];
  return (
    severalLimits(checks) ??
    `${upperFirst(list(topics, "and"))} (${checks.length} checks)`
  );
}

/** "CPU use: 75% to 90% warning, at least 90% critical" */
function severalLimits(checks: readonly CheckDraft[]): string | null {
  const measure = checkMeasure(checks[0]);
  if (!measure) return null;
  const limits: string[] = [];
  for (const { choices, severity } of checks) {
    const { when } = choices;
    if (!when || when.measure !== measure || !("compare" in when)) return null;
    limits.push(
      `${limitWords(when)} ${alertSeverityLabel(severity).toLowerCase()}`,
    );
  }
  return `${measureById(measure).label}: ${limits.join(", ")}`;
}

const TOPICS: Record<MeasureId, string> = {
  access: "access",
  backup: "backups",
  connection: "connection",
  cpu: "CPU use",
  disk: "disk space",
  job: "jobs",
  load: "CPU load",
  load_per_core: "CPU load",
  memory: "memory",
  skipped: "skipped servers",
  traffic_in: "traffic",
  traffic_in_share: "traffic",
  traffic_out: "traffic",
  traffic_out_share: "traffic",
  traffic_quota: "traffic",
  traffic_total: "traffic",
  traffic_total_share: "traffic",
  tunnel_check: "tunnels",
  tunnel_traffic: "tunnels",
};

function checkTopic(check: CheckDraft): string {
  const measure = checkMeasure(check);
  if (measure) return TOPICS[measure];
  // A condition written as text still says where its data comes from.
  if (check.source === "telemetry.combined") {
    return usesTraffic(check) ? "traffic" : "resources";
  }
  const known = MEASURES.find(({ source }) => source === check.source);
  return known ? TOPICS[known.id] : check.source;
}

export function ruleServers(rule: FleetAlertPolicyRecord): string {
  const count = rule.matched_vps_count;
  const servers = `${count.toLocaleString("en")} ${count === 1 ? "server" : "servers"}`;
  return coversAllServers(rule.selector_expression) ? `All ${servers}` : servers;
}

/** Everything a search for a rule may look for. */
export function ruleSearchText(rule: FleetAlertPolicyRecord): string {
  return [
    rule.name,
    rule.notes,
    ...rule.rules.flatMap((check) => [
      check.name,
      check.trigger_condition_expression,
      checkLine(checkFromRecord(check)),
      check.title_template,
    ]),
  ]
    .filter(Boolean)
    .join(" ");
}

type Named = Pick<FleetAlertPolicyRecord, "name">;

/** Why rules could not be turned on or off, and how it works instead. */
export function switchRefused(
  enabled: boolean,
  chosen: readonly Named[],
  /** Those among them with open alerts. */
  busy: readonly Named[],
): { text: string; title: string } {
  const word = enabled ? "on" : "off";
  const why = "The control plane could not do it while";
  const names = busy.map(({ name }) => `"${name}"`);
  if (chosen.length === 1) {
    return {
      text: `${why} the rule has open alerts. Nothing was changed. Turn it ${word} in the editor instead.`,
      title: `Could not turn ${word} ${names[0]}`,
    };
  }
  return {
    text:
      busy.length === 1
        ? `${why} ${names[0]} has open alerts. Nothing was changed. Turn that one ${word} in the editor first.`
        : `${why} ${list(names, "and")} have open alerts. Nothing was changed. Turn these ${word} in their editors first.`,
    title: `Could not turn ${word} ${chosen.length} rules`,
  };
}

/** Open alerts per rule, from the loaded lists. */
export function openAlertsByRule(
  alerts: readonly FleetAlertRecord[],
): Map<string, FleetAlertRecord[]> {
  const byRule = new Map<string, FleetAlertRecord[]>();
  for (const alert of alerts) {
    const ruleId = alertRule(alert)?.ruleId;
    if (!ruleId || !presentFleetAlert(alert).current) continue;
    byRule.set(ruleId, [...(byRule.get(ruleId) ?? []), alert]);
  }
  return byRule;
}
