import type {
  AgentView,
  FleetAlertNotificationDeliveryRecord,
  FleetAlertPolicyRecord,
  FleetAlertRecord,
  JobTargetRecord,
  JsonValue,
  PolicyRuleRecord,
  WebhookRuleDeliveryRecord,
  WebhookRuleRecord,
} from "../../src/types";

/**
 * Alerts, rules and messages in the shape the control plane really stores
 * them, with recent times. Switched on with the mock option `realisticAlerts`.
 */

const ME = "99999999-aaaa-4bbb-8ccc-000000000001";
const NOW = Date.now();

export function minutesAgo(minutes: number): string {
  return new Date(NOW - minutes * 60_000).toISOString();
}

function uuid(kind: number, index: number): string {
  return `${String(kind).repeat(8)}-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

/* Rules -------------------------------------------------------------------------- */

type CheckInput = Partial<PolicyRuleRecord> &
  Pick<
    PolicyRuleRecord,
    "category" | "evidence_source" | "name" | "trigger_condition_expression"
  >;

/** Texts the control plane accepts for the data of each check. */
const DETAILS: Record<string, string> = {
  "agent.status": "{subject.display_name}: {evidence.status}",
  "backup.failure": "Backup {evidence.backup_request_id}: {evidence.status}",
  "job.capability": "{subject.display_name}: {evidence.reason}",
  "job.terminal": "Job {evidence.job_id}: {evidence.status}",
  "tunnel.adapter": "{subject.display_name}: {evidence.reason}",
  metric:
    "{subject.display_name}: {policy_rule.trigger_condition_expression}",
};

function rule(
  index: number,
  name: string,
  checks: CheckInput[],
  over: Partial<FleetAlertPolicyRecord> = {},
): FleetAlertPolicyRecord {
  const id = uuid(1, index);
  return {
    active_critical_count: 0,
    active_info_count: 0,
    active_warning_count: 0,
    created_at: minutesAgo(200_000),
    created_by: null,
    enabled: true,
    enabled_rule_count: checks.length,
    id,
    incomplete_vps_count: 0,
    last_evaluated_at: minutesAgo(1),
    matched_vps_count: 3,
    name,
    notes: null,
    rule_count: checks.length,
    rules: checks.map((check, order) => ({
      armed_after_evidence_seq: 42,
      armed_at: minutesAgo(200_000),
      correlation_mode: "natural_key",
      created_at: minutesAgo(200_000),
      detail_template: DETAILS[check.evidence_source] ?? DETAILS.metric,
      enabled: true,
      group_id: id,
      id: uuid(2, index * 100 + order),
      resolve_condition_expression: null,
      resolve_meta_condition: null,
      rule_kind: "metric",
      rule_version: 1,
      severity: "critical",
      sort_order: order,
      system_seed_key: null,
      title_template: "Resource policy threshold reached",
      traffic_selector: null,
      trigger_meta_condition: { kind: "sustained", seconds: 300 },
      updated_at: minutesAgo(200_000),
      ...check,
    })),
    selector_expression: "*",
    updated_at: minutesAgo(9_000),
    updated_by: null,
    ...over,
  };
}

const state = {
  resolve_meta_condition: { kind: "sustained", seconds: 60 },
  rule_kind: "state",
  trigger_meta_condition: { kind: "sustained", seconds: 120 },
} as const;
const once = {
  resolve_meta_condition: { kind: "elapsed_since_trigger", seconds: 604_800 },
  rule_kind: "occurrence",
  trigger_meta_condition: null,
} as const;
const HARD =
  "evidence.status in [canceled, rejected, failed, agent_timeout, control_timeout]";
const OTHER_JOBS =
  '!(evidence.command_type in ["*backup*", "*restore*", "*agent_update*"])';

export const realisticRules: FleetAlertPolicyRecord[] = [
  rule(
    1,
    "System operational evidence policies",
    [
      {
        ...state,
        category: "agent_status",
        evidence_source: "agent.status",
        name: "Agent offline",
        system_seed_key: "agent.offline",
        title_template: "Agent is not online",
        trigger_condition_expression: "evidence.status = offline",
      },
      {
        ...state,
        category: "agent_status",
        evidence_source: "agent.status",
        name: "Agent connectivity degraded",
        severity: "warning",
        system_seed_key: "agent.connectivity_degraded",
        title_template: "Agent is not online",
        trigger_condition_expression: "evidence.status in [disconnected, stale]",
      },
      {
        ...state,
        category: "network",
        evidence_source: "tunnel.adapter",
        name: "Tunnel adapter failure",
        system_seed_key: "tunnel.adapter_failure",
        title_template: "Tunnel adapter status failed",
        trigger_condition_expression: "evidence.adapter.success = false",
      },
      {
        ...once,
        category: "job",
        evidence_source: "job.terminal",
        name: "General job hard failure",
        system_seed_key: "job.general_hard_failure",
        title_template: "Job requires operator attention",
        trigger_condition_expression: `${HARD} && ${OTHER_JOBS}`,
      },
      {
        ...once,
        category: "backup",
        evidence_source: "backup.failure",
        name: "Backup request failure",
        system_seed_key: "backup.request_failure",
        title_template: "Backup request failed",
        trigger_condition_expression: "evidence.status = execution_failed",
      },
      {
        ...once,
        category: "capability_degraded",
        evidence_source: "job.capability",
        name: "Capability-degraded target",
        severity: "warning",
        system_seed_key: "job.capability_degraded",
        title_template:
          "Operation skipped because the agent lacks a required capability",
        trigger_condition_expression: "evidence.status = skipped",
      },
    ],
    {
      active_critical_count: 3,
      active_warning_count: 1,
      notes: "Built-in checks. Edit or turn them off as you like.",
    },
  ),
  rule(
    2,
    "Predefined CPU utilization",
    [
      {
        category: "resource",
        evidence_source: "telemetry.combined",
        name: "CPU utilization from 75% to 90%",
        severity: "warning",
        trigger_condition_expression:
          "cpu.utilization_ratio >= 0.75 && cpu.utilization_ratio < 0.90",
      },
      {
        category: "resource",
        evidence_source: "telemetry.combined",
        name: "CPU utilization at or above 90%",
        trigger_condition_expression: "cpu.utilization_ratio >= 0.90",
      },
    ],
    { active_critical_count: 1, selector_expression: "status:online" },
  ),
  rule(3, "Disk space", [
    {
      category: "resource",
      evidence_source: "telemetry.combined",
      name: "Less than 20% free",
      resolve_condition_expression: "disk.available_ratio > 0.25",
      resolve_meta_condition: { kind: "sustained", seconds: 120 },
      severity: "warning",
      title_template: "Disk almost full",
      trigger_condition_expression: "disk.available_ratio < 0.2",
    },
  ]),
  rule(
    4,
    "Traffic quota",
    [
      {
        category: "traffic",
        evidence_source: "telemetry.combined",
        name: "80% used",
        severity: "warning",
        title_template: "Traffic quota threshold reached",
        trigger_condition_expression: "traffic.cycle_percent >= 80",
      },
    ],
    { incomplete_vps_count: 1 },
  ),
  rule(
    5,
    "Database host",
    [
      {
        category: "resource",
        evidence_source: "telemetry.combined",
        name: "Busy",
        title_template: "Database host is busy",
        trigger_condition_expression:
          "cpu.load_saturation > 1.5 || memory.available_ratio < 0.05 # both hurt queries",
      },
    ],
    { matched_vps_count: 1, selector_expression: "tag:role:db && tag:env:prod" },
  ),
  rule(
    6,
    "Nightly jobs",
    [
      {
        ...once,
        category: "backup",
        correlation_mode: "subject",
        evidence_source: "backup.failure",
        name: "Repeated failures",
        trigger_condition_expression: "evidence.status = execution_failed",
        trigger_meta_condition: {
          confirmations: 3,
          kind: "count",
          within_seconds: 259_200,
        },
      },
    ],
    { enabled: false },
  ),
];

/* Alerts --------------------------------------------------------------------------- */

const metrics = (over: Record<string, JsonValue>): JsonValue => ({
  cpu: { load_1: 1.2, load_saturation: 0.4, utilization_ratio: 0.31 },
  disk: { available_ratio: 0.46 },
  memory: { available_ratio: 0.38 },
  traffic: {
    cycle: { rx: 210e9, total: 640e9, tx: 430e9 },
    cycle_percent: 32,
    quota: { rx: null, total: 2e12, tx: null },
  },
  ...over,
});

type AlertInput = {
  atStart?: JsonValue;
  check: [rule: number, check: number];
  clientId: string | null;
  index: number;
  lastSeen?: number;
  over?: Partial<FleetAlertRecord>;
  source: JsonValue;
  started: number;
  target: [kind: string, id: string];
};

function storedMeta(meta: PolicyRuleRecord["trigger_meta_condition"]): JsonValue {
  switch (meta?.kind) {
    case "sustained":
    case "elapsed_since_trigger":
      return { kind: meta.kind, window_seconds: meta.seconds };
    case "count":
      return {
        confirmations: meta.confirmations,
        kind: "count",
        window_seconds: meta.within_seconds,
      };
    default:
      return { kind: "immediate", window_seconds: 0 };
  }
}

function alert({
  atStart,
  check: [ruleIndex, checkIndex],
  clientId,
  index,
  lastSeen = 0.3,
  over = {},
  source,
  started,
  target: [target_kind, target_id],
}: AlertInput): FleetAlertRecord {
  const group = realisticRules[ruleIndex - 1];
  const check = group.rules[checkIndex];
  const subject: Record<string, string> = clientId
    ? { client_id: clientId, display_name: clientId }
    : {};
  const event = check.rule_kind === "occurrence";
  const seen = minutesAgo(event ? started : lastSeen);
  return {
    category: check.category,
    client_id: clientId,
    detail: clientId ? `${clientId} matched ${check.name}` : check.name,
    escalation_level: 0,
    evidence: {
      policy: { id: group.id, name: group.name },
      policy_rule: {
        id: check.id,
        name: check.name,
        resolve_condition_expression: check.resolve_condition_expression,
        resolve_meta_condition: storedMeta(check.resolve_meta_condition),
        rule_kind: check.rule_kind,
        rule_version: check.rule_version,
        system_seed_key: check.system_seed_key,
        trigger_condition_expression: check.trigger_condition_expression,
        trigger_meta_condition: storedMeta(check.trigger_meta_condition),
      },
      source,
      subject,
      trigger_evidence_snapshot: { source: atStart ?? source },
    },
    id: `policy-alert:${uuid(3, index)}`,
    lifecycle: {
      last_confirmed_at: seen,
      resolution_actor_id: null,
      resolution_note: null,
      resolution_reason: null,
      resolved_at: null,
      state: "persisting",
      trigger_generation: 1,
      triggered_at: minutesAgo(started),
    },
    muted_until_unix: null,
    observed_at: seen,
    operator_state: "open",
    record_kind: event ? "event" : "condition",
    severity: check.severity,
    state_actor_id: null,
    state_reason: null,
    state_revision: 0,
    state_updated_at: null,
    status: "policy_condition",
    target_id,
    target_kind,
    title: check.title_template,
    ...over,
  };
}

function handled(
  operator_state: string,
  minutes: number,
  state_reason: string,
  over: Partial<FleetAlertRecord> = {},
): Partial<FleetAlertRecord> {
  return {
    operator_state,
    state_actor_id: ME,
    state_reason,
    state_revision: 1,
    state_updated_at: minutesAgo(minutes),
    ...over,
  };
}

function ended(
  minutes: number,
  started: number,
  resolution_reason: string,
  over: Partial<FleetAlertRecord["lifecycle"]> = {},
): Partial<FleetAlertRecord> {
  return {
    lifecycle: {
      last_confirmed_at: minutesAgo(minutes + 1),
      resolution_actor_id: null,
      resolution_note: null,
      resolution_reason,
      resolved_at: minutesAgo(minutes),
      state: "resolved",
      trigger_generation: 1,
      triggered_at: minutesAgo(started),
      ...over,
    },
  };
}

export const realisticAlerts: FleetAlertRecord[] = [
  alert({
    atStart: metrics({ cpu: { load_1: 7.4, utilization_ratio: 0.918 } }),
    check: [2, 1],
    clientId: "agent-sfo-01",
    index: 1,
    source: metrics({ cpu: { load_1: 7.9, utilization_ratio: 0.943 } }),
    started: 12,
    target: ["client", "agent-sfo-01"],
  }),
  alert({
    check: [1, 0],
    clientId: "agent-fra-02",
    index: 2,
    source: { client_id: "agent-fra-02", status: "offline" },
    started: 3,
    target: ["agent", "agent-fra-02"],
  }),
  alert({
    check: [1, 2],
    clientId: "agent-fra-02",
    index: 3,
    source: {
      adapter: { reason: "exit 1", success: false },
      interface: "tun0",
      plan: { id: "fixture-tunnel-plan", interface: "tun0", name: "sfo-fra" },
      reason: "Adapter exited with status 1",
      status: "tunnel_adapter_failed",
    },
    started: 41,
    target: ["tunnel", "agent-fra-02:tun0"],
  }),
  alert({
    check: [5, 0],
    clientId: "agent-nyc-03",
    index: 4,
    over: {
      ...handled("escalated", 25, "panel escalation", { escalation_level: 1 }),
      detail: "Queries are slow while this lasts. Call the on-call DBA.",
    },
    source: metrics({
      cpu: { load_1: 14, load_saturation: 1.8, utilization_ratio: 0.97 },
      memory: { available_ratio: 0.041 },
    }),
    started: 66,
    target: ["client", "agent-nyc-03"],
  }),
  alert({
    check: [1, 3],
    clientId: null,
    index: 5,
    source: {
      command_type: "process_restart",
      job_id: "fixture-job-1",
      status: "agent_timeout",
      target_count: 3,
    },
    started: 190,
    target: ["job", "fixture-job-1"],
  }),
  alert({
    check: [1, 4],
    clientId: "agent-nyc-03",
    index: 6,
    over: handled("acknowledged", 300, "disk swap planned for tonight"),
    source: {
      backup_request_id: "fixture-backup-01",
      client_id: "agent-nyc-03",
      paths: ["/etc", "/srv/www", "/home"],
      status: "execution_failed",
    },
    started: 420,
    target: ["backup_request", "fixture-backup-01"],
  }),
  alert({
    check: [3, 0],
    clientId: "agent-sfo-01",
    index: 7,
    over: handled("muted", 60, "panel mute", {
      muted_until_unix: Math.floor(NOW / 1000) + 3 * 3_600,
    }),
    source: metrics({ disk: { available_ratio: 0.143 } }),
    started: 3_000,
    target: ["client", "agent-sfo-01"],
  }),
  alert({
    check: [4, 0],
    clientId: "agent-nyc-03",
    index: 8,
    lastSeen: 95,
    over: {
      lifecycle: {
        last_confirmed_at: minutesAgo(95),
        resolution_actor_id: null,
        resolution_note: null,
        resolution_reason: null,
        resolved_at: null,
        state: "unknown",
        trigger_generation: 1,
        triggered_at: minutesAgo(700),
      },
    },
    source: metrics({ traffic: { cycle: { total: 1.63e12 }, cycle_percent: 81.5 } }),
    started: 700,
    target: ["client", "agent-nyc-03"],
  }),
];

export const realisticAlertHistory: FleetAlertRecord[] = [
  ...realisticAlerts,
  alert({
    check: [2, 1],
    clientId: "agent-nyc-03",
    index: 20,
    over: ended(260, 284, "condition_recovered"),
    source: metrics({ cpu: { load_1: 6, utilization_ratio: 0.93 } }),
    started: 284,
    target: ["client", "agent-nyc-03"],
  }),
  alert({
    check: [1, 3],
    clientId: null,
    index: 21,
    over: ended(1_300, 1_500, "operator_resolved", {
      resolution_actor_id: ME,
      resolution_note: "Two servers had no space left, freed and run again",
    }),
    source: {
      command_type: "package_update_apply",
      job_id: "fixture-job-2",
      status: "failed",
      target_count: 40,
    },
    started: 1_500,
    target: ["job", "fixture-job-2"],
  }),
  alert({
    check: [1, 0],
    clientId: "agent-sfo-01",
    index: 22,
    over: ended(2_900, 2_910, "recovery_expression_matched"),
    source: { client_id: "agent-sfo-01", status: "offline" },
    started: 2_910,
    target: ["agent", "agent-sfo-01"],
  }),
  alert({
    check: [3, 0],
    clientId: "agent-fra-02",
    index: 23,
    over: ended(4_000, 9_000, "policy_changed"),
    source: metrics({ disk: { available_ratio: 0.17 } }),
    started: 9_000,
    target: ["client", "agent-fra-02"],
  }),
  alert({
    check: [1, 5],
    clientId: "agent-nyc-03",
    index: 24,
    over: ended(6_000, 16_080, "policy_time_elapsed"),
    source: {
      command_type: "package_update_apply",
      hint: "Run the installer as root to install packages",
      job_id: "fixture-job-3",
      reason: "privilege_required",
      status: "skipped",
    },
    started: 16_080,
    target: ["job_target", "fixture-job-3:agent-nyc-03"],
  }),
];

/** How the job behind an alert went on each of its servers. */
export const realisticJobTargets: Record<string, JobTargetRecord[]> = {
  "fixture-job-1": [
    ["agent-fra-02", "agent_timeout"] as const,
    ["agent-nyc-03", "agent_timeout"] as const,
    ["agent-sfo-01", "completed"] as const,
  ].map(([client_id, status]) => ({
    client_id,
    completed_at: minutesAgo(190),
    display_name: null,
    exit_code: status === "completed" ? 0 : null,
    job_id: "fixture-job-1",
    started_at: minutesAgo(200),
    status,
  })),
};

/* Webhooks and messages ----------------------------------------------------------------- */

function webhook(
  index: number,
  name: string,
  expression: string,
  over: Partial<WebhookRuleRecord> = {},
): WebhookRuleRecord {
  return {
    actor_id: ME,
    body_template: "[if alert.triggered]{alert.title}[endif]",
    cooldown_secs: 0,
    created_at: minutesAgo(90_000),
    enabled: true,
    expression,
    id: uuid(4, index),
    name,
    notes: null,
    signing_secret_set: true,
    target: `https://hooks.example.net/vpsman/${index}`,
    updated_at: minutesAgo(9_000),
    ...over,
  };
}

export const realisticWebhooks: WebhookRuleRecord[] = [
  webhook(1, "Ops channel", "alert.triggered || alert.resolved"),
  webhook(2, "Pager", "alert.triggered && alert.severity:critical && tag:role:db"),
  webhook(3, "Job reports", 'event.kind = "job.status"', {
    enabled: false,
    signing_secret_set: false,
  }),
  webhook(
    4,
    "Traffic guard",
    'alert.triggered && alert.category:traffic && !(policy.name = "Traffic quota")',
  ),
];

function sent(
  index: number,
  alertIndex: number,
  edge: "resolved" | "triggered",
  minutes: number,
  over: Partial<WebhookRuleDeliveryRecord> = {},
): WebhookRuleDeliveryRecord {
  const about = realisticAlertHistory.find(
    (candidate) => candidate.id === `policy-alert:${uuid(3, alertIndex)}`,
  ) as FleetAlertRecord;
  const target = realisticWebhooks[0];
  return {
    actor_id: ME,
    attempt_count: 1,
    cooldown_until_unix: 0,
    created_at: minutesAgo(minutes),
    dedupe_key: `webhook-rule:${index}`,
    delivered_at: minutesAgo(minutes),
    error: null,
    event_id: `fleet-alert:${uuid(3, alertIndex)}:${edge}`,
    event_kind: `alert.${edge}`,
    id: uuid(5, index),
    last_attempt_at: minutesAgo(minutes),
    matched_vps: about.client_id
      ? [{ id: about.client_id } as AgentView]
      : [],
    message: `${about.title}\n${about.detail}`,
    next_attempt_at: null,
    payload: {
      alert: {
        category: about.category,
        id: about.id,
        severity: about.severity,
        title: about.title,
      },
      event: { kind: `alert.${edge}` },
      schema: "vpsman.webhook_rule.delivery.v1",
    },
    rule_id: target.id,
    rule_name: target.name,
    status: "delivered",
    target: target.target,
    ...over,
  };
}

export const realisticWebhookDeliveries: WebhookRuleDeliveryRecord[] = [
  sent(1, 1, "triggered", 12),
  sent(2, 2, "triggered", 3, {
    attempt_count: 2,
    delivered_at: null,
    error: "webhook returned non-success status 502",
    next_attempt_at: new Date(NOW + 4 * 60_000).toISOString(),
    status: "failed",
  }),
  sent(3, 3, "triggered", 41, {
    attempt_count: 4,
    delivered_at: null,
    error: "webhook delivery timed out: deadline has elapsed",
    status: "permanently_failed",
  }),
  sent(4, 20, "resolved", 260),
  sent(5, 20, "triggered", 284),
  sent(6, 4, "triggered", 66, {
    delivered_at: null,
    error: "client_suspended",
    status: "canceled_disabled",
  }),
];

export const realisticNotifications: FleetAlertNotificationDeliveryRecord[] = [
  {
    actor_id: ME,
    alert_category: "resource",
    alert_id: realisticAlerts[3].id,
    alert_severity: "critical",
    attempt_count: 1,
    channel_id: "fcfcfcfc-1111-4111-8111-111111111111",
    channel_name: "edge-webhook-channel",
    cooldown_until_unix: 0,
    created_at: minutesAgo(24),
    dedupe_key: "fleet-alert-notification:1",
    delivered_at: minutesAgo(24),
    delivery_kind: "webhook",
    error: null,
    id: uuid(6, 1),
    last_attempt_at: minutesAgo(24),
    next_attempt_at: null,
    payload: {
      alert: realisticAlerts[3] as unknown as JsonValue,
      schema: "vpsman.fleet_alert.notification.v1",
    },
    status: "delivered",
    target: "https://hooks.example/vpsman/fleet",
  },
];
