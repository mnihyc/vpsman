import { countsTogether, type CheckDraft } from "./ruleDraft";

/**
 * The values a check knows: in its condition, and in the message of its alert.
 * The control plane refuses every other name.
 */
export type NamedValue = { label: string; text: string };

const SOURCE_FIELDS: Record<string, readonly string[]> = {
  "agent.access": ["status"],
  "agent.status": ["status"],
  "backup.failure": ["status", "backup_request_id", "client_id"],
  "job.capability": [
    "reason",
    "hint",
    "command_type",
    "job_id",
    "status",
    "client_id",
  ],
  "job.terminal": ["status", "command_type", "job_id", "target_count"],
  "telemetry.combined": [
    "cpu.utilization_ratio",
    "cpu.load_1",
    "cpu.load_saturation",
    "memory.available_ratio",
    "disk.available_ratio",
    "traffic.cycle_percent",
    "traffic.cycle.total",
    "traffic.cycle.rx",
    "traffic.cycle.tx",
    "traffic.quota.total",
    "traffic.quota.rx",
    "traffic.quota.tx",
  ],
  "tunnel.adapter": ["adapter.success", "interface", "reason"],
  "tunnel.traffic": ["traffic.status", "interface", "reason"],
};

const LABELS: Record<string, string> = {
  "adapter.success": "Check succeeded, true or false",
  backup_request_id: "Backup ID",
  client_id: "Server ID",
  command_type: "Job type",
  "cpu.load_1": "CPU load",
  "cpu.load_saturation": "CPU load per core",
  "cpu.utilization_ratio": "CPU use, 0 to 1",
  "disk.available_ratio": "Free disk space, 0 to 1",
  hint: "Advice",
  interface: "Tunnel interface",
  job_id: "Job ID",
  "memory.available_ratio": "Free memory, 0 to 1",
  reason: "Reason",
  status: "State",
  target_count: "Number of servers",
  "traffic.cycle.rx": "Inbound traffic in bytes",
  "traffic.cycle.total": "Traffic in bytes",
  "traffic.cycle.tx": "Outbound traffic in bytes",
  "traffic.cycle_percent": "Quota used in percent",
  "traffic.quota.rx": "Inbound quota in bytes",
  "traffic.quota.total": "Quota in bytes",
  "traffic.quota.tx": "Outbound quota in bytes",
  "traffic.status": "Reading state",
};

const SUBJECT_LABELS: Record<string, string> = {
  "subject.display_name": "Server name",
  "subject.client_id": "Server ID",
  "subject.status": "Server state",
};

const RULE_LABELS: Record<string, string> = {
  "policy.name": "Rule name",
  "policy_rule.name": "Check name",
  "policy_rule.trigger_condition_expression": "Condition",
  "policy.id": "Rule ID",
  "policy_rule.id": "Check ID",
  "policy_rule.rule_version": "Check version",
  "policy_rule.rule_kind": "Check kind",
};

/** What a condition about this data can compare. */
export function conditionValues(source: string): NamedValue[] {
  const prefix = source === "telemetry.combined" ? "" : "evidence.";
  return (SOURCE_FIELDS[source] ?? []).map((field) => ({
    label: LABELS[field],
    text: `${prefix}${field}`,
  }));
}

type MessageCheck = Pick<CheckDraft, "countAcross" | "hold" | "source" | "when">;

/** The name of every {placeholder} the control plane accepts in this message. */
export function acceptedValues(check: MessageCheck): string[] {
  return [
    ...subjectFields(check),
    ...sourceFields(check).map((field) => `evidence.${field}`),
    ...Object.keys(RULE_LABELS),
  ];
}

/**
 * The placeholders worth offering. A measurement that some servers do not have
 * would stop the alert from being raised, so only those are listed that the
 * condition itself needs.
 */
export function offeredValues(check: MessageCheck): NamedValue[] {
  const measured = sourceFields(check).filter(
    (field) =>
      check.source !== "telemetry.combined" || check.when.includes(field),
  );
  return [
    ...subjectFields(check).map((field) => ({
      label: SUBJECT_LABELS[field],
      text: `{${field}}`,
    })),
    ...measured.map((field) => ({
      label: LABELS[field],
      text: `{evidence.${field}}`,
    })),
    ...Object.entries(RULE_LABELS)
      .slice(0, 3)
      .map(([field, label]) => ({ label, text: `{${field}}` })),
  ];
}

/** An alert counted for all servers together does not know "the" server. */
function subjectFields(check: MessageCheck): string[] {
  return counted(check) || check.source === "job.terminal"
    ? []
    : Object.keys(SUBJECT_LABELS);
}

function sourceFields(check: MessageCheck): string[] {
  return (SOURCE_FIELDS[check.source] ?? []).filter(
    (field) => !(counted(check) && field === "client_id"),
  );
}

function counted(check: MessageCheck): boolean {
  return check.hold.kind === "times" && countsTogether(check);
}
