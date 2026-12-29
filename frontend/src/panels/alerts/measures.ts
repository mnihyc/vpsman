import type { AlertPolicyRuleKind } from "../../types";

/**
 * What a check can watch, and where the control plane keeps the number behind
 * it: in the condition language and in the data stored with an alert.
 */

export type DataSource =
  | "agent.access"
  | "agent.status"
  | "backup.failure"
  | "job.capability"
  | "job.terminal"
  | "telemetry.combined"
  | "tunnel.adapter"
  | "tunnel.traffic";

export type NumberMeasureId =
  | "cpu"
  | "disk"
  | "load"
  | "load_per_core"
  | "memory"
  | "traffic_in"
  | "traffic_in_share"
  | "traffic_out"
  | "traffic_out_share"
  | "traffic_quota"
  | "traffic_total"
  | "traffic_total_share";

export type FixedMeasureId =
  | "access"
  | "backup"
  | "skipped"
  | "tunnel_check"
  | "tunnel_traffic";

export type MeasureId = FixedMeasureId | NumberMeasureId | "connection" | "job";

export type MeasureInput = "fixed" | "job" | "number" | "percent" | "size" | "states";

export type Measure = {
  category: string;
  group: "Jobs and backups" | "Server" | "Traffic" | "Tunnels";
  /** Only offered when a stored rule already uses it. */
  hidden?: boolean;
  id: MeasureId;
  input: MeasureInput;
  kind: AlertPolicyRuleKind;
  label: string;
  /** True when a high value is the problem. */
  rising?: boolean;
  source: DataSource;
};

export const MEASURES: readonly Measure[] = [
  metric("cpu", "CPU use", "Server", "percent", true),
  metric("memory", "Free memory", "Server", "percent", false),
  metric("disk", "Free disk space", "Server", "percent", false),
  metric("load_per_core", "CPU load per core", "Server", "number", true),
  metric("load", "CPU load", "Server", "number", true),
  {
    category: "agent_status",
    group: "Server",
    id: "connection",
    input: "states",
    kind: "state",
    label: "Connection",
    source: "agent.status",
  },
  {
    category: "agent_status",
    group: "Server",
    id: "access",
    input: "fixed",
    kind: "state",
    label: "Access revoked",
    source: "agent.access",
  },
  metric("traffic_quota", "Traffic quota used", "Traffic", "percent", true),
  metric("traffic_total", "Traffic this period", "Traffic", "size", true),
  metric("traffic_in", "Inbound traffic this period", "Traffic", "size", true),
  metric("traffic_out", "Outbound traffic this period", "Traffic", "size", true),
  {
    ...metric("traffic_total_share", "Total quota used", "Traffic", "percent", true),
    hidden: true,
  },
  {
    ...metric("traffic_in_share", "Inbound quota used", "Traffic", "percent", true),
    hidden: true,
  },
  {
    ...metric("traffic_out_share", "Outbound quota used", "Traffic", "percent", true),
    hidden: true,
  },
  {
    category: "network",
    group: "Tunnels",
    id: "tunnel_check",
    input: "fixed",
    kind: "state",
    label: "Tunnel check fails",
    source: "tunnel.adapter",
  },
  {
    category: "network",
    group: "Tunnels",
    id: "tunnel_traffic",
    input: "fixed",
    kind: "state",
    label: "Tunnel traffic cannot be measured",
    source: "tunnel.traffic",
  },
  {
    category: "job",
    group: "Jobs and backups",
    id: "job",
    input: "job",
    kind: "occurrence",
    label: "Job result",
    source: "job.terminal",
  },
  {
    category: "backup",
    group: "Jobs and backups",
    id: "backup",
    input: "fixed",
    kind: "occurrence",
    label: "Backup fails",
    source: "backup.failure",
  },
  {
    category: "capability_degraded",
    group: "Jobs and backups",
    id: "skipped",
    input: "fixed",
    kind: "occurrence",
    label: "Job skips a server",
    source: "job.capability",
  },
];

function metric(
  id: NumberMeasureId,
  label: string,
  group: "Server" | "Traffic",
  input: "number" | "percent" | "size",
  rising: boolean,
): Measure {
  return {
    category: group === "Traffic" ? "traffic" : "resource",
    group,
    id,
    input,
    kind: "metric",
    label,
    rising,
    source: "telemetry.combined",
  };
}

const MEASURE_BY_ID = new Map(MEASURES.map((measure) => [measure.id, measure]));

export function measureById(id: MeasureId): Measure {
  return MEASURE_BY_ID.get(id) as Measure;
}

/** Where a number lives in the metric language and in an alert's stored data. */
export const NUMBER_FIELDS: Record<
  NumberMeasureId,
  { field: string; quota?: string; shift: number }
> = {
  cpu: { field: "cpu.utilization_ratio", shift: 2 },
  disk: { field: "disk.available_ratio", shift: 2 },
  load: { field: "cpu.load_1", shift: 0 },
  load_per_core: { field: "cpu.load_saturation", shift: 0 },
  memory: { field: "memory.available_ratio", shift: 2 },
  traffic_in: { field: "traffic.cycle.rx", shift: 0 },
  traffic_in_share: {
    field: "traffic.cycle.rx",
    quota: "traffic.quota.rx",
    shift: 2,
  },
  traffic_out: { field: "traffic.cycle.tx", shift: 0 },
  traffic_out_share: {
    field: "traffic.cycle.tx",
    quota: "traffic.quota.tx",
    shift: 2,
  },
  traffic_quota: { field: "traffic.cycle_percent", shift: 0 },
  traffic_total: { field: "traffic.cycle.total", shift: 0 },
  traffic_total_share: {
    field: "traffic.cycle.total",
    quota: "traffic.quota.total",
    shift: 2,
  },
};

/* Values an alert keeps ----------------------------------------------------------------- */

/** Reads "cpu.utilization_ratio" from an alert's stored data. */
function storedNumber(data: unknown, path: string): number | null {
  let current: unknown = data;
  for (const segment of path.split(".")) {
    if (!current || typeof current !== "object") return null;
    current = (current as Record<string, unknown>)[segment];
  }
  return typeof current === "number" && Number.isFinite(current) ? current : null;
}

/** The measured value in the unit people read, for example 94 for a CPU ratio of 0.94. */
export function measuredValue(
  measure: NumberMeasureId,
  data: unknown,
): number | null {
  const { field, quota, shift } = NUMBER_FIELDS[measure];
  const value = storedNumber(data, field);
  if (value === null) return null;
  if (!quota) return value * 10 ** shift;
  const limit = storedNumber(data, quota);
  return limit ? (value / limit) * 100 : null;
}
