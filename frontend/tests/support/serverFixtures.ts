import type {
  AgentView,
  MonitoringCardView,
  TelemetryRollupRecord,
  TrafficAccountingRecord,
} from "../../src/types";

type Measured = {
  connections: number;
  cores: number;
  cpu: number;
  diskRatio: number;
  diskTotal: number;
  load: number;
  memoryRatio: number;
  memoryTotal: number;
  network: number;
  trafficConfigured: boolean;
  trafficRatio: number | null;
  trafficRaw: number;
  unlimitedTraffic: boolean;
};

/** A server with next to nothing to do, and no traffic to count. */
const IDLE: Measured = {
  connections: 1,
  cores: 1,
  cpu: 0.1,
  diskRatio: 0.1,
  diskTotal: 100,
  load: 0.1,
  memoryRatio: 0.1,
  memoryTotal: 100,
  network: 10,
  trafficConfigured: false,
  trafficRatio: null,
  trafficRaw: 0,
  unlimitedTraffic: false,
};

/** The card of a server that reported exactly these values. */
export function measuredCard(
  agent: AgentView,
  observedAt: string,
  values: Measured = IDLE,
): MonitoringCardView {
  const resources: TelemetryRollupRecord = {
    bucket_secs: 60,
    bucket_start: observedAt,
    client_id: agent.id,
    connections_observed_at: observedAt,
    connections_sample_count: 1,
    cpu_cores_max: values.cores,
    cpu_load_1_avg: values.load,
    cpu_load_1_max: values.load,
    cpu_load_5_avg: values.load,
    cpu_load_5_max: values.load,
    cpu_load_15_avg: values.load,
    cpu_load_15_max: values.load,
    cpu_usage_avg: values.cpu,
    cpu_usage_sample_count: 1,
    disk_available_bytes_avg: values.diskTotal * (1 - values.diskRatio),
    disk_available_bytes_min: values.diskTotal * (1 - values.diskRatio),
    disk_sample_count: 1,
    disk_total_bytes_max: values.diskTotal,
    disk_used_ratio_avg: values.diskRatio,
    disk_used_ratio_max: values.diskRatio,
    latest_observed_at: observedAt,
    memory_available_bytes_avg: values.memoryTotal * (1 - values.memoryRatio),
    memory_available_bytes_min: values.memoryTotal * (1 - values.memoryRatio),
    memory_total_bytes_max: values.memoryTotal,
    memory_used_ratio_avg: values.memoryRatio,
    memory_used_ratio_max: values.memoryRatio,
    sample_count: 1,
    swap_available_bytes_avg: null,
    swap_available_bytes_min: null,
    swap_sample_count: 0,
    swap_total_bytes_max: null,
    swap_used_ratio_avg: null,
    swap_used_ratio_max: null,
    tcp_sockets_latest: Math.max(0, values.connections - 1),
    udp_sockets_latest: Math.min(1, values.connections),
    updated_at: observedAt,
  };
  const sample = new Date(observedAt);
  const month = sample.getUTCMonth() - (sample.getUTCDate() < 14 ? 1 : 0);
  const reset = (index: number) =>
    new Date(Date.UTC(sample.getUTCFullYear(), index, 14)).toISOString();
  const traffic: TrafficAccountingRecord = {
    client_id: agent.id,
    counter_epochs_seen: values.trafficConfigured ? 1 : 0,
    cycle_end: values.trafficConfigured ? reset(month + 1) : null,
    cycle_percent: values.trafficRatio,
    cycle_start: values.trafficConfigured ? reset(month) : null,
    diagnostic_rx_bytes: Math.floor(values.trafficRaw / 2),
    diagnostic_total_bytes: values.trafficRaw,
    diagnostic_tx_bytes: Math.ceil(values.trafficRaw / 2),
    incomplete_reasons: [],
    last_sample_at: values.trafficConfigured ? observedAt : null,
    latest_rx_bytes: Math.floor(values.trafficRaw / 2),
    latest_total_bytes: values.trafficRaw,
    latest_tx_bytes: Math.ceil(values.trafficRaw / 2),
    quota_rx_bytes: null,
    quota_total_bytes: values.trafficConfigured
      ? values.unlimitedTraffic
        ? -1
        : 1_000
      : null,
    quota_tx_bytes: null,
    reset_day: values.trafficConfigured ? 14 : null,
    reset_hour: values.trafficConfigured ? 0 : null,
    rx_bytes: Math.floor(values.trafficRaw / 2),
    selector_breakdown: [],
    selector_hash: values.trafficConfigured ? "fixture-selector" : "",
    selectors: values.trafficConfigured ? ["eth0"] : [],
    state: values.trafficConfigured ? "ok" : "unconfigured",
    total_bytes: values.trafficRaw,
    tx_bytes: Math.ceil(values.trafficRaw / 2),
    updated_at: observedAt,
  };
  return {
    billing: null,
    client: agent,
    network: [
      {
        bucket_secs: 60,
        bucket_start: observedAt,
        client_id: agent.id,
        interface: "eth0",
        rx_bps_avg: values.network / 2,
        rx_bytes_avg: 0,
        rx_bytes_delta: 0,
        sample_count: 1,
        tx_bps_avg: values.network / 2,
        tx_bytes_avg: 0,
        tx_bytes_delta: 0,
        updated_at: observedAt,
      },
    ],
    network_history: [],
    network_rate_expected: true,
    port_speed: null,
    primary_ping: null,
    primary_ping_history: [],
    product_name: null,
    resource_history: [],
    resources,
    system_information: null,
    traffic,
  };
}

/** Any number of servers: some offline, some silent, some with limited rights. */
export function manyServers(count: number): AgentView[] {
  const rootCapabilities = {
    can_apply_process_limits: true,
    can_attempt_privileged_ops: true,
    can_manage_runtime_tunnels: true,
    effective_uid: 0,
    privilege_mode: "root",
    unprivileged_hint: null,
  };
  const unprivilegedCapabilities = {
    can_apply_process_limits: false,
    can_attempt_privileged_ops: true,
    can_manage_runtime_tunnels: false,
    effective_uid: 1000,
    privilege_mode: "unprivileged",
    unprivileged_hint: "fixture unprivileged VPS",
  };
  return Array.from({ length: count }, (_, index) => {
    const number = index + 1;
    const region = ["US", "DE", "SG", "JP", "NL"][index % 5];
    const provider = ["alpha", "beta", "gamma", "delta"][index % 4];
    const status =
      index % 17 === 0 ? "offline" : index % 11 === 0 ? "stale" : "online";
    return {
      capabilities:
        index % 9 === 0 ? unprivilegedCapabilities : rootCapabilities,
      display_name: `fleet-${String(number).padStart(3, "0")}-${region.toLowerCase()}`,
      id: `fixture-agent-${String(number).padStart(3, "0")}`,
      last_ip: status === "offline" ? null : `198.51.100.${(number % 220) + 1}`,
      registration_ip: `192.0.2.${(number % 220) + 1}`,
      status,
      tags: [
        `country:${region}`,
        `provider:${provider}`,
        index % 2 === 0 ? "role:edge" : "role:worker",
      ],
    } as AgentView;
  });
}
