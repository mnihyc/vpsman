import type { Page } from "@playwright/test";
import type { ClientKeyRevocationView } from "../../src/typesAccess";
import { createHash } from "node:crypto";
import {
  realisticAlertHistory,
  realisticAlerts,
  realisticJobTargets,
  realisticNotifications,
  realisticRules,
  realisticWebhookDeliveries,
  realisticWebhooks,
} from "./alertFixtures";
import {
  configurationPresets,
  configurationSources,
  networkAdapterDefinitions,
} from "./configurationSourceFixtures";
import {
  fileTransferSourceArtifacts,
  fileTransfers,
  terminalSessions,
} from "./jobSessionFixtures";
import { suiteConfigKeys } from "./suiteConfigFixtures";
import {
  runtimeConfigDefaults,
  runtimeFieldSchema,
  runtimeTunnelForcedFields,
} from "./runtimeConfigFixtures";
import { installStoredFilesMock } from "./storedFilesMock";
import { installTransferJobApiMock } from "./transferJobMock";
import { JOB_COMMAND_TYPE_BY_OPERATION_TYPE } from "../../src/generated/protocolContracts";
import { NETWORK_OBSERVATION_FIELDS } from "../../src/networkEvidence";
import type {
  AuditLogRecord,
  BackupPolicyRecord,
  BackupRequestRecord,
  CommandTemplateRecord,
  ConfigurationBehavior,
  ConfigurationPresetRecord,
  FleetAlertNotificationChannelRecord,
  HostPackageUpdatePlanRecord,
  HostServiceInventoryRecord,
  HostStorageInventoryRecord,
  JobHistoryRecord,
  JobRolloutRecord,
  JobTargetRecord,
  MigrationLinkRecord,
  MonitoringCardView,
  NetworkAdapterDefinitionRecord,
  NetworkAdapterPreviewResponse,
  OperatorAuthEventRecord,
  OperatorSessionRecord,
  GatewaySessionRecord,
  RestorePlanRecord,
  ScheduleRecord,
  TagMutationResponse,
  TagView,
  TrafficAccountingRecord,
  VpsRuleValueRecord,
} from "../../src/types";

export { sha256Hex } from "./backupArtifactFixture";

type FixtureJobOutput = {
  client_id: string;
  created_at?: string;
  data_base64?: string;
  done?: boolean;
  exit_code?: number | null;
  job_id?: string;
  seq?: number;
  stream: string;
};

const statusOutput = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64");

const systemSeries = (
  metric: string,
  label: string,
  unit: string,
  values: number[],
) => ({
  label,
  metric,
  points: values.map((value, index) => ({
    avg_value: value,
    bucket_start: `2026-06-05T20:${String(20 + index * 10).padStart(2, "0")}:00Z`,
    latest_value: value,
    max_value: value,
    sample_count: 1,
  })),
  unit,
});

const summary = {
  never: 0,
  offline: 0,
  online: 0,
  suspended: 0,
  revoked: 0,
  running_jobs: 3,
  stale: 1,
  total: 3,
  unknown: 2,
  warnings: 3,
};

const dashboardOverview = {
  available_filters: {
    countries: [
      {
        count: 2,
        kind: "country",
        label: "country:US",
        query: "country:US",
        value: "US",
      },
      {
        count: 1,
        kind: "country",
        label: "country:DE",
        query: "country:DE",
        value: "DE",
      },
    ],
    group_by_options: [
      {
        description: "Provider, country, and custom tags together",
        label: "Labels",
        value: "labels",
      },
      {
        description: "Non-provider and non-country tags",
        label: "Custom tags",
        value: "tags",
      },
      {
        description: "country:* tag distribution",
        label: "Countries",
        value: "countries",
      },
      {
        description: "provider:* tag distribution",
        label: "Providers",
        value: "providers",
      },
      {
        description: "One group per VPS in the selected scope",
        label: "VPS clients",
        value: "clients",
      },
      {
        description: "Online, offline, and stale client states",
        label: "Status",
        value: "status",
      },
      {
        description: "Time buckets across the selected range",
        label: "Date buckets",
        value: "date",
      },
    ],
    providers: [
      {
        count: 1,
        kind: "provider",
        label: "provider:alpha",
        query: "provider:alpha",
        value: "alpha",
      },
    ],
    tags: [
      { count: 1, kind: "tag", label: "bgp", query: "tag:bgp", value: "bgp" },
      {
        count: 1,
        kind: "tag",
        label: "routing",
        query: "tag:routing",
        value: "routing",
      },
    ],
    windows: [
      { label: "Realtime · last 15 minutes", seconds: 900, value: "15m" },
      { label: "1 hour", seconds: 3600, value: "1h" },
      { label: "8 hours", seconds: 28800, value: "8h" },
      { label: "1 day", seconds: 86400, value: "1d" },
      { label: "7 days", seconds: 604800, value: "7d" },
      { label: "30 days", seconds: 2592000, value: "30d" },
      { label: "90 days", seconds: 7776000, value: "90d" },
      { label: "180 days", seconds: 15552000, value: "180d" },
      { label: "1 year", seconds: 31536000, value: "1y" },
      { label: "All", seconds: 0, value: "all" },
    ],
  },
  drilldowns: [
    {
      label: "Open fleet instances",
      query: null,
      subpage: "instances",
      view: "Fleet",
    },
    {
      label: "Review active alerts",
      query: null,
      subpage: "alerts",
      view: "Fleet",
    },
    {
      label: "Inspect network evidence",
      query: null,
      subpage: "evidence",
      view: "Network",
    },
  ],
  generated_at: "2026-06-05T20:44:58Z",
  group_by: "labels",
  label_clusters: [
    {
      counts_truncated: false,
      offline: 0,
      online: 1,
      revoked: 0,
      drilldown: {
        label: "Open matching VPS",
        query: "country:US",
        subpage: "instances",
        view: "Fleet",
      },
      kind: "country",
      label: "country:US",
      query: "country:US",
      running_jobs: 1,
      rx_bps: 4200,
      stale: 1,
      total: 2,
      tx_bps: 6400,
      warnings: 2,
    },
    {
      counts_truncated: false,
      offline: 0,
      online: 1,
      revoked: 0,
      drilldown: {
        label: "Open matching VPS",
        query: "country:DE",
        subpage: "instances",
        view: "Fleet",
      },
      kind: "country",
      label: "country:DE",
      query: "country:DE",
      running_jobs: 2,
      rx_bps: 8738,
      stale: 0,
      total: 1,
      tx_bps: 17476,
      warnings: 1,
    },
    {
      counts_truncated: false,
      offline: 0,
      online: 1,
      revoked: 0,
      drilldown: {
        label: "Open matching VPS",
        query: "provider:alpha",
        subpage: "instances",
        view: "Fleet",
      },
      kind: "provider",
      label: "provider:alpha",
      query: "provider:alpha",
      running_jobs: 1,
      rx_bps: 4200,
      stale: 0,
      total: 1,
      tx_bps: 6400,
      warnings: 1,
    },
    {
      counts_truncated: false,
      offline: 0,
      online: 2,
      revoked: 0,
      drilldown: {
        label: "Open matching VPS",
        query: null,
        subpage: "instances",
        view: "Fleet",
      },
      kind: "all",
      label: "All VPS",
      query: null,
      running_jobs: 3,
      rx_bps: 12938,
      stale: 1,
      total: 3,
      tx_bps: 23876,
      warnings: 3,
    },
  ],
  network: {
    points: [
      {
        bucket_start: "2026-06-05T20:15:00Z",
        rx_bps: 5800,
        tx_bps: 7800,
      },
      {
        bucket_start: "2026-06-05T20:25:00Z",
        rx_bps: 9200,
        tx_bps: 14800,
      },
      {
        bucket_start: "2026-06-05T20:35:00Z",
        rx_bps: 12938,
        tx_bps: 23876,
      },
    ],
    rx_bps: 12938,
    traffic_points: [
      {
        bucket_start: "2026-06-05T20:15:00Z",
        rx_bytes: 160_000_000,
        tx_bytes: 280_000_000,
      },
      {
        bucket_start: "2026-06-05T20:25:00Z",
        rx_bytes: 260_000_000,
        tx_bytes: 410_000_000,
      },
      {
        bucket_start: "2026-06-05T20:35:00Z",
        rx_bytes: 348_000_000,
        tx_bytes: 724_000_000,
      },
    ],
    top_clients: [
      {
        client_id: "agent-fra-02",
        drilldown: {
          label: "Open VPS details",
          query: "id:agent-fra-02",
          subpage: "instances",
          view: "Fleet",
        },
        interfaces: ["eth0", "tun0"],
        label: "core-fra-02",
        rx_bps: 8738,
        tx_bps: 17476,
      },
      {
        client_id: "agent-sfo-01",
        drilldown: {
          label: "Open VPS details",
          query: "id:agent-sfo-01",
          subpage: "instances",
          view: "Fleet",
        },
        interfaces: ["eth0"],
        label: "edge-sfo-01",
        rx_bps: 4200,
        tx_bps: 6400,
      },
    ],
    traffic_series: [
      {
        client_id: "agent-fra-02",
        drilldown: {
          label: "Open VPS details",
          query: "id:agent-fra-02",
          subpage: "instances",
          view: "Fleet",
        },
        interfaces: ["eth0", "tun0"],
        label: "core-fra-02",
        points: [
          {
            bucket_start: "2026-06-05T20:15:00Z",
            rx_bytes: 110_000_000,
            tx_bytes: 190_000_000,
          },
          {
            bucket_start: "2026-06-05T20:25:00Z",
            rx_bytes: 180_000_000,
            tx_bytes: 310_000_000,
          },
          {
            bucket_start: "2026-06-05T20:35:00Z",
            rx_bytes: 258_000_000,
            tx_bytes: 524_000_000,
          },
        ],
        rx_bytes: 548_000_000,
        tx_bytes: 1_024_000_000,
      },
      {
        client_id: "agent-sfo-01",
        drilldown: {
          label: "Open VPS details",
          query: "id:agent-sfo-01",
          subpage: "instances",
          view: "Fleet",
        },
        interfaces: ["eth0"],
        label: "edge-sfo-01",
        points: [
          {
            bucket_start: "2026-06-05T20:15:00Z",
            rx_bytes: 50_000_000,
            tx_bytes: 90_000_000,
          },
          {
            bucket_start: "2026-06-05T20:25:00Z",
            rx_bytes: 80_000_000,
            tx_bytes: 100_000_000,
          },
          {
            bucket_start: "2026-06-05T20:35:00Z",
            rx_bytes: 90_000_000,
            tx_bytes: 200_000_000,
          },
        ],
        rx_bytes: 220_000_000,
        tx_bytes: 390_000_000,
      },
    ],
    traffic_top_clients: [
      {
        client_id: "agent-fra-02",
        drilldown: {
          label: "Open VPS details",
          query: "id:agent-fra-02",
          subpage: "instances",
          view: "Fleet",
        },
        interfaces: ["eth0", "tun0"],
        label: "core-fra-02",
        rx_bytes: 548_000_000,
        tx_bytes: 1_024_000_000,
      },
      {
        client_id: "agent-sfo-01",
        drilldown: {
          label: "Open VPS details",
          query: "id:agent-sfo-01",
          subpage: "instances",
          view: "Fleet",
        },
        interfaces: ["eth0"],
        label: "edge-sfo-01",
        rx_bytes: 220_000_000,
        tx_bytes: 390_000_000,
      },
    ],
    tx_bps: 23876,
  },
  operations: {
    active_alerts: 3,
    alerts_truncated: false,
    backup_completed: 1,
    backup_failed: 0,
    backup_pending: 1,
    backups_truncated: false,
    critical_alerts: 1,
    degraded_agents: [
      {
        client_id: "agent-nyc-03",
        drilldown: {
          label: "Open VPS details",
          query: "id:agent-nyc-03",
          subpage: "instances",
          view: "Fleet",
        },
        label: "backup-nyc-03",
        status: "stale",
        tags: ["country:US"],
      },
    ],
    recent_alerts: [
      {
        category: "network",
        client_id: "agent-fra-02",
        client_label: "core-fra-02",
        drilldown: {
          label: "Open core-fra-02",
          query: "id:agent-fra-02",
          subpage: "alerts",
          view: "Fleet",
        },
        id: "fleet-alert-network-agent-fra-02-tun0",
        observed_at: "2026-06-05T20:35:00Z",
        severity: "critical",
        title: "Tunnel adapter status failed",
      },
      {
        category: "agent_status",
        client_id: "agent-nyc-03",
        client_label: "backup-nyc-03",
        drilldown: {
          label: "Open backup-nyc-03",
          query: "id:agent-nyc-03",
          subpage: "alerts",
          view: "Fleet",
        },
        id: "fleet-alert-agent-agent-nyc-03-stale",
        observed_at: "2026-06-05T20:25:00Z",
        severity: "warning",
        title: "Agent is not online",
      },
    ],
    running_jobs: 3,
    running_jobs_truncated: false,
    stale_agents: 1,
    warning_alerts: 2,
  },
  resources: {
    cpu_load_avg: 0.74,
    cpu_load_max: 1.91,
    disk_free_ratio: 0.58,
    memory_used_ratio: 0.63,
    sampled_clients: 2,
  },
  resource_curve: {
    excluded_clients: 0,
    latest_sample_at: "2026-06-05T20:35:00Z",
    metric: "cpu_load",
    sampled_clients: 3,
    series: [
      {
        client_id: "agent-fra-02",
        critical_threshold: null,
        current: 1.42,
        drilldown: {
          label: "Open VPS details",
          query: "id:agent-fra-02",
          subpage: "instances",
          view: "Fleet",
        },
        label: "core-fra-02",
        peak: 1.91,
        points: [
          { bucket_start: "2026-06-05T20:15:00Z", value: 0.92 },
          { bucket_start: "2026-06-05T20:25:00Z", value: 1.18 },
          { bucket_start: "2026-06-05T20:35:00Z", value: 1.42 },
        ],
        threshold_direction: "above",
        warning_threshold: null,
      },
      {
        client_id: "agent-sfo-01",
        critical_threshold: null,
        current: 0.71,
        drilldown: {
          label: "Open VPS details",
          query: "id:agent-sfo-01",
          subpage: "instances",
          view: "Fleet",
        },
        label: "edge-sfo-01",
        peak: 1.08,
        points: [
          { bucket_start: "2026-06-05T20:15:00Z", value: 0.61 },
          { bucket_start: "2026-06-05T20:25:00Z", value: 0.88 },
          { bucket_start: "2026-06-05T20:35:00Z", value: 0.71 },
        ],
        threshold_direction: "above",
        warning_threshold: null,
      },
      {
        client_id: "agent-nyc-03",
        critical_threshold: null,
        current: 0.34,
        drilldown: {
          label: "Open VPS details",
          query: "id:agent-nyc-03",
          subpage: "instances",
          view: "Fleet",
        },
        label: "backup-nyc-03",
        peak: 0.65,
        points: [
          { bucket_start: "2026-06-05T20:15:00Z", value: 0.24 },
          { bucket_start: "2026-06-05T20:25:00Z", value: 0.55 },
          { bucket_start: "2026-06-05T20:35:00Z", value: 0.34 },
        ],
        threshold_direction: "above",
        warning_threshold: null,
      },
    ],
    top_limit: 8,
  },
  scope: {
    kind: "all",
    label: "All VPS",
    matched_clients: 3,
    query: null,
    value: null,
  },
  summary: {
    offline: 0,
    online: 2,
    revoked: 0,
    running_jobs: 3,
    running_jobs_truncated: false,
    stale: 1,
    total: 3,
    warnings: 3,
    warnings_truncated: false,
  },
  time_range: {
    end_at: "2026-06-05T20:44:58Z",
    end_unix: 1780692298,
    mode: "window",
    start_at: "2026-06-04T20:44:58Z",
    start_unix: 1780605898,
    window: "1d",
  },
  window: "1d",
};

const systemDashboard = {
  bucket_secs: 60,
  effective_points: 240,
  effective_resolution_secs: 60,
  requested_step_secs: 60,
  capacity: {
    agent_offline_timeout_secs: 300,
    api_db_pool: 32,
    dispatch_ack_secs: 30,
    dispatcher_batch: 128,
    dispatcher_in_flight: 64,
    gateway_telemetry_in_flight: 8,
    event_post_secs: 15,
    internal_http_read_secs: 15,
    worker_db_pool: 8,
    schedule_job_max_timeout_secs: 30,
  },
  current: {
    cancellations: {
      acked: 1,
      awaiting_ack: 0,
      requested: 1,
      sent: 1,
    },
    db_pool: {
      idle_connections: 18,
      in_use_connections: 6,
      max_connections: 32,
      open_connections: 24,
    },
    dispatch: {
      active_jobs: 2,
      queued_jobs: 1,
      queue_depth: 4,
      retried_targets: 2,
      running_jobs: 1,
      total_dispatch_attempts: 42,
    },
    gateway_events: {
      active_queues: 3,
      critical_failures: 0,
      current_queue_depth: 0,
      delivered_events: 928,
      refused_outputs: 0,
      output_history: {capacity:50,issues:[]},
      critical_failures_by_reason: {
        expired: 0,
        global_queue_full: 0,
        target_queue_full: 0,
      },
      dropped_by_kind: {
        command_output: 0,
        lifecycle: 0,
        other: 0,
        telemetry: 1,
        terminal_output: 0,
      },
      dropped_by_reason: {
        coalesced: 1,
        protocol_conflict: 0,
        expired: 0,
        global_queue_full: 0,
        target_queue_full: 0,
      },
      dropped_events: 1,
      expired_events: 0,
      oldest_event_age_secs: null,
      queued_events: 0,
      retained_output_truncated_events: 0,
      rejected_agent_connections: 0,
      retry_attempts: 2,
      status: "live",
      telemetry_admission_active: 5,
      telemetry_admission_limit: 8,
      telemetry_admission_waiting: 2,
      telemetry_dropped_events: 1,
    },
    targets: {
      active: 3,
      agent_lost_last_24h: 1,
      agent_timeout_last_24h: 1,
      canceled_last_24h: 1,
      control_timeout_last_24h: 1,
      deadline_expired_active: 0,
      dispatching: 1,
      queued: 1,
      running: 2,
    },
  },
  generated_at: "2026-06-05T20:44:58Z",
  notes: [],
  series: [
    systemSeries(
      "db_pool.in_use_connections",
      "DB in-use connections",
      "connections",
      [4, 5, 6],
    ),
    systemSeries(
      "db_pool.open_connections",
      "DB open connections",
      "connections",
      [20, 22, 24],
    ),
    systemSeries(
      "db_pool.idle_connections",
      "DB idle connections",
      "connections",
      [16, 17, 18],
    ),
    systemSeries(
      "db_pool.max_connections",
      "DB max connections",
      "connections",
      [32, 32, 32],
    ),
    systemSeries(
      "dispatch.queue_depth",
      "Dispatch queue depth",
      "targets",
      [1, 2, 4],
    ),
    systemSeries(
      "targets.dispatching",
      "Dispatching targets",
      "targets",
      [0, 1, 1],
    ),
    systemSeries("targets.running", "Running targets", "targets", [1, 2, 2]),
    systemSeries(
      "dispatch.retried_targets",
      "Retried targets",
      "targets",
      [0, 1, 2],
    ),
    systemSeries(
      "targets.deadline_expired_active",
      "Expired active targets",
      "targets",
      [0, 0, 0],
    ),
    systemSeries(
      "targets.control_timeout_last_24h",
      "Control timeouts",
      "targets",
      [0, 1, 1],
    ),
    systemSeries(
      "targets.agent_timeout_last_24h",
      "Agent timeouts",
      "targets",
      [0, 0, 1],
    ),
    systemSeries(
      "targets.agent_lost_last_24h",
      "Agent lost",
      "targets",
      [0, 0, 1],
    ),
    systemSeries(
      "targets.canceled_last_24h",
      "Canceled targets",
      "targets",
      [0, 1, 1],
    ),
    systemSeries(
      "gateway_events.queued_events",
      "Gateway queued events",
      "events",
      [2, 1, 0],
    ),
    systemSeries(
      "gateway_events.delivered_events",
      "Gateway delivered events",
      "events",
      [900, 918, 928],
    ),
    systemSeries(
      "gateway_events.retry_attempts",
      "Gateway retry attempts",
      "attempts",
      [0, 1, 2],
    ),
    systemSeries(
      "gateway_events.active_queues",
      "Gateway active queues",
      "queues",
      [2, 3, 3],
    ),
    systemSeries(
      "gateway_events.current_queue_depth",
      "Gateway queue depth",
      "events",
      [2, 1, 0],
    ),
    systemSeries(
      "gateway_events.oldest_event_age_secs",
      "Gateway oldest event age",
      "seconds",
      [0, 2, 0],
    ),
    systemSeries(
      "gateway_events.dropped_events",
      "Gateway dropped events",
      "events",
      [0, 0, 1],
    ),
    systemSeries(
      "gateway_events.telemetry_dropped_events",
      "Gateway telemetry drops",
      "events",
      [0, 0, 1],
    ),
    systemSeries(
      "gateway_events.expired_events",
      "Gateway expired events",
      "events",
      [0, 0, 0],
    ),
    systemSeries(
      "gateway_events.critical_failures",
      "Gateway critical failures",
      "events",
      [0, 0, 0],
    ),
    systemSeries(
      "gateway_events.dropped_by_kind.telemetry",
      "Gateway telemetry drops by kind",
      "events",
      [0, 0, 1],
    ),
    systemSeries(
      "gateway_events.dropped_by_reason.coalesced",
      "Gateway coalesced telemetry",
      "events",
      [0, 0, 1],
    ),
    systemSeries(
      "gateway_events.dropped_by_reason.target_queue_full",
      "Gateway target queue full drops",
      "events",
      [0, 0, 0],
    ),
    systemSeries(
      "gateway_events.retained_output_truncated_events",
      "Gateway retained output truncations",
      "events",
      [0, 0, 0],
    ),
    systemSeries(
      "gateway_events.rejected_agent_connections",
      "Gateway rejected agent connections",
      "connections",
      [0, 0, 0],
    ),
    systemSeries(
      "gateway_events.telemetry_admission_limit",
      "Gateway telemetry admission limit",
      "posts",
      [8, 8, 8],
    ),
    systemSeries(
      "gateway_events.telemetry_admission_active",
      "Gateway telemetry posts active",
      "posts",
      [2, 4, 5],
    ),
    systemSeries(
      "gateway_events.telemetry_admission_waiting",
      "Gateway telemetry posts waiting",
      "posts",
      [0, 1, 2],
    ),
    systemSeries(
      "cancellations.requested",
      "Cancel requested",
      "targets",
      [0, 1, 1],
    ),
    systemSeries("cancellations.sent", "Cancel sent", "targets", [0, 1, 1]),
    systemSeries("cancellations.acked", "Cancel acked", "targets", [0, 1, 1]),
    systemSeries(
      "cancellations.awaiting_ack",
      "Cancel awaiting ack",
      "targets",
      [0, 0, 0],
    ),
  ],
  window: "1d",
};

const suiteConfigToml = `version = 1

[api]
bind = "127.0.0.1:8080"
gateway_control_url = "unix:/var/lib/vpsman/gateway-control.sock"
job_output_artifact_min_bytes = 32768
require_registered_agent_updates = false

[gateway]
bind = "0.0.0.0:9443"
control_bind = "unix:/var/lib/vpsman/gateway-control.sock"
api_url = "http://api:8080"
gateway_id = "compose-gateway"
reconnect_grace_secs = 60

[network]
tunnel_ipv4_allocation_pool_cidr = ""
tunnel_ipv6_allocation_pool_cidr = ""

[worker]
tick_secs = 30
agent_offline_timeout_secs = 300
schedule_job_max_timeout_secs = 30

[capacity]
api_db_pool = 32
worker_db_pool = 8
dispatcher_batch = 128
dispatcher_in_flight = 64
gateway_telemetry_in_flight = 8

[storage]
backup_object_store_dir = "/var/lib/vpsman/objects/backups"

[timeout]
dispatch_ack_secs = 30
event_post_secs = 15
internal_http_read_secs = 15

[secrets]
internal_token_file = "/run/secrets/vpsman_internal_token"
gateway_private_key_file = "/run/secrets/vpsman_gateway_private_key_hex"
privilege_verifier_key_file = "/run/secrets/vpsman_privilege_verifier_key_hex"
`;

const suiteConfigRedacted = {
  api: {
    bind: "127.0.0.1:8080",
    gateway_control_url: "unix:/var/lib/vpsman/gateway-control.sock",
    job_output_artifact_min_bytes: 32768,
    require_registered_agent_updates: false,
  },
  capacity: {
    api_db_pool: 32,
    dispatcher_batch: 128,
    dispatcher_in_flight: 64,
    gateway_telemetry_in_flight: 8,
    worker_db_pool: 8,
  },
  gateway: {
    api_url: "http://api:8080",
    bind: "0.0.0.0:9443",
    control_bind: "unix:/var/lib/vpsman/gateway-control.sock",
    gateway_id: "compose-gateway",
    reconnect_grace_secs: 60,
  },
  network: {
    tunnel_ipv4_allocation_pool_cidr: "",
    tunnel_ipv6_allocation_pool_cidr: "",
  },
  secrets: {
    gateway_private_key_file: "/run/secrets/vpsman_gateway_private_key_hex",
    internal_token_file: "/run/secrets/vpsman_internal_token",
    privilege_verifier_key_file:
      "/run/secrets/vpsman_privilege_verifier_key_hex",
  },
  version: 1,
};

/** `SuiteConfig::validation_report` in `crates/common/src/config/suite_config.rs`. */
const suiteConfigValidation = {
  hot_reload_fields: [
    "capacity.dispatcher_batch",
    "capacity.dispatcher_in_flight",
    "timeout.dispatch_ack_secs",
    "timeout.event_post_secs",
    "timeout.internal_http_read_secs",
    "timeout.control_deadline_grace_secs",
    "gateway.reconnect_grace_secs",
    "gateway.command_output_event_ttl_secs",
    "timeout.max_job_timeout_secs",
    "api.job_output_artifact_min_bytes",
    "api.artifact_max_bytes",
    "api.require_registered_agent_updates",
    "api.trusted_proxy_cidrs",
    "api.operator_auth_*",
    "worker.schedule_job_max_timeout_secs",
    "worker.tick_secs",
    "worker.agent_offline_timeout_secs",
    "worker.notification_*",
    "worker.webhook_rule_*",
    "worker.backup_policy_prune_*",
    "worker.require_registered_agent_updates",
    "network.tunnel_*_allocation_pool_cidr",
  ],
  restart_required_fields: [
    "api.bind",
    "api.gateway_control_url",
    "gateway.bind",
    "gateway.control_bind",
    "gateway.api_url",
    "gateway.gateway_id",
    "gateway.expect_client_public_key_hex",
    "gateway.spool_dir",
    "gateway.spool_ram_max_bytes",
    "gateway.spool_disk_max_bytes",
    "gateway.spool_shutdown_flush_secs",
    "database.postgres_url",
    "database.migrations_dir",
    "secrets.*",
    "storage.backup_object_store_dir",
    "storage.object_endpoint",
    "storage.object_bucket",
    "storage.object_region",
    "storage.object_create_bucket",
    "capacity.api_db_pool",
    "capacity.worker_db_pool",
    "capacity.gateway_telemetry_in_flight",
    "worker.once",
    "timeout.internal_http_connect_secs",
    "timeout.internal_http_write_secs",
  ],
  valid: true,
  version: 1,
};

const operatorPreferences = {
  byte_unit_display_mode: "decimal",
  bulk_output_compare_mode: "binary",
  dashboard_curve_exclusions: [],
  dashboard_network_top_limit: 8,
  dashboard_resource_top_limit: 8,
  fleet_location_display_mode: "country_only",
  gateway_endpoints: "primary=gw.example.com:9443=10",
  gateway_server_public_key_hex:
    "1111111111111111111111111111111111111111111111111111111111111111",
  language: "en",
  review_prompt_mode: "inline",
  show_country_flags: true,
  sidebar_subpanel_default: "active",
  timezone: null,
  vps_name_display_mode: "name_id_suffix",
};

const rootCapabilities = {
  can_apply_process_limits: true,
  can_attempt_privileged_ops: true,
  can_manage_runtime_tunnels: true,
  effective_uid: 0,
  privilege_mode: "root",
  port_forwarding: {
    schema_version: 3,
    supported_modes: ["dnat", "redirect", "custom_adapter"],
    nft_version: "nftables v1.1.3",
    reason: null,
    status: "supported",
  },
  unprivileged_hint: null,
};

const unprivilegedCapabilities = {
  can_apply_process_limits: false,
  can_attempt_privileged_ops: true,
  can_manage_runtime_tunnels: false,
  effective_uid: 1000,
  privilege_mode: "unprivileged",
  port_forwarding: {
    schema_version: 3,
    supported_modes: ["custom_adapter"],
    nft_version: "nftables v1.0.9",
    reason: "Agent lacks CAP_NET_ADMIN in the host network namespace",
    status: "insufficient_privilege",
  },
  unprivileged_hint:
    "agent is not running as root; root-only network, update, restore, and limit operations may report ineffective or require forced best-effort mode",
};

export const agents = [
  {
    agent_version: "0.5.44",
    capabilities: rootCapabilities,
    display_name: "edge-sfo-01",
    id: "agent-sfo-01",
    last_ip: "198.51.100.10",
    registration_ip: "198.51.100.9",
    status: "online",
    tags: ["country:US", "provider:alpha", "role:edge"],
  },
  {
    agent_version: "0.5.44",
    capabilities: rootCapabilities,
    display_name: "core-fra-02",
    id: "agent-fra-02",
    last_ip: "203.0.113.20",
    registration_ip: "203.0.113.19",
    status: "online",
    tags: ["bgp", "routing", "country:DE"],
  },
  {
    agent_version: "0.5.44",
    capabilities: unprivilegedCapabilities,
    display_name: "backup-nyc-03",
    id: "agent-nyc-03",
    last_ip: null,
    registration_ip: "192.0.2.30",
    status: "stale",
    tags: ["country:US"],
  },
];

const portForwardRules = [
  {
    mode: "dnat",
    address_family: "ipv4",
    adapter_definition_id: null,
    adapter_definition_name: null,
    agent_desired_hash: "a".repeat(64),
    client_id: "agent-sfo-01",
    created_at: "2026-06-02T09:00:00Z",
    deleted_at: null,
    desired_hash: "a".repeat(64),
    desired_status: "enabled",
    enabled: true,
    forwarding_enabled: true,
    forgotten_at: null,
    id: "4f000000-0000-4000-8000-000000000001",
    mappings: [
      { incoming: { end: 80, start: 80 }, target: { end: 8080, start: 8080 } },
      {
        incoming: { end: 443, start: 443 },
        target: { end: 8443, start: 8443 },
      },
    ],
    masquerade: true,
    name: "Public web ingress",
    nat_matches: 12_482,
    nft_version: "nftables v1.1.3",
    observed_hash: "b".repeat(64),
    protocol: "both",
    removal_confirmed_at: null,
    revision: 3,
    runtime_error: null,
    runtime_error_code: null,
    runtime_observed_unix: 1_780_386_360,
    runtime_status: "applied",
    target_hostname: "app.internal",
    target_ip: "10.20.0.15",
    updated_at: "2026-06-02T10:00:00Z",
  },
  {
    agent_desired_hash: "a".repeat(64),
    client_id: "agent-fra-02",
    created_at: "2026-06-02T09:10:00Z",
    deleted_at: null,
    desired_hash: "a".repeat(64),
    desired_status: "enabled",
    enabled: true,
    forwarding_enabled: false,
    forgotten_at: null,
    id: "4f000000-0000-4000-8000-000000000002",
    mappings: [
      {
        incoming: { end: 10_010, start: 10_000 },
        target: { end: 20_010, start: 20_000 },
      },
    ],
    masquerade: false,
    name: "IPv6 service range",
    mode: "dnat",
    address_family: "ipv6",
    adapter_definition_id: null,
    adapter_definition_name: null,
    nat_matches: 392,
    nft_version: "nftables v1.1.3",
    observed_hash: "c".repeat(64),
    protocol: "tcp",
    removal_confirmed_at: null,
    revision: 2,
    runtime_error: null,
    runtime_error_code: null,
    runtime_observed_unix: 1_780_386_300,
    runtime_status: "applied_warning",
    target_hostname: null,
    target_ip: "2001:db8:20::15",
    updated_at: "2026-06-02T09:58:00Z",
  },
  {
    agent_desired_hash: null,
    client_id: "agent-nyc-03",
    created_at: "2026-06-02T09:20:00Z",
    deleted_at: null,
    desired_hash: null,
    desired_status: "disabled",
    enabled: false,
    forwarding_enabled: null,
    forgotten_at: null,
    id: "4f000000-0000-4000-8000-000000000003",
    mappings: [
      { incoming: { end: 2222, start: 2222 }, target: { end: 22, start: 22 } },
    ],
    masquerade: true,
    name: "Staged SSH alternate",
    mode: "dnat",
    address_family: "ipv4",
    adapter_definition_id: null,
    adapter_definition_name: null,
    nat_matches: 0,
    nft_version: "nftables v1.0.9",
    observed_hash: null,
    protocol: "tcp",
    removal_confirmed_at: null,
    revision: 1,
    runtime_error: null,
    runtime_error_code: null,
    runtime_observed_unix: null,
    runtime_status: "disabled",
    target_hostname: null,
    target_ip: "10.30.0.8",
    updated_at: "2026-06-02T09:20:00Z",
  },
  {
    agent_desired_hash: "d".repeat(64),
    client_id: "agent-fra-02",
    created_at: "2026-06-01T14:00:00Z",
    deleted_at: "2026-06-02T09:55:00Z",
    desired_hash: "a".repeat(64),
    desired_status: "removal_pending",
    enabled: false,
    forwarding_enabled: true,
    forgotten_at: null,
    id: "4f000000-0000-4000-8000-000000000004",
    mappings: [
      { incoming: { end: 53, start: 53 }, target: { end: 53, start: 53 } },
    ],
    masquerade: true,
    name: "Retired DNS relay",
    mode: "dnat",
    address_family: "ipv4",
    adapter_definition_id: null,
    adapter_definition_name: null,
    nat_matches: 81,
    nft_version: "nftables v1.1.3",
    observed_hash: "e".repeat(64),
    protocol: "udp",
    removal_confirmed_at: null,
    revision: 5,
    runtime_error: null,
    runtime_error_code: null,
    runtime_observed_unix: 1_780_386_240,
    runtime_status: "removal_pending",
    target_hostname: null,
    target_ip: "10.20.0.53",
    updated_at: "2026-06-02T09:55:00Z",
  },
];

const fleetAlerts = [
  {
    category: "network",
    client_id: "agent-fra-02",
    detail: "adapter exited",
    evidence: { interface: "tun0" },
    id: "fleet-alert-network-agent-fra-02-tun0",
    lifecycle: {
      last_confirmed_at: "2026-05-31T10:02:00Z",
      resolution_actor_id: null,
      resolution_note: null,
      resolution_reason: null,
      resolved_at: null,
      state: "triggered",
      trigger_generation: 1,
      triggered_at: "2026-05-31T10:02:00Z",
    },
    observed_at: "2026-05-31T10:02:00Z",
    operator_state: "open",
    record_kind: "condition",
    severity: "critical",
    muted_until_unix: null,
    escalation_level: 0,
    state_actor_id: null,
    state_reason: null,
    state_revision: 0,
    state_updated_at: null,
    status: "tunnel_adapter_degraded",
    target_id: "agent-fra-02:tun0",
    target_kind: "tunnel",
    title: "Tunnel adapter status failed",
  },
  {
    category: "network",
    client_id: "agent-fra-02",
    detail: "Current tunnel traffic evidence is unavailable or incomplete",
    evidence: { endpoint_id: "fixture-tunnel-endpoint-01" },
    id: "fleet-alert-network-traffic-unknown",
    lifecycle: {
      last_confirmed_at: "2026-05-31T09:57:00Z",
      resolution_actor_id: null,
      resolution_note: null,
      resolution_reason: null,
      resolved_at: null,
      state: "unknown",
      trigger_generation: 1,
      triggered_at: "2026-05-31T09:55:00Z",
    },
    observed_at: "2026-05-31T10:03:00Z",
    operator_state: "open",
    record_kind: "condition",
    severity: "warning",
    muted_until_unix: null,
    escalation_level: 0,
    state_actor_id: null,
    state_reason: null,
    state_revision: 0,
    state_updated_at: null,
    status: "tunnel_traffic_degraded",
    target_id: "fixture-tunnel-endpoint-01",
    target_kind: "tunnel",
    title: "Tunnel traffic evidence unavailable",
  },
  {
    category: "agent_status",
    client_id: "agent-nyc-03",
    detail: "backup-nyc-03 currently reports stale",
    evidence: { privilege_mode: "unprivileged" },
    id: "fleet-alert-agent-agent-nyc-03-stale",
    lifecycle: {
      last_confirmed_at: "2026-05-31T10:02:00Z",
      resolution_actor_id: null,
      resolution_note: null,
      resolution_reason: null,
      resolved_at: null,
      state: "persisting",
      trigger_generation: 1,
      triggered_at: "2026-05-31T09:50:00Z",
    },
    observed_at: "2026-05-31T10:02:00Z",
    operator_state: "open",
    record_kind: "condition",
    severity: "warning",
    muted_until_unix: null,
    escalation_level: 0,
    state_actor_id: null,
    state_reason: null,
    state_revision: 0,
    state_updated_at: null,
    status: "stale",
    target_id: "agent-nyc-03",
    target_kind: "agent",
    title: "Agent is not online",
  },
  {
    category: "agent_status",
    client_id: "agent-sfo-01",
    detail: "Agent access has been revoked",
    evidence: { condition_identity: "access" },
    id: "fleet-alert-agent-access-revoked",
    lifecycle: {
      last_confirmed_at: "2026-06-02T09:58:00Z",
      resolution_actor_id: null,
      resolution_note: null,
      resolution_reason: null,
      resolved_at: null,
      state: "triggered",
      trigger_generation: 1,
      triggered_at: "2026-06-02T09:58:00Z",
    },
    observed_at: "2026-06-02T09:58:00Z",
    operator_state: "acknowledged",
    record_kind: "condition",
    severity: "critical",
    muted_until_unix: null,
    escalation_level: 0,
    state_actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
    state_reason: "access owner reviewing",
    state_revision: 1,
    state_updated_at: "2026-06-02T09:59:00Z",
    status: "revoked",
    target_id: "agent-sfo-01",
    target_kind: "agent",
    title: "Agent access revoked",
  },
  {
    category: "backup",
    client_id: "agent-sfo-01",
    detail: "backup request fixture-backup-01 is execution_failed",
    evidence: { include_config: true, paths: ["/etc"] },
    id: "fleet-alert-backup-agent-sfo-01",
    lifecycle: {
      last_confirmed_at: "2026-06-02T10:00:00Z",
      resolution_actor_id: null,
      resolution_note: null,
      resolution_reason: null,
      resolved_at: null,
      state: "persisting",
      trigger_generation: 1,
      triggered_at: "2026-06-02T10:00:00Z",
    },
    observed_at: "2026-06-02T10:00:00Z",
    operator_state: "acknowledged",
    record_kind: "event",
    severity: "warning",
    muted_until_unix: null,
    escalation_level: 0,
    state_actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
    state_reason: "fixture acknowledgement",
    state_revision: 1,
    state_updated_at: "2026-06-02T10:00:10Z",
    status: "execution_failed",
    target_id: "fixture-backup-01",
    target_kind: "backup_request",
    title: "Backup request failed",
  },
  {
    category: "traffic",
    client_id: "agent-sfo-01",
    detail:
      "edge-sfo-01 matched traffic.cycle.total >= traffic.quota.total * 0.8",
    // The shape the control plane stores with an alert of a rule.
    evidence: {
      confirmation_evidence: [],
      policy: {
        id: "fbfbfbfb-1111-4111-8111-111111111111",
        name: "edge-resource-policy",
      },
      policy_rule: {
        id: "fbfbfbfb-2222-4111-8111-111111111111",
        name: "80% total quota",
        resolve_condition_expression: null,
        resolve_meta_condition: { kind: "immediate", window_seconds: 0 },
        rule_kind: "metric",
        rule_version: 1,
        system_seed_key: null,
        trigger_condition_expression:
          "traffic.cycle.total >= traffic.quota.total * 0.8",
        trigger_meta_condition: { kind: "immediate", window_seconds: 0 },
      },
      source: {
        traffic: {
          cycle: {
            rx: 1_210_000_000_000,
            total: 2_410_000_000_000,
            tx: 1_200_000_000_000,
          },
          cycle_percent: 80.33,
          quota: { rx: null, total: 3_000_000_000_000, tx: null },
        },
      },
    },
    escalation_level: 0,
    id: "policy-alert:policy-alert-fixture-01",
    lifecycle: {
      last_confirmed_at: "2026-06-23T07:33:00Z",
      resolution_actor_id: null,
      resolution_note: null,
      resolution_reason: null,
      resolved_at: null,
      state: "persisting",
      trigger_generation: 2,
      triggered_at: "2026-06-23T07:31:00Z",
    },
    muted_until_unix: null,
    observed_at: "2026-06-23T07:31:00Z",
    operator_state: "open",
    record_kind: "condition",
    severity: "warning",
    state_actor_id: null,
    state_reason: null,
    state_revision: 0,
    state_updated_at: null,
    status: "policy_condition",
    target_id: "agent-sfo-01:policy-alert-fixture-01",
    target_kind: "policy_rule",
    title: "Traffic quota threshold reached",
  },
  {
    category: "resource",
    client_id: "agent-fra-02",
    detail: "The latest CPU utilization evidence is incomplete",
    evidence: {
      lifecycle: {
        last_confirmed_at: "2026-06-23T07:33:00Z",
        resolution_reason: null,
        resolved_at: null,
        state: "unknown",
      },
      policy: { name: "edge-resource-policy" },
      rule: {
        trigger_condition_expression: "cpu.utilization_ratio >= 0.75",
      },
    },
    escalation_level: 0,
    id: "policy-alert:policy-alert-fixture-unknown",
    lifecycle: {
      last_confirmed_at: "2026-06-23T07:33:00Z",
      resolution_actor_id: null,
      resolution_note: null,
      resolution_reason: null,
      resolved_at: null,
      state: "unknown",
      trigger_generation: 1,
      triggered_at: "2026-06-23T07:30:00Z",
    },
    muted_until_unix: null,
    observed_at: "2026-06-23T07:34:00Z",
    operator_state: "open",
    record_kind: "condition",
    severity: "critical",
    state_actor_id: null,
    state_reason: null,
    state_revision: 0,
    state_updated_at: null,
    status: "policy_condition",
    target_id: "fbfbfbfb-2222-4111-8111-111111111111",
    target_kind: "policy_rule",
    title: "CPU utilization evidence unavailable",
  },
  {
    category: "agent_update",
    client_id: "agent-sfo-01",
    detail: "Agent update job reached control_timeout",
    evidence: { command_type: "agent_update" },
    escalation_level: 0,
    id: "fleet-alert-agent-update-timeout",
    lifecycle: {
      last_confirmed_at: "2026-06-02T09:51:00Z",
      resolution_actor_id: null,
      resolution_note: null,
      resolution_reason: null,
      resolved_at: null,
      state: "triggered",
      trigger_generation: 1,
      triggered_at: "2026-06-02T09:51:00Z",
    },
    muted_until_unix: null,
    observed_at: "2026-06-02T09:51:00Z",
    operator_state: "acknowledged",
    record_kind: "event",
    severity: "warning",
    state_actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
    state_reason: "update owner reviewing",
    state_revision: 1,
    state_updated_at: "2026-06-02T09:52:00Z",
    status: "control_timeout",
    target_id: "fixture-update-job-01",
    target_kind: "job",
    title: "Agent update timed out",
  },
  {
    category: "job",
    client_id: "agent-fra-02",
    detail: "Terminal job reached partial_success",
    evidence: { command_type: "shell" },
    escalation_level: 0,
    id: "fleet-alert-job-partial-success",
    lifecycle: {
      last_confirmed_at: "2026-06-02T09:48:00Z",
      resolution_actor_id: null,
      resolution_note: null,
      resolution_reason: null,
      resolved_at: null,
      state: "persisting",
      trigger_generation: 1,
      triggered_at: "2026-06-02T09:47:00Z",
    },
    muted_until_unix: 1_900_000_000,
    observed_at: "2026-06-02T09:48:00Z",
    operator_state: "muted",
    record_kind: "event",
    severity: "info",
    state_actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
    state_reason: "maintenance window",
    state_revision: 1,
    state_updated_at: "2026-06-02T09:49:00Z",
    status: "partial_success",
    target_id: "fixture-terminal-job-01",
    target_kind: "job",
    title: "Terminal job partially succeeded",
  },
  {
    category: "capability_degraded",
    client_id: "agent-nyc-03",
    detail: "Target skipped because the required capability is unavailable",
    evidence: { hint: "unlock privileged mode", reason: "privilege_required" },
    escalation_level: 0,
    id: "fleet-alert-capability-skipped",
    lifecycle: {
      last_confirmed_at: "2026-06-02T09:45:00Z",
      resolution_actor_id: null,
      resolution_note: null,
      resolution_reason: null,
      resolved_at: null,
      state: "triggered",
      trigger_generation: 1,
      triggered_at: "2026-06-02T09:45:00Z",
    },
    muted_until_unix: null,
    observed_at: "2026-06-02T09:45:00Z",
    operator_state: "acknowledged",
    record_kind: "event",
    severity: "warning",
    state_actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
    state_reason: "capability owner reviewing",
    state_revision: 1,
    state_updated_at: "2026-06-02T09:46:00Z",
    status: "privilege_required",
    target_id: "fixture-capability-target-01",
    target_kind: "job_target",
    title: "Job target skipped",
  },
];

const fleetAlertHistory = [
  ...fleetAlerts,
  {
    ...fleetAlerts[0],
    id: "fleet-alert-network-recovered",
    lifecycle: {
      last_confirmed_at: "2026-05-30T09:40:00Z",
      resolution_actor_id: null,
      resolution_note: null,
      resolution_reason: "condition_recovered",
      resolved_at: "2026-05-30T09:45:00Z",
      state: "resolved",
      trigger_generation: 1,
      triggered_at: "2026-05-30T09:35:00Z",
    },
    observed_at: "2026-05-30T09:45:00Z",
    title: "Tunnel adapter recovered",
  },
  {
    ...fleetAlerts[1],
    id: "fleet-alert-network-traffic-recovered",
    lifecycle: {
      last_confirmed_at: "2026-05-29T07:45:00Z",
      resolution_actor_id: null,
      resolution_note: null,
      resolution_reason: "condition_recovered",
      resolved_at: "2026-05-29T07:50:00Z",
      state: "resolved",
      trigger_generation: 1,
      triggered_at: "2026-05-29T07:40:00Z",
    },
    observed_at: "2026-05-29T07:50:00Z",
    title: "Tunnel traffic recovered",
  },
  {
    ...fleetAlerts[4],
    id: "fleet-alert-backup-operator-resolved",
    lifecycle: {
      last_confirmed_at: "2026-05-29T08:10:00Z",
      resolution_actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
      resolution_note: "Failure reviewed; a replacement backup completed.",
      resolution_reason: "operator_resolved",
      resolved_at: "2026-05-29T08:20:00Z",
      state: "resolved",
      trigger_generation: 1,
      triggered_at: "2026-05-29T08:00:00Z",
    },
    observed_at: "2026-05-29T08:20:00Z",
    title: "Backup incident resolved",
  },
];

const fleetAlertStates = [
  {
    actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
    alert_id: "fleet-alert-backup-agent-sfo-01",
    created_at: "2026-06-02T10:00:10Z",
    escalation_level: 0,
    muted_until_unix: null,
    reason: "fixture acknowledgement",
    revision: 1,
    state: "acknowledged",
    updated_at: "2026-06-02T10:00:10Z",
  },
];

const fleetAlertPolicies = [
  {
    active_critical_count: 0,
    active_info_count: 0,
    active_warning_count: 1,
    created_at: "2026-06-02T10:00:00Z",
    created_by: "99999999-aaaa-4bbb-8ccc-000000000001",
    enabled: true,
    id: "fbfbfbfb-1111-4111-8111-111111111111",
    enabled_rule_count: 1,
    incomplete_vps_count: 0,
    last_evaluated_at: "2026-06-02T10:01:00Z",
    matched_vps_count: 1,
    name: "edge-resource-policy",
    notes: "Fixture policy group for edge traffic and resource alerts.",
    rule_count: 1,
    rules: [
      {
        armed_after_evidence_seq: 42,
        armed_at: "2026-06-02T10:00:00Z",
        category: "traffic",
        correlation_mode: "natural_key",
        created_at: "2026-06-02T10:00:00Z",
        detail_template:
          "{subject.display_name} matched {policy_rule.trigger_condition_expression}",
        enabled: true,
        evidence_source: "telemetry.combined",
        group_id: "fbfbfbfb-1111-4111-8111-111111111111",
        id: "fbfbfbfb-2222-4111-8111-111111111111",
        name: "80% total quota",
        resolve_condition_expression: null,
        resolve_meta_condition: null,
        rule_kind: "metric",
        rule_version: 1,
        severity: "warning",
        sort_order: 0,
        system_seed_key: null,
        title_template: "Traffic quota threshold reached",
        traffic_selector: null,
        trigger_condition_expression:
          "traffic.cycle.total >= traffic.quota.total * 0.8",
        trigger_meta_condition: null,
        updated_at: "2026-06-02T10:00:00Z",
      },
    ],
    selector_expression: "tag:role:edge",
    updated_at: "2026-06-02T10:00:00Z",
    updated_by: "99999999-aaaa-4bbb-8ccc-000000000001",
  },
  {
    active_critical_count: 0,
    active_info_count: 0,
    active_warning_count: 0,
    created_at: "2026-06-02T09:00:00Z",
    created_by: null,
    enabled: true,
    id: "abababab-1111-4111-8111-111111111111",
    enabled_rule_count: 1,
    incomplete_vps_count: 0,
    last_evaluated_at: "2026-06-02T10:01:00Z",
    matched_vps_count: 2,
    name: "Default agent connectivity",
    notes: "Enabled system policy with anti-flap confirmation.",
    rule_count: 1,
    rules: [
      {
        armed_after_evidence_seq: 40,
        armed_at: "2026-06-02T09:00:00Z",
        category: "agent_status",
        correlation_mode: "natural_key",
        created_at: "2026-06-02T09:00:00Z",
        detail_template:
          "{subject.display_name} currently reports {evidence.status}",
        enabled: true,
        evidence_source: "agent.status",
        group_id: "abababab-1111-4111-8111-111111111111",
        id: "abababab-2222-4111-8111-111111111111",
        name: "Agent offline",
        resolve_condition_expression: "evidence.status = online",
        resolve_meta_condition: { kind: "sustained", seconds: 60 },
        rule_kind: "state",
        rule_version: 1,
        severity: "critical",
        sort_order: 0,
        system_seed_key: "default.agent.offline",
        title_template: "Agent is not online",
        traffic_selector: null,
        trigger_condition_expression: "evidence.status = offline",
        trigger_meta_condition: { kind: "sustained", seconds: 120 },
        updated_at: "2026-06-02T09:00:00Z",
      },
    ],
    selector_expression: "*",
    updated_at: "2026-06-02T09:00:00Z",
    updated_by: null,
  },
];

const vpsRuleValues: VpsRuleValueRecord[] = [
  {
    client_id: "agent-sfo-01",
    key: "product.name",
    parsed_display: "LN.V2.HKGv3",
    source_id: null,
    source_kind: "operator",
    state: "ok",
    updated_at: "2026-06-02T10:00:00Z",
    updated_by: "fixture-admin",
    validation_errors: [],
    value_json: { display: "LN.V2.HKGv3", name: "LN.V2.HKGv3" },
    value_raw: "LN.V2.HKGv3",
  },
  {
    client_id: "agent-sfo-01",
    key: "traffic.reset_day",
    parsed_display: "14 05:00 UTC",
    source_id: null,
    source_kind: "operator",
    state: "ok",
    updated_at: "2026-06-02T10:00:00Z",
    updated_by: "fixture-admin",
    validation_errors: [],
    value_json: { day: 14, hour: 5 },
    value_raw: "14 05:00",
  },
  {
    client_id: "agent-sfo-01",
    key: "traffic.quota.total",
    parsed_display: "3000000000000 bytes",
    source_id: null,
    source_kind: "operator",
    state: "ok",
    updated_at: "2026-06-02T10:00:00Z",
    updated_by: "fixture-admin",
    validation_errors: [],
    value_json: 3000000000000,
    value_raw: "3TB",
  },
  {
    client_id: "agent-sfo-01",
    key: "traffic.selectors",
    parsed_display: "2 selectors",
    source_id: null,
    source_kind: "operator",
    state: "ok",
    updated_at: "2026-06-02T10:00:00Z",
    updated_by: "fixture-admin",
    validation_errors: [],
    value_json: {
      mode: "exact",
      selectors: [
        {
          canonical: "eth0+tx",
          direction: "tx",
          interface: "eth0",
          source: "host",
        },
        {
          canonical: "ens3",
          direction: "total",
          interface: "ens3",
          source: "host",
        },
      ],
    },
    value_raw: "eth0+tx,ens3",
  },
];

const trafficAccounting: TrafficAccountingRecord[] = [
  {
    client_id: "agent-sfo-01",
    cycle_end: null,
    cycle_percent: 80.33,
    cycle_start: null,
    counter_epochs_seen: 2,
    diagnostic_rx_bytes: 1310000000000,
    diagnostic_total_bytes: 3210000000000,
    diagnostic_tx_bytes: 1900000000000,
    incomplete_reasons: [],
    last_sample_at: "2026-06-23T07:31:00Z",
    latest_rx_bytes: 510000000000,
    latest_total_bytes: 2410000000000,
    latest_tx_bytes: 1900000000000,
    quota_rx_bytes: null,
    quota_total_bytes: 3000000000000,
    quota_tx_bytes: null,
    reset_day: 14,
    reset_hour: 5,
    rx_bytes: 510000000000,
    selector_breakdown: [
      {
        cycle_rx_bytes: 800000000000,
        cycle_total_bytes: 2700000000000,
        cycle_tx_bytes: 1900000000000,
        direction: "tx",
        incomplete_reasons: [],
        interface: "eth0",
        latest_rx_bytes: 11200000000000,
        latest_tx_bytes: 2400000000000,
        sample_age_secs: 60,
        source: "host",
        state: "ok",
      },
      {
        cycle_rx_bytes: 510000000000,
        cycle_total_bytes: 510000000000,
        cycle_tx_bytes: 0,
        direction: "total",
        incomplete_reasons: [],
        interface: "ens3",
        latest_rx_bytes: 4100000000000,
        latest_tx_bytes: 3200000000000,
        sample_age_secs: 60,
        source: "host",
        state: "ok",
      },
    ],
    selector_hash: "fixture-selector-hash",
    selectors: ["eth0+tx", "ens3"],
    state: "ok",
    total_bytes: 2410000000000,
    tx_bytes: 1900000000000,
    updated_at: "2026-06-23T07:31:30Z",
  },
];

const policyAlerts = [
  {
    actual_value: 2410000000000,
    category: "traffic",
    client_id: "agent-sfo-01",
    created_at: "2026-06-23T07:31:30Z",
    detail: "traffic.cycle.total reached traffic.quota.total * 0.8",
    id: "policy-alert-fixture-01",
    last_confirmed_at: "2026-06-23T07:33:00Z",
    lifecycle_state: "persisting",
    observed_at: "2026-06-23T07:31:00Z",
    payload: {
      alert: { category: "traffic", severity: "warning" },
      traffic: { cycle_percent: 80.33, reset_day: 14 },
    },
    policy_group_id: "fbfbfbfb-1111-4111-8111-111111111111",
    policy_rule_id: "fbfbfbfb-2222-4111-8111-111111111111",
    resolution_reason: null,
    resolved_at: null,
    severity: "warning",
    threshold_value: 2400000000000,
    title: "Traffic quota threshold reached",
    trigger_generation: 2,
  },
  {
    actual_value: 2405000000000,
    category: "traffic",
    client_id: "agent-sfo-01",
    created_at: "2026-05-20T07:31:30Z",
    detail: "traffic.cycle.total reached traffic.quota.total * 0.8",
    id: "policy-alert-fixture-resolved-01",
    last_confirmed_at: "2026-05-20T07:35:00Z",
    lifecycle_state: "resolved",
    observed_at: "2026-05-20T07:31:00Z",
    payload: {
      alert: { category: "traffic", severity: "warning" },
      traffic: { cycle_percent: 80.16, reset_day: 14 },
    },
    policy_group_id: "fbfbfbfb-1111-4111-8111-111111111111",
    policy_rule_id: "fbfbfbfb-2222-4111-8111-111111111111",
    resolution_reason: "condition_recovered",
    resolved_at: "2026-05-20T07:40:00Z",
    severity: "warning",
    threshold_value: 2400000000000,
    title: "Traffic quota threshold reached",
    trigger_generation: 1,
  },
];

const policyDryRunFixture = {
  incomplete_vps_count: 0,
  invalid_rule_count: 0,
  matched_vps: ["agent-sfo-01"],
  matched_vps_count: 1,
  preview_hash:
    "2222222222222222222222222222222222222222222222222222222222222222",
  rule_previews: [
    {
      trigger_condition_expression:
        "traffic.cycle.total >= traffic.quota.total * 0.8",
      trigger_meta_condition: null,
      resolve_condition_expression: null,
      resolve_meta_condition: null,
      false_count: 0,
      incomplete_count: 0,
      category: "traffic",
      rule_name: "80% total quota",
      severity: "warning",
      true_count: 1,
    },
  ],
  validation_errors: [],
};

const fleetAlertNotificationChannels = [
  {
    actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
    categories: ["agent_status", "network"],
    configuration_error: null,
    cooldown_secs: 3600,
    created_at: "2026-06-02T10:00:00Z",
    delivery_kind: "webhook",
    enabled: true,
    id: "fcfcfcfc-1111-4111-8111-111111111111",
    min_severity: "warning",
    name: "edge-webhook-channel",
    notes: null,
    operator_states: ["open", "escalated"],
    scope_kind: "tag",
    scope_value: "role:edge",
    target: "https://hooks.example/vpsman/fleet",
    updated_at: "2026-06-02T10:00:00Z",
  },
] satisfies FleetAlertNotificationChannelRecord[];

const fleetAlertNotifications = [
  {
    alert_category: "network",
    alert_id: "fleet-alert-network-agent-fra-02-tun0",
    attempt_count: 1,
    channel_id: "fcfcfcfc-1111-4111-8111-111111111111",
    channel_name: "edge-webhook-channel",
    created_at: "2026-06-02T10:01:00Z",
    delivery_kind: "webhook",
    error: null,
    id: "fdfdfdfd-1111-4111-8111-111111111111",
    last_attempt_at: "2026-06-02T10:01:05Z",
    next_attempt_at: "2026-06-02T10:06:05Z",
    review_preview_hash:
      "1111111111111111111111111111111111111111111111111111111111111111",
    status: "failed",
    target: "https://hooks.example/vpsman/fleet",
    updated_at: "2026-06-02T10:01:05Z",
  },
  {
    alert_category: "resource",
    alert_id: "fleet-alert-resource-agent-sfo-01-cpu",
    alert_severity: "warning",
    attempt_count: 0,
    channel_id: "fcfcfcfc-1111-4111-8111-111111111111",
    channel_name: "edge-webhook-channel",
    cooldown_until_unix: 0,
    created_at: "2026-06-02T10:02:00Z",
    dedupe_key: "edge-webhook-channel:fleet-alert-resource-agent-sfo-01-cpu",
    delivery_kind: "webhook",
    delivered_at: null,
    error: null,
    id: "fdfdfdfd-2222-4222-8222-222222222222",
    last_attempt_at: null,
    next_attempt_at: null,
    payload: { alert_id: "fleet-alert-resource-agent-sfo-01-cpu" },
    review_preview_hash: null,
    status: "queued",
    target: "https://hooks.example/vpsman/fleet",
    updated_at: "2026-06-02T10:02:00Z",
  },
];

const webhookRules = [
  {
    actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
    body_template:
      "{rule.name} {event.kind} count={matched_vps.length} {matched_vps.0.display_name}",
    cooldown_secs: 300,
    created_at: "2026-06-02T10:00:00Z",
    enabled: true,
    expression: "interval.30sec && tag:role:edge",
    id: "fefefefe-1111-4111-8111-111111111111",
    name: "edge-interval-webhook",
    notes: "Routes interval checks for edge fleet capacity reviews.",
    signing_secret_set: true,
    target: "https://hooks.example/vpsman/edge-capacity",
    updated_at: "2026-06-02T10:00:00Z",
  },
  {
    actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
    body_template:
      "{event.kind} {alert.record_kind} {alert.lifecycle_state} generation={alert.trigger_generation}",
    cooldown_secs: 0,
    created_at: "2026-06-02T10:03:00Z",
    enabled: true,
    expression: "alert.triggered || alert.resolved",
    id: "fefefefe-2222-4222-8222-222222222222",
    name: "alert-lifecycle-webhook",
    notes:
      "Consumes paired lifecycle edges and merges them by episode generation.",
    signing_secret_set: true,
    target: "https://hooks.example/vpsman/alert-lifecycle",
    updated_at: "2026-06-02T10:03:00Z",
  },
];

const webhookDeliveries = [
  {
    actor_id: null,
    attempt_count: 1,
    cooldown_until_unix: 0,
    created_at: "2026-06-02T10:04:00Z",
    dedupe_key:
      "alert-lifecycle-webhook:fleet-alert:12121212-3434-4567-8787-121212121212:resolved",
    delivered_at: "2026-06-02T10:04:01Z",
    error: null,
    event_id: "fleet-alert:12121212-3434-4567-8787-121212121212:resolved",
    event_kind: "alert.resolved",
    id: "abababab-4444-4444-8444-444444444444",
    last_attempt_at: "2026-06-02T10:04:01Z",
    matched_vps: [],
    message:
      "alert.resolved occurrence resolved generation=3 (delivered before its trigger fixture)",
    next_attempt_at: null,
    payload: {
      alert: {
        category: "backup",
        id: "operational-alert:12121212-3434-4567-8787-121212121212",
        last_confirmed_at: "2026-06-02T09:59:00Z",
        lifecycle_state: "resolved",
        record_kind: "event",
        resolution_note: "Replacement backup verified.",
        resolution_reason: "operator_resolved",
        resolved_at: "2026-06-02T10:00:00Z",
        severity: "warning",
        source_status: "execution_failed",
        trigger_generation: 3,
        triggered_at: "2026-06-02T09:58:00Z",
      },
      event: {
        id: "fleet-alert:12121212-3434-4567-8787-121212121212:resolved",
        kind: "alert.resolved",
        occurred_at: "2026-06-02T10:00:00Z",
      },
    },
    review_preview_hash: null,
    rule_id: "fefefefe-2222-4222-8222-222222222222",
    rule_name: "alert-lifecycle-webhook",
    status: "delivered",
    target: "https://hooks.example/vpsman/alert-lifecycle",
  },
  {
    actor_id: null,
    attempt_count: 1,
    cooldown_until_unix: 0,
    created_at: "2026-06-02T10:05:00Z",
    dedupe_key:
      "alert-lifecycle-webhook:fleet-alert:12121212-3434-4567-8787-121212121212:triggered",
    delivered_at: "2026-06-02T10:05:01Z",
    error: null,
    event_id: "fleet-alert:12121212-3434-4567-8787-121212121212:triggered",
    event_kind: "alert.triggered",
    id: "abababab-5555-4555-8555-555555555555",
    last_attempt_at: "2026-06-02T10:05:01Z",
    matched_vps: [],
    message:
      "alert.triggered occurrence triggered generation=3 (delivered after its resolve fixture)",
    next_attempt_at: null,
    payload: {
      alert: {
        category: "backup",
        id: "operational-alert:12121212-3434-4567-8787-121212121212",
        last_confirmed_at: "2026-06-02T09:58:00Z",
        lifecycle_state: "triggered",
        record_kind: "event",
        resolution_note: null,
        resolution_reason: null,
        resolved_at: null,
        severity: "warning",
        source_status: "execution_failed",
        trigger_generation: 3,
        triggered_at: "2026-06-02T09:58:00Z",
      },
      event: {
        id: "fleet-alert:12121212-3434-4567-8787-121212121212:triggered",
        kind: "alert.triggered",
        occurred_at: "2026-06-02T09:58:00Z",
      },
    },
    review_preview_hash: null,
    rule_id: "fefefefe-2222-4222-8222-222222222222",
    rule_name: "alert-lifecycle-webhook",
    status: "delivered",
    target: "https://hooks.example/vpsman/alert-lifecycle",
  },
  {
    actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
    attempt_count: 1,
    cooldown_until_unix: 0,
    created_at: "2026-06-02T10:01:00Z",
    dedupe_key: "edge-interval-webhook:interval.30sec:q2-edge-capacity",
    delivered_at: "2026-06-02T10:01:04Z",
    error: null,
    event_id: "q2-edge-capacity",
    event_kind: "interval.30sec",
    id: "abababab-1111-4111-8111-111111111111",
    last_attempt_at: "2026-06-02T10:01:04Z",
    matched_vps: [
      {
        capabilities: rootCapabilities,
        display_name: "edge-sfo-01",
        id: "agent-sfo-01",
        status: "online",
        tags: ["country:US", "provider:alpha"],
      },
    ],
    message: "edge-interval-webhook interval.30sec count=1 edge-sfo-01",
    next_attempt_at: null,
    payload: {
      event_kind: "interval.30sec",
      matched_count: 1,
      rule_name: "edge-interval-webhook",
    },
    rule_id: "fefefefe-1111-4111-8111-111111111111",
    rule_name: "edge-interval-webhook",
    status: "delivered",
    target: "https://hooks.example/vpsman/edge-capacity",
  },
  {
    actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
    attempt_count: 1,
    cooldown_until_unix: 0,
    created_at: "2026-06-02T10:02:00Z",
    dedupe_key: "edge-interval-webhook:interval.30sec:q2-edge-failed",
    delivered_at: null,
    error: "fixture receiver returned 503",
    event_id: "q2-edge-failed",
    event_kind: "interval.30sec",
    id: "abababab-2222-4222-8222-222222222222",
    last_attempt_at: "2026-06-02T10:02:04Z",
    matched_vps: [],
    message: "edge-interval-webhook failed test",
    next_attempt_at: "2026-06-02T10:07:04Z",
    payload: { event_kind: "interval.30sec", matched_count: 0 },
    review_preview_hash: null,
    rule_id: "fefefefe-1111-4111-8111-111111111111",
    rule_name: "edge-interval-webhook",
    status: "failed",
    target: "https://hooks.example/vpsman/edge-capacity",
  },
  {
    actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
    attempt_count: 0,
    cooldown_until_unix: 0,
    created_at: "2026-06-02T10:03:00Z",
    dedupe_key: "edge-interval-webhook:interval.30sec:q2-edge-queued",
    delivered_at: null,
    error: null,
    event_id: "q2-edge-queued",
    event_kind: "interval.30sec",
    id: "abababab-3333-4333-8333-333333333333",
    last_attempt_at: null,
    matched_vps: [],
    message: "edge-interval-webhook queued test",
    next_attempt_at: null,
    payload: { event_kind: "interval.30sec", matched_count: 0 },
    review_preview_hash: null,
    rule_id: "fefefefe-1111-4111-8111-111111111111",
    rule_name: "edge-interval-webhook",
    status: "queued",
    target: "https://hooks.example/vpsman/edge-capacity",
  },
];

const historyRetentionPolicies = [
  {
    built_in_default: true,
    domain: "audit_logs",
    enabled: true,
    export_enabled: true,
    metadata_only: true,
    notes: "fixture audit retention",
    prune_limit: 1000,
    retention_days: 365,
    updated_at: "2026-06-02T10:00:00Z",
    updated_by: null,
  },
  {
    built_in_default: true,
    domain: "system_metric_rollups",
    enabled: true,
    export_enabled: true,
    metadata_only: false,
    notes: "fixture system metric retention",
    prune_limit: 10000,
    retention_days: 3650,
    updated_at: "2026-06-02T10:00:00Z",
    updated_by: null,
  },
  {
    built_in_default: true,
    domain: "telemetry_rollups",
    enabled: true,
    export_enabled: true,
    metadata_only: false,
    notes: "fixture telemetry rollup retention",
    prune_limit: 10000,
    retention_days: 3650,
    updated_at: "2026-06-02T10:00:00Z",
    updated_by: null,
  },
  {
    built_in_default: true,
    domain: "telemetry_network_rates",
    enabled: true,
    export_enabled: true,
    metadata_only: false,
    notes: "fixture network-rate telemetry retention",
    prune_limit: 10000,
    retention_days: 3650,
    updated_at: "2026-06-02T10:00:00Z",
    updated_by: null,
  },
  {
    built_in_default: true,
    domain: "job_outputs",
    enabled: true,
    export_enabled: true,
    metadata_only: false,
    notes: "fixture job output retention",
    prune_limit: 5000,
    retention_days: 30,
    updated_at: "2026-06-02T10:00:00Z",
    updated_by: null,
  },
  {
    built_in_default: true,
    domain: "telemetry_ping_rollups",
    enabled: true,
    export_enabled: true,
    metadata_only: false,
    notes: "fixture Ping telemetry retention",
    prune_limit: 10000,
    retention_days: 3650,
    updated_at: "2026-06-02T10:00:00Z",
    updated_by: null,
  },
  {
    built_in_default: true,
    domain: "traffic_counter_rollups",
    enabled: true,
    export_enabled: true,
    metadata_only: false,
    notes: "fixture traffic counter retention",
    prune_limit: 10000,
    retention_days: 3650,
    updated_at: "2026-06-02T10:00:00Z",
    updated_by: null,
  },
  {
    built_in_default: true,
    domain: "network_observations",
    enabled: true,
    export_enabled: true,
    metadata_only: false,
    notes: "fixture network observation retention",
    prune_limit: 5000,
    retention_days: 180,
    updated_at: "2026-06-02T10:00:00Z",
    updated_by: null,
  },
  {
    built_in_default: true,
    domain: "client_status_history",
    enabled: true,
    export_enabled: true,
    metadata_only: false,
    notes: "fixture client lifecycle retention",
    prune_limit: 2000,
    retention_days: 365,
    updated_at: "2026-06-02T10:00:00Z",
    updated_by: null,
  },
  {
    built_in_default: true,
    domain: "gateway_sessions",
    enabled: true,
    export_enabled: true,
    metadata_only: false,
    notes: "fixture gateway session retention",
    prune_limit: 2000,
    retention_days: 365,
    updated_at: "2026-06-02T10:00:00Z",
    updated_by: null,
  },
];

const auditLogs = [
  {
    action: "job.dispatch_requested",
    actor_id: null,
    command_hash: "a".repeat(64),
    created_at: "2026-05-31T11:00:04Z",
    id: "audit-job-dispatch-scheduled-0001",
    metadata: {
      command_type: "scheduled_shell_argv",
      component: "system scheduler",
      job_id: "77777777-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      origin_kind: "control_plane",
      privileged: false,
      result: "requested",
      target_client_ids: ["agent-sfo-01", "agent-fra-02"],
      source_schedule_id: "51515151-6161-4717-8abc-defdefdefdef",
      target_count: 2,
    },
    target: "api:/api/v1/jobs",
  },
  {
    action: "job.dispatch_requested",
    actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
    command_hash: "7".repeat(64),
    created_at: "2026-05-31T10:08:55Z",
    id: "audit-job-dispatch-network-0001",
    metadata: {
      command_type: "network_speed_test",
      component: "job-submission-controller",
      job_id: "77777777-aaaa-4bbb-8ccc-dddddddddddd",
      operator_role: "admin",
      operator_username: "console-admin",
      origin_kind: "operator_request",
      privileged: true,
      result: "requested",
      target_client_ids: ["agent-sfo-01", "agent-fra-02"],
      operator_session_id: "88888888-aaaa-4bbb-8ccc-000000000001",
      target_count: 2,
    },
    target: "api:/api/v1/jobs",
  },
  {
    action: "job.dispatch_requested",
    actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
    command_hash: "7".repeat(64),
    created_at: "2026-05-31T09:08:55Z",
    id: "audit-job-dispatch-repeated-payload-0001",
    metadata: {
      command_type: "network_speed_test",
      component: "job-submission-controller",
      job_id: "11111111-2222-4333-8444-555555555555",
      operator_role: "admin",
      operator_username: "console-admin",
      origin_kind: "operator_request",
      privileged: true,
      result: "requested",
      target_client_ids: ["agent-sfo-01"],
      target_count: 1,
    },
    target: "api:/api/v1/jobs",
  },
  {
    action: "terminal.open",
    actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
    command_hash: "b".repeat(64),
    created_at: "2026-05-31T10:11:50Z",
    id: "audit-terminal-open-0001",
    metadata: {
      accepted: true,
      client_id: "agent-sfo-01",
      operator_session_id: "88888888-aaaa-4bbb-8ccc-000000000001",
      operator_username: "console-admin",
      origin_kind: "operator_request",
      component: "terminal-controller",
      result: "accepted",
      status: "accepted",
      terminal_session_id: "61616161-2222-4333-8444-555555555555",
    },
    target: "terminal:agent-sfo-01/61616161-2222-4333-8444-555555555555",
  },
  {
    action: "terminal.input",
    actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
    command_hash: "c".repeat(64),
    created_at: "2026-05-31T10:12:00Z",
    id: "audit-terminal-input-0001",
    metadata: {
      accepted: true,
      client_id: "agent-sfo-01",
      input_seq: 2,
      job_id: "61616161-aaaa-4bbb-8ccc-dddddddddddd",
      operator_session_id: "88888888-aaaa-4bbb-8ccc-000000000001",
      operator_username: "console-admin",
      origin_kind: "operator_request",
      component: "terminal-controller",
      result: "accepted",
      status: "accepted",
      terminal_session_id: "61616161-2222-4333-8444-555555555555",
    },
    target: "terminal:agent-sfo-01/61616161-2222-4333-8444-555555555555",
  },
  {
    action: "terminal.close",
    actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
    command_hash: "d".repeat(64),
    created_at: "2026-05-31T10:12:30Z",
    id: "audit-terminal-close-0001",
    metadata: {
      accepted: true,
      client_id: "agent-fra-02",
      close_reason: "operator",
      job_id: "71717171-aaaa-4bbb-8ccc-dddddddddddd",
      operator_session_id: "88888888-aaaa-4bbb-8ccc-000000000002",
      operator_username: "console-admin",
      origin_kind: "operator_request",
      component: "terminal-controller",
      result: "accepted",
      status: "closed",
      terminal_session_id: "71717171-2222-4333-8444-555555555555",
    },
    target: "terminal:agent-fra-02/71717171-2222-4333-8444-555555555555",
  },
  {
    action: "privilege.unlock",
    actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
    command_hash: null,
    created_at: "2026-06-02T10:12:00Z",
    id: "audit-privilege-unlock-0001",
    metadata: {
      component: "privilege-verifier",
      operator_role: "admin",
      origin_kind: "authentication",
      remote_ip: "127.0.0.1",
      result: "succeeded",
      operator_session_id: "88888888-aaaa-4bbb-8ccc-000000000001",
      operator_username: "console-admin",
      privilege_scope: "privilege.unlock",
      user_agent: "Playwright (test automation)",
    },
    target: "access/privilege-vault",
  },
];

const tags = [
  {
    clients: [agents[0], agents[1]],
    display_order: 0,
    name: "edge",
  },
];

const processSupervisorInventory = [
  {
    client_id: "agent-sfo-01",
    cgroup_cpu_weight: 39,
    cgroup_memory_current_bytes: 1048576,
    cgroup_pids_current: 2,
    cgroup_process_count: 2,
    cgroup_status: "available",
    last_exit_code: 7,
    last_exit_unix: 1780423260,
    last_restart_unix: 1780423261,
    limit_effectiveness_status: "degraded_desired_only",
    name: "ospf-worker",
    observed_at: "2026-06-02T10:01:30Z",
    pid: 4242,
    process_exit_code: null,
    restart_attempts: 1,
    source_command_type: "process_status",
    source_job_id: "41414141-2222-4333-8444-555555555555",
    started_unix: 1780423261,
    stderr_log: "/var/lib/vpsman/supervisor/logs/ospf-worker.stderr.log",
    stdout_log: "/var/lib/vpsman/supervisor/logs/ospf-worker.stdout.log",
    status: "running",
  },
];

function hostProcessInventory(clientId: string) {
  return {
    client_id: clientId,
    last_attempt: {
      completed_at: "2026-06-02T10:03:00Z",
      job_id: "51515151-2222-4333-8444-555555555555",
      message: "completed",
      status: "completed",
    },
    observed_at: "2026-06-02T10:03:00Z",
    processes: [
      {
        command: "/usr/sbin/sshd -D -o AuthorizedKeysFile=.ssh/authorized_keys",
        name: "sshd",
        pid: 812,
        ppid: 1,
        rss_kib: 18_432,
        state: "S",
        uid: 0,
      },
      {
        command:
          "/usr/bin/node /srv/dashboard/server.js --listen 127.0.0.1:3000",
        name: "node",
        pid: 4_242,
        ppid: 1,
        rss_kib: 131_072,
        state: "R",
        uid: 1000,
      },
    ],
    source: "/proc",
    source_job_id: "51515151-2222-4333-8444-555555555555",
    truncated: false,
  };
}

export function hostServiceInventory(
  clientId: string,
): HostServiceInventoryRecord {
  return {
    capability: {
      can_enable_disable: true,
      can_inventory: true,
      can_read_logs: true,
      can_start_stop_restart: true,
      enable_backend: "systemctl",
      provider: "systemd" as const,
      provider_version: null,
      reason: null,
      status: "supported" as const,
    },
    client_id: clientId,
    last_attempt: {
      completed_at: "2026-06-02T10:04:00Z",
      job_id: "52525252-2222-4333-8444-555555555555",
      message: "completed",
      status: "completed",
    },
    observed_at: "2026-06-02T10:04:00Z",
    services: [
      {
        active_state: "active",
        description: "OpenSSH server daemon",
        enabled_state: "enabled",
        load_state: "loaded",
        name: "sshd.service",
        state_reason: null,
        sub_state: "running",
      },
      {
        active_state: "failed",
        description: "Example background worker",
        enabled_state: "disabled",
        load_state: "loaded",
        name: "example-worker.service",
        state_reason: "Result: exit-code",
        sub_state: "failed",
      },
      {
        active_state: "inactive",
        description: "One-shot maintenance task",
        enabled_state: "static",
        load_state: "loaded",
        name: "maintenance.service",
        state_reason: null,
        sub_state: "dead",
      },
    ],
    source_job_id: "52525252-2222-4333-8444-555555555555",
    truncated: false,
  };
}

export function hostStorageInventory(
  clientId: string,
): HostStorageInventoryRecord {
  return {
    capability: {
      available_columns: [
        "NAME",
        "KNAME",
        "PKNAME",
        "TYPE",
        "SIZE",
        "FSTYPE",
        "FSVER",
        "LABEL",
        "UUID",
        "MOUNTPOINT",
        "FSAVAIL",
        "FSUSE%",
        "RO",
        "RM",
        "MODEL",
        "SERIAL",
        "TRAN",
        "MAJ:MIN",
      ],
      can_report_filesystem_usage: true,
      provider: "lsblk_json",
      provider_version: "lsblk from util-linux 2.39.3",
      reason: null,
      status: "supported",
    },
    client_id: clientId,
    devices: [
      {
        device_type: "disk",
        filesystem_available_bytes: null,
        filesystem_type: null,
        filesystem_used_percent: null,
        filesystem_version: null,
        kernel_name: "vda",
        label: null,
        major_minor: "252:0",
        model: "Cloud Block Device",
        mount_points: [],
        name: "vda",
        parent_path: null,
        path: "/dev/vda",
        read_only: false,
        removable: false,
        serial: "cloud-root-001",
        size_bytes: 107_374_182_400,
        transport: "virtio",
        uuid: null,
      },
      {
        device_type: "part",
        filesystem_available_bytes: 30_064_771_072,
        filesystem_type: "ext4",
        filesystem_used_percent: 72,
        filesystem_version: "1.0",
        kernel_name: "vda1",
        label: "rootfs",
        major_minor: "252:1",
        model: null,
        mount_points: ["/"],
        name: "vda1",
        parent_path: "/dev/vda",
        path: "/dev/vda1",
        read_only: false,
        removable: false,
        serial: null,
        size_bytes: 107_363_696_640,
        transport: null,
        uuid: "11111111-2222-4333-8444-555555555555",
      },
      {
        device_type: "disk",
        filesystem_available_bytes: 48_318_382_080,
        filesystem_type: "xfs",
        filesystem_used_percent: 91,
        filesystem_version: "5",
        kernel_name: "vdb",
        label: "archive",
        major_minor: "252:16",
        model: "Cloud Archive Volume",
        mount_points: ["/srv/archive"],
        name: "vdb",
        parent_path: null,
        path: "/dev/vdb",
        read_only: true,
        removable: false,
        serial: "cloud-archive-001",
        size_bytes: 536_870_912_000,
        transport: "virtio",
        uuid: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      },
    ],
    devices_truncated: false,
    include_pseudo_mounts: false,
    last_attempt: {
      completed_at: "2026-06-02T10:05:00Z",
      job_id: "53535353-2222-4333-8444-555555555555",
      message: "completed",
      status: "completed",
    },
    mounts: [
      {
        filesystem_type: "ext4",
        major_minor: "252:1",
        mount_id: 36,
        options: ["errors=remount-ro", "relatime", "rw"],
        parent_id: 25,
        pseudo: false,
        read_only: false,
        root: "/",
        source: "/dev/vda1",
        target: "/",
      },
      {
        filesystem_type: "xfs",
        major_minor: "252:16",
        mount_id: 37,
        options: ["attr2", "inode64", "ro"],
        parent_id: 25,
        pseudo: false,
        read_only: true,
        root: "/",
        source: "/dev/vdb",
        target: "/srv/archive",
      },
    ],
    mounts_truncated: false,
    observed_at: "2026-06-02T10:05:00Z",
    source_job_id: "53535353-2222-4333-8444-555555555555",
  };
}

export function hostPackageUpdatePlans(): HostPackageUpdatePlanRecord[] {
  return [
    {
      capability: {
        can_apply: true,
        can_plan_cached: true,
        can_refresh_metadata: true,
        distro_id: "ubuntu",
        distro_version: "22.04",
        provider: "apt",
        reason: null,
        status: "supported",
      },
      client_id: "agent-sfo-01",
      evidence_error: null,
      last_attempt: {
        completed_at: "2026-06-02T10:05:00Z",
        job_id: "53535353-2222-4333-8444-555555555555",
        message: "completed",
        status: "completed",
      },
      metadata_refresh_requested: true,
      metadata_refreshed: true,
      observed_at: "2026-06-02T10:05:00Z",
      packages: [
        {
          architecture: "amd64",
          candidate_version: "1.1.1f-1ubuntu2.22",
          current_version: "1.1.1f-1ubuntu2.21",
          name: "openssl",
          repository: "Ubuntu:focal-updates",
        },
        {
          architecture: "amd64",
          candidate_version: "252.22-1ubuntu1.1",
          current_version: "252.22-1ubuntu1",
          name: "systemd",
          repository: "Ubuntu:jammy-updates",
        },
      ],
      plan_hash: "a".repeat(64),
      reboot_required_before: false,
      source_job_id: "53535353-2222-4333-8444-555555555555",
      truncated: false,
    },
    {
      capability: {
        can_apply: true,
        can_plan_cached: true,
        can_refresh_metadata: false,
        distro_id: "arch",
        distro_version: null,
        provider: "pacman",
        reason:
          "Pacman metadata refresh is unsupported as a separate action because Arch requires it to be followed immediately by a full system upgrade; cached planning and application remain available",
        status: "supported",
      },
      client_id: "agent-fra-02",
      evidence_error: null,
      last_attempt: {
        completed_at: "2026-06-02T09:55:00Z",
        job_id: "54545454-2222-4333-8444-555555555555",
        message: "completed",
        status: "completed",
      },
      metadata_refresh_requested: false,
      metadata_refreshed: false,
      observed_at: "2026-06-02T09:55:00Z",
      packages: [
        {
          architecture: null,
          candidate_version: "6.10.9.arch1-1",
          current_version: "6.10.8.arch1-1",
          name: "linux",
          repository: null,
        },
      ],
      plan_hash: "b".repeat(64),
      reboot_required_before: null,
      source_job_id: "54545454-2222-4333-8444-555555555555",
      truncated: false,
    },
    {
      capability: null,
      client_id: "agent-nyc-03",
      evidence_error: null,
      last_attempt: null,
      metadata_refresh_requested: false,
      metadata_refreshed: false,
      observed_at: null,
      packages: [],
      plan_hash: null,
      reboot_required_before: null,
      source_job_id: null,
      truncated: false,
    },
  ];
}

const runtimeConfigApplyStates = [
  {
    client_id: "agent-sfo-01",
    applied_version: 1780423200,
    applied_content_hash:
      "9f0d2c5fbbf493d83e4e944d7f7d0bb4a6acb54a5a4248b4f66f2d2b98a4a100",
    applied_job_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
    applied_at: "2026-06-02T10:02:00Z",
    pending_version: null,
    pending_content_hash: null,
    pending_job_id: null,
    pending_reason: null,
    pending_status: null,
    pending_error: null,
    pending_updated_at: null,
    updated_at: "2026-06-02T10:02:00Z",
  },
  {
    client_id: "agent-fra-02",
    applied_version: 1780423000,
    applied_content_hash:
      "22b2df7fd6f49bb6d518866d77a6f22b6f8e61d2db3e2b2c6f7a12e4d20a0200",
    applied_job_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
    applied_at: "2026-06-02T09:58:00Z",
    pending_version: 1780423260,
    pending_content_hash:
      "f0d3b8b3c0e9017c0d5ed95a3a9f83a03b2d48f606b78ab836d6ed0f2ff1f201",
    pending_job_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2",
    pending_reason: "Enable tunnel monitoring defaults",
    pending_status: "queued",
    pending_error: null,
    pending_updated_at: "2026-06-02T10:01:00Z",
    updated_at: "2026-06-02T10:01:00Z",
  },
];

const runtimeConfigPatchGenerators = [
  {
    actor_id: null,
    built_in: true,
    category: "Update",
    created_at: "2026-06-02T10:00:00Z",
    description:
      "Enables autonomous agent updates from the official GitHub release manifest.",
    docs_metadata: {
      predefined: true,
      notes: ["Generates an incremental config patch for the updater section."],
    },
    domain: "agent_update",
    field_schema: {
      properties: {
        unmanaged_version_url: {
          default:
            "https://github.com/mnihyc/vpsman/releases/latest/download/version.json",
          type: "string",
        },
        unmanaged_interval_secs: { default: 86400, type: "integer" },
        unmanaged_jitter_secs: { default: 86400, type: "integer" },
        unmanaged_activate: { default: true, type: "boolean" },
        unmanaged_restart_agent: { default: true, type: "boolean" },
      },
      type: "object",
    },
    id: "55555555-5555-4555-8555-555555555555",
    name: "Autonomous updater enabled",
    raw_generator_body:
      "[update]\nunmanaged_enabled = true\nunmanaged_version_url = {{unmanaged_version_url}}\nunmanaged_interval_secs = {{unmanaged_interval_secs}}\nunmanaged_jitter_secs = {{unmanaged_jitter_secs}}\nunmanaged_activate = {{unmanaged_activate}}\nunmanaged_restart_agent = {{unmanaged_restart_agent}}\n",
    updated_at: "2026-06-02T10:00:00Z",
  },
  {
    actor_id: null,
    built_in: true,
    category: "Update",
    created_at: "2026-06-02T10:00:00Z",
    description:
      "Disables autonomous agent updates while keeping updater defaults explicit.",
    docs_metadata: {
      predefined: true,
      notes: ["Generates an incremental config patch for the updater section."],
    },
    domain: "agent_update",
    field_schema: {
      properties: {
        unmanaged_version_url: {
          default:
            "https://github.com/mnihyc/vpsman/releases/latest/download/version.json",
          type: "string",
        },
        unmanaged_interval_secs: { default: 86400, type: "integer" },
        unmanaged_jitter_secs: { default: 86400, type: "integer" },
        unmanaged_activate: { default: true, type: "boolean" },
        unmanaged_restart_agent: { default: true, type: "boolean" },
      },
      type: "object",
    },
    id: "66666666-6666-4666-8666-666666666666",
    name: "Autonomous updater disabled",
    raw_generator_body:
      "[update]\nunmanaged_enabled = false\nunmanaged_version_url = {{unmanaged_version_url}}\nunmanaged_interval_secs = {{unmanaged_interval_secs}}\nunmanaged_jitter_secs = {{unmanaged_jitter_secs}}\nunmanaged_activate = {{unmanaged_activate}}\nunmanaged_restart_agent = {{unmanaged_restart_agent}}\n",
    updated_at: "2026-06-02T10:00:00Z",
  },
];

const clientKeyRevocations = [
  {
    client_id: "agent-nyc-03",
    created_at: "2026-05-31T10:01:00Z",
    id: "cdcdcdcd-eeee-4faf-8bbb-dddddddddddd",
    public_key_sha256_hex: "c".repeat(64),
    reason: "fixture rebuild",
    revoked_by: "99999999-aaaa-4bbb-8ccc-000000000001",
  },
];

const keyLifecycleReport = {
  suggested_client_id: "v-1",
  clients: agents.map((agent, index) => ({
    client_id: agent.id,
    current_key_revoked: agent.id === "agent-nyc-03",
    current_public_key_sha256_hex: (index + 1).toString(16).repeat(64),
    display_name: agent.display_name,
    latest_revocation_reason:
      agent.id === "agent-nyc-03" ? "fixture rebuild" : null,
    latest_revoked_at:
      agent.id === "agent-nyc-03" ? "2026-05-31T10:01:00Z" : null,
    status: agent.status,
  })),
  current_key_revoked_count: 1,
  direct_identity_client_count: agents.length,
  revocation_count: clientKeyRevocations.length,
};

export const backupId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

const backupRequests = [
  {
    actor_id: null,
    artifact_id: "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff",
    client_id: "agent-sfo-01",
    created_at: "2026-05-31T10:00:00Z",
    id: backupId,
    include_config: false,
    follow_symlinks: false,
    note: "fixture backup",
    paths: ["/etc/hostname"],
    payload_hash: "a".repeat(64),
    command_scope: "client:agent-sfo-01",
    status: "artifact_metadata_recorded",
    source_job_id: "77777777-aaaa-4bbb-8ccc-dddddddddddd",
    source_schedule_id: null,
  },
];

const backupArtifacts = [
  {
    client_id: "agent-sfo-01",
    created_at: "2026-05-31T10:01:00Z",
    id: "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff",
    object_key: `backups/agent-sfo-01/${backupId}.tar`,
    sha256_hex: "b".repeat(64),
    size_bytes: 512,
    status: "active",
    content_available: true,
  },
];

function tunnelRuntimeConfigFixture(clientId: string, enabled: boolean) {
  return {
    client_id: clientId,
    desired: enabled ? "present" : "absent",
    error: null,
    job_id: "4f200000-0000-4000-8000-000000000001",
    status: enabled ? "applied" : "removed",
    updated_at: "2026-05-31T10:09:00Z",
  };
}

export const tunnelPlans = [
  {
    created_at: "2026-05-31T10:03:00Z",
    id: "dddddddd-eeee-4fff-8000-111111111111",
    kind: "gre",
    enabled: true,
    revision: 3,
    left_client_id: "agent-sfo-01",
    left_ospf_status: "verified",
    left_current_ospf_cost: 14,
    left_ospf_job_id: null,
    name: "sfo-fra-gre",
    recommended_ospf_cost: 22,
    left_recommended_ospf_cost: 20,
    right_recommended_ospf_cost: 20,
    right_client_id: "agent-fra-02",
    right_ospf_status: "verified",
    right_current_ospf_cost: 14,
    right_ospf_job_id: null,
    connection_assessment: "automatic",
    connection_assessment_note: null,
    connection_assessed_at: null,
    connection_assessed_by: null,
    left_runtime_config: tunnelRuntimeConfigFixture("agent-sfo-01", true),
    right_runtime_config: tunnelRuntimeConfigFixture("agent-fra-02", true),
    ospf_status: "review_required",
    desired_ospf_cost: 22,
    updated_at: "2026-05-31T10:09:00Z",
    deleted_at: null,
    deleted_by: null,
    deleted_reason: null,
    builtin_credentials: null,
    input: {
      name: "sfo-fra-gre",
      interface_name: "tunab",
      kind: "gre",
      runtime_topology: {
        desired_interfaces: ["tunab"],
        version: "declared:v1",
      },
      left_client_id: "agent-sfo-01",
      right_client_id: "agent-fra-02",
      left_remote_underlay: "203.0.113.20",
      left_local_underlay: "10.0.0.10",
      right_remote_underlay: "198.51.100.10",
      right_local_underlay: "10.0.1.20",
      address_pool_cidr: "10.255.0.0/30",
      reserved_addresses: [],
      ipv4_tunnel: {
        left: "10.255.0.0",
        right: "10.255.0.1",
        prefix_len: 31,
      },
      ipv6_address_pool_cidr: null,
      ipv6_tunnel: null,
      latency_primary_family: "ipv4",
      bandwidth_mbps: 100,
      left_mtu: 1476,
      right_mtu: 1476,
      ospf: {
        mode: "reviewed",
        planned_latency_ms: 14,
        planned_packet_loss_ratio: 0,
        preference: 1,
        cost_floor: 5,
        left_cost_offset: 0,
        right_cost_offset: 0,
        left_cost_multiplier: 1,
        right_cost_multiplier: 1,
        policy: {
          latency_weight: 1,
          loss_weight: 400,
          bandwidth_weight: 10,
          preference_bias: 1,
          min_cost: 5,
          max_cost: 65535,
        },
        min_cost_delta: 5,
        healthy_windows: 2,
        left_adapter_template_id: "44444444-4444-4444-8444-444444444444",
        right_adapter_template_id: "55555555-5555-4555-8555-555555555555",
      },
    },
    plan: {
      name: "sfo-fra-gre",
      interface_name: "tunab",
      kind: "gre",
      runtime_topology: {
        desired_interfaces: ["tunab"],
        version: "declared:v1",
      },
      left_client_id: "agent-sfo-01",
      right_client_id: "agent-fra-02",
      left_remote_underlay: "203.0.113.20",
      left_local_underlay: "10.0.0.10",
      right_remote_underlay: "198.51.100.10",
      right_local_underlay: "10.0.1.20",
      left_tunnel_address: "10.255.0.0",
      right_tunnel_address: "10.255.0.1",
      tunnel_prefix_len: 31,
      ipv4_tunnel: {
        left: "10.255.0.0",
        right: "10.255.0.1",
        prefix_len: 31,
      },
      ipv6_tunnel: null,
      latency_primary_family: "ipv4",
      bandwidth_mbps: 100,
      left_mtu: 1476,
      right_mtu: 1476,
      ospf: {
        mode: "reviewed",
        planned_latency_ms: 14,
        planned_packet_loss_ratio: 0,
        preference: 1,
        cost_floor: 5,
        left_cost_offset: 0,
        right_cost_offset: 0,
        left_cost_multiplier: 1,
        right_cost_multiplier: 1,
        policy: {
          latency_weight: 1,
          loss_weight: 400,
          bandwidth_weight: 10,
          preference_bias: 1,
          min_cost: 5,
          max_cost: 65535,
        },
        min_cost_delta: 5,
        healthy_windows: 2,
        left_adapter_template_id: "44444444-4444-4444-8444-444444444444",
        right_adapter_template_id: "55555555-5555-4555-8555-555555555555",
      },
      recommended_ospf_cost: 22,
      left_recommended_ospf_cost: 20,
      right_recommended_ospf_cost: 20,
      conflicts: [],
    },
  },
  {
    created_at: "2026-05-31T10:04:00Z",
    id: "eeeeeeee-ffff-4000-8111-222222222222",
    kind: "openvpn",
    enabled: true,
    revision: 1,
    left_client_id: "agent-sfo-01",
    left_ospf_status: "disabled",
    left_current_ospf_cost: null,
    left_ospf_job_id: null,
    name: "external-openvpn-observed",
    recommended_ospf_cost: null,
    right_client_id: "agent-fra-02",
    right_ospf_status: "disabled",
    right_current_ospf_cost: null,
    right_ospf_job_id: null,
    connection_assessment: "connected",
    connection_assessment_note:
      "Application traffic verified; provider blocks ICMP",
    connection_assessed_at: "2026-05-31T10:05:00Z",
    connection_assessed_by: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    left_runtime_config: tunnelRuntimeConfigFixture("agent-sfo-01", true),
    right_runtime_config: tunnelRuntimeConfigFixture("agent-fra-02", true),
    ospf_status: "disabled",
    desired_ospf_cost: null,
    updated_at: "2026-05-31T10:04:00Z",
    deleted_at: null,
    deleted_by: null,
    deleted_reason: null,
    builtin_credentials: null,
    input: {
      name: "external-openvpn-observed",
      interface_name: "ovpn42",
      kind: "openvpn",
      runtime_control: { manager: "external_observed" },
      runtime_topology: {},
      left_client_id: "agent-sfo-01",
      right_client_id: "agent-fra-02",
      left_remote_underlay: "203.0.113.20",
      left_local_underlay: null,
      right_remote_underlay: "198.51.100.10",
      right_local_underlay: null,
      address_pool_cidr: "10.44.0.0/30",
      reserved_addresses: [],
      ipv4_tunnel: {
        left: "10.44.0.0",
        right: "10.44.0.1",
        prefix_len: 31,
      },
      ipv6_address_pool_cidr: null,
      ipv6_tunnel: null,
      latency_primary_family: "ipv4",
      bandwidth_mbps: 100,
      ospf: null,
    },
    plan: {
      name: "external-openvpn-observed",
      interface_name: "ovpn42",
      kind: "openvpn",
      runtime_control: { manager: "external_observed" },
      runtime_topology: {},
      left_client_id: "agent-sfo-01",
      right_client_id: "agent-fra-02",
      left_remote_underlay: "203.0.113.20",
      left_local_underlay: null,
      right_remote_underlay: "198.51.100.10",
      right_local_underlay: null,
      left_tunnel_address: "10.44.0.0",
      right_tunnel_address: "10.44.0.1",
      tunnel_prefix_len: 31,
      ipv4_tunnel: {
        left: "10.44.0.0",
        right: "10.44.0.1",
        prefix_len: 31,
      },
      ipv6_tunnel: null,
      latency_primary_family: "ipv4",
      bandwidth_mbps: 100,
      ospf: null,
      recommended_ospf_cost: null,
      conflicts: [],
    },
  },
];

const networkProbeJobId = "99999999-aaaa-4bbb-8ccc-dddddddddddd";
const networkStatusJobId = "88888888-aaaa-4bbb-8ccc-dddddddddddd";
const externalNetworkStatusJobId = "88888888-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const networkSpeedJobId = "77777777-aaaa-4bbb-8ccc-dddddddddddd";
const rolloutJobId = "55555555-aaaa-4bbb-8ccc-dddddddddddd";

const networkJobs = [
  {
    actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
    command_type: "shell_argv",
    completed_at: null,
    created_at: "2026-06-02T10:00:00Z",
    id: rolloutJobId,
    max_timeout_secs: 60,
    payload_hash: "5".repeat(64),
    privileged: true,
    source_schedule_id: null,
    status: "running",
    target_count: 3,
  },
  {
    actor_id: null,
    command_type: "scheduled_shell_argv",
    completed_at: "2026-05-31T11:00:09Z",
    created_at: "2026-05-31T11:00:04Z",
    id: "77777777-bbbb-4ccc-8ddd-eeeeeeeeeeee",
    max_timeout_secs: 30,
    payload_hash: "a".repeat(64),
    privileged: false,
    source_schedule_id: "51515151-6161-4717-8abc-defdefdefdef",
    status: "completed",
    target_count: 2,
  },
  {
    actor_id: null,
    command_type: "agent_update",
    completed_at: "2026-05-31T10:10:00Z",
    created_at: "2026-05-31T10:09:55Z",
    id: "66666666-aaaa-4bbb-8ccc-dddddddddddd",
    payload_hash: "6".repeat(64),
    privileged: true,
    source_schedule_id: null,
    status: "completed",
    target_count: 1,
  },
  {
    actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
    command_type: "network_speed_test",
    completed_at: "2026-05-31T10:09:00Z",
    created_at: "2026-05-31T10:08:55Z",
    id: networkSpeedJobId,
    payload_hash: "7".repeat(64),
    privileged: true,
    source_schedule_id: null,
    status: "completed",
    target_count: 2,
  },
  {
    actor_id: null,
    command_type: "network_probe",
    completed_at: "2026-05-31T10:08:00Z",
    created_at: "2026-05-31T10:07:55Z",
    id: networkProbeJobId,
    payload_hash: "9".repeat(64),
    privileged: true,
    source_schedule_id: null,
    status: "completed",
    target_count: 1,
  },
  {
    actor_id: null,
    command_type: "network_status",
    completed_at: "2026-05-31T10:07:00Z",
    created_at: "2026-05-31T10:06:55Z",
    id: networkStatusJobId,
    payload_hash: "8".repeat(64),
    privileged: true,
    source_schedule_id: null,
    status: "completed",
    target_count: 1,
  },
  {
    actor_id: null,
    command_type: "network_status",
    completed_at: "2026-05-31T10:07:30Z",
    created_at: "2026-05-31T10:07:25Z",
    id: externalNetworkStatusJobId,
    payload_hash: "4".repeat(64),
    privileged: true,
    source_schedule_id: null,
    status: "completed",
    target_count: 1,
  },
];

const jobRollouts: JobRolloutRecord[] = [
  {
    batch_delay_secs: 30,
    batch_size: 1,
    canary_client_ids: ["agent-sfo-01"],
    completed_at: null,
    created_at: "2026-06-02T10:00:00Z",
    current_batch: 1,
    failure_baseline: 0,
    job_id: rolloutJobId,
    review_hash: "canary-pause",
    max_failures: 0,
    next_batch_at: "2026-06-02T10:01:00Z",
    pause_after_canary: true,
    pause_reason: "canary_review",
    status: "paused",
    targets: [
      {
        batch_index: 0,
        client_id: "agent-sfo-01",
        message: "completed",
        status: "completed",
      },
      {
        batch_index: 1,
        client_id: "agent-fra-02",
        message: null,
        status: "queued",
      },
      {
        batch_index: 2,
        client_id: "agent-nyc-03",
        message: null,
        status: "queued",
      },
    ],
    total_batches: 3,
    updated_at: "2026-06-02T10:01:00Z",
  },
];

const jobApprovals = [
  {
    job_recorded: false,
    id: "abababab-1111-4222-8333-444444444444",
    status: "pending",
    job_id: "abababab-2222-4333-8444-555555555555",
    command_type: "shell_argv",
    selector_expression: "tag:provider:alpha && status:online",
    target_client_ids: ["agent-sfo-01", "agent-nyc-03"],
    target_count: 2,
    privileged: true,
    destructive: true,
    force_unprivileged: false,
    max_timeout_secs: 60,
    payload_hash: "c".repeat(64),
    request_fingerprint: "d".repeat(64),
    requester_id: "99999999-aaaa-4bbb-8ccc-000000000002",
    requester_username: "noc-operator",
    requester_role: "operator",
    requested_at: "2026-06-02T10:12:00Z",
    request_reason: "Restart app service during maintenance window",
    risk: "destructive",
    decision_by: null,
    decision_username: null,
    decision_reason: null,
    decided_at: null,
  },
];

const commandTemplates: CommandTemplateRecord[] = [
  {
    actor_id: null,
    built_in: true,
    command_type: "shell_argv",
    created_at: "builtin",
    defaults: {
      confirmed: false,
      destructive: false,
      force_unprivileged: false,
      max_timeout_secs: 30,
    },
    display_group: "shell",
    id: "00000000-0000-4100-8000-000000000001",
    name: "Default shell command",
    operation: { argv: ["/usr/bin/uptime"], pty: false, type: "shell" },
    scope_kind: "global",
    scope_value: null,
    updated_at: "builtin",
  },
  {
    actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
    built_in: false,
    command_type: "shell_argv",
    created_at: "2026-05-31T10:04:00Z",
    defaults: { max_timeout_secs: 30 },
    display_group: "shell",
    id: "46464646-5656-4789-8abc-defdefdefdef",
    name: "edge-health-check",
    operation: { argv: ["uptime"], pty: false, type: "shell" },
    scope_kind: "tag",
    scope_value: "provider:alpha",
    updated_at: "2026-05-31T10:04:00Z",
  },
];

const schedules = [
  {
    catch_up_limit: 1,
    catch_up_policy: "run_once",
    command_type: "shell_argv",
    created_at: "2026-05-31T09:00:00Z",
    cron_expr: "0 * * * *",
    cadence_error: null,
    enabled: true,
    failure_count: 0,
    id: "51515151-6161-4717-8abc-defdefdefdef",
    last_error: null,
    last_run_at: "2026-05-31T10:00:00Z",
    max_failures: 3,
    name: "edge-health-hourly",
    next_run_at: "2026-05-31T11:00:00Z",
    next_runs: [
      "2026-05-31T11:00:00Z",
      "2026-05-31T12:00:00Z",
      "2026-05-31T13:00:00Z",
      "2026-05-31T14:00:00Z",
      "2026-05-31T15:00:00Z",
    ],
    operation: { argv: ["uptime"], pty: false, type: "shell" },
    retry_delay_secs: 300,
    run_on: "all_at_once",
    selector_expression: "id:agent-sfo-01 || provider:alpha",
    target_client_ids: ["agent-sfo-01", "agent-fra-02"],
    timezone: "UTC",
  },
];

const agentUpdateReleases = [
  {
    actor_id: null,
    artifact_sha256_hex: "d".repeat(64),
    artifact_url_sha256_hex: "f".repeat(64),
    channel: "stable",
    created_at: "2026-05-31T10:08:55Z",
    id: "23232323-3434-4567-8abc-defdefdefdef",
    name: "vpsman-agent",
    notes: "external smoke metadata",
    rollback_artifact_sha256_hex: null,
    rollback_artifact_url_sha256_hex: null,
    rollback_size_bytes: null,
    size_bytes: 1024,
    status: "published_external",
    version: "0.1.0",
  },
];

const networkJobOutputs = {
  [networkSpeedJobId]: [
    {
      client_id: "agent-sfo-01",
      created_at: "2026-05-31T10:09:00Z",
      data_base64: statusOutput({
        bytes: 4194304,
        client_id: "agent-sfo-01",
        direction: "right_to_left",
        duration_secs: 3,
        elapsed_ms: 3000,
        interface: "tunab",
        max_bytes: 16777216,
        peer_client_id: "agent-fra-02",
        plan: "sfo-fra-gre",
        port: 5201,
        probe: "tcp_throughput",
        rate_limit_kbps: 100000,
        receiver_client_id: "agent-sfo-01",
        role: "server",
        sender_client_id: "agent-fra-02",
        server_address: "10.255.0.0",
        server_side: "left",
        success: true,
        throughput_intervals: [
          { bytes: 1310720, end_ms: 1000, start_ms: 0, throughput_mbps: 10.49 },
          {
            bytes: 1441792,
            end_ms: 2000,
            start_ms: 1000,
            throughput_mbps: 11.53,
          },
          {
            bytes: 1441792,
            end_ms: 3000,
            start_ms: 2000,
            throughput_mbps: 11.53,
          },
        ],
        throughput_max_mbps: 11.53,
        throughput_min_mbps: 10.49,
        throughput_mbps: 11.18,
        type: "network_speed_test",
      }),
      done: true,
      exit_code: 0,
      job_id: networkSpeedJobId,
      seq: 0,
      stream: "status",
    },
    {
      client_id: "agent-fra-02",
      created_at: "2026-05-31T10:09:00Z",
      data_base64: statusOutput({
        bytes: 4194304,
        client_id: "agent-fra-02",
        direction: "right_to_left",
        duration_secs: 3,
        elapsed_ms: 3000,
        interface: "tunab",
        max_bytes: 16777216,
        peer_client_id: "agent-sfo-01",
        plan: "sfo-fra-gre",
        port: 5201,
        probe: "tcp_throughput",
        rate_limit_kbps: 100000,
        receiver_client_id: "agent-sfo-01",
        role: "client",
        sender_client_id: "agent-fra-02",
        server_address: "10.255.0.0",
        server_side: "left",
        success: true,
        throughput_intervals: [
          { bytes: 1310720, end_ms: 1000, start_ms: 0, throughput_mbps: 10.49 },
          {
            bytes: 1441792,
            end_ms: 2000,
            start_ms: 1000,
            throughput_mbps: 11.53,
          },
          {
            bytes: 1441792,
            end_ms: 3000,
            start_ms: 2000,
            throughput_mbps: 11.53,
          },
        ],
        throughput_max_mbps: 11.53,
        throughput_min_mbps: 10.49,
        throughput_mbps: 11.18,
        type: "network_speed_test",
      }),
      done: true,
      exit_code: 0,
      job_id: networkSpeedJobId,
      seq: 1,
      stream: "status",
    },
  ],
  [networkProbeJobId]: [
    {
      client_id: "agent-sfo-01",
      created_at: "2026-05-31T10:08:00Z",
      data_base64: statusOutput({
        address_family: "ipv4",
        client_id: "agent-sfo-01",
        count: 4,
        healthy: true,
        interface: "tunab",
        interval_ms: 700,
        latency_avg_ms: 12.4,
        latency_max_ms: 14.8,
        latency_mdev_ms: 1.1,
        latency_min_ms: 10.9,
        measured_unix: 1780222080,
        packet_loss_ratio: 0.0025,
        parsed: {
          healthy: true,
          latency_avg_ms: 12.4,
          latency_max_ms: 14.8,
          latency_mdev_ms: 1.1,
          latency_min_ms: 10.9,
          packet_loss_ratio: 0.0025,
          received: 4,
          transmitted: 4,
        },
        peer_client_id: "agent-fra-02",
        plan: "sfo-fra-gre",
        probe: "icmp_ping",
        reason: null,
        received: 4,
        side: "left",
        source: "manual",
        stale_after_secs: 180,
        target: "10.255.0.1",
        transmitted: 4,
        type: "tunnel_reachability",
      }),
      done: true,
      exit_code: 0,
      job_id: networkProbeJobId,
      seq: 0,
      stream: "status",
    },
  ],
  [networkStatusJobId]: [
    {
      client_id: "agent-sfo-01",
      created_at: "2026-05-31T10:07:00Z",
      data_base64: statusOutput({
        applied: true,
        client_id: "agent-sfo-01",
        interface: "tunab",
        malformed: false,
        peer_client_id: "agent-fra-02",
        plan: "sfo-fra-gre",
        scope: "declared_plan_only",
        runtime: {
          manager: "agent_builtin",
          interface: { exists: true, operstate: "up" },
          desired_interfaces: [
            { interface: "tunab", exists: true, operstate: "up" },
          ],
          declared_stale_interfaces: [],
          adapter: null,
          summary: { applied: true, reason: "declared_runtime_matches" },
        },
        side: "left",
        type: "network_status",
      }),
      done: true,
      exit_code: 0,
      job_id: networkStatusJobId,
      seq: 0,
      stream: "status",
    },
  ],
  [externalNetworkStatusJobId]: [
    {
      client_id: "agent-fra-02",
      created_at: "2026-05-31T10:07:30Z",
      data_base64: statusOutput({
        applied: false,
        client_id: "agent-fra-02",
        interface: "ovpn42",
        malformed: false,
        peer_client_id: "agent-sfo-01",
        plan: "external-openvpn-observed",
        scope: "declared_plan_only",
        runtime: {
          manager: "external_observed",
          interface: { exists: true, operstate: "up" },
          desired_interfaces: [],
          declared_stale_interfaces: [],
          adapter: { configured: false, reason: "external_observed" },
          summary: {
            adapter_state: "observed_only",
            drift: false,
            healthy: true,
            manager: "external_observed",
            reasons: [],
            status: "observed",
          },
        },
        side: "right",
        type: "network_status",
      }),
      done: true,
      exit_code: 0,
      job_id: externalNetworkStatusJobId,
      seq: 0,
      stream: "status",
    },
  ],
};

const sfoFraTopologyIdentityHash = "a".repeat(64);
const externalTopologyIdentityHash = "b".repeat(64);

const networkObservations = [
  {
    address_family: null,
    bytes: 4194304,
    client_id: "agent-fra-02",
    endpoint_side: "right",
    healthy: true,
    id: "70707070-aaaa-4bbb-8ccc-dddddddddddd",
    interface_name: "tunab",
    job_id: networkSpeedJobId,
    kind: "network_speed_test",
    latency_max_ms: null,
    latency_mdev_ms: null,
    latency_min_ms: null,
    latency_avg_ms: null,
    metadata: {},
    observed_at: "2026-05-31T10:09:00Z",
    packet_loss_ratio: null,
    peer_client_id: "agent-sfo-01",
    plan_id: tunnelPlans[0].id,
    plan_name: "sfo-fra-gre",
    reason: null,
    received: null,
    received_at: "2026-05-31T10:09:00Z",
    role: "client",
    seq: 1,
    source: "manual",
    stale_after_secs: null,
    target: "10.255.0.0:5201",
    topology_identity_hash: sfoFraTopologyIdentityHash,
    transmitted: null,
    throughput_mbps: 10.1,
  },
  {
    address_family: "ipv4",
    bytes: null,
    client_id: "agent-sfo-01",
    endpoint_side: "left",
    healthy: true,
    id: "90909090-aaaa-4bbb-8ccc-dddddddddddd",
    interface_name: "tunab",
    job_id: networkProbeJobId,
    kind: "tunnel_reachability",
    latency_max_ms: 14.8,
    latency_mdev_ms: 1.1,
    latency_min_ms: 10.9,
    latency_avg_ms: 12.4,
    metadata: {},
    observed_at: "2026-05-31T10:08:00Z",
    packet_loss_ratio: 0.0025,
    peer_client_id: "agent-fra-02",
    plan_id: tunnelPlans[0].id,
    plan_name: "sfo-fra-gre",
    reason: null,
    received: 4,
    received_at: "2026-05-31T10:08:00Z",
    role: null,
    seq: 0,
    source: "manual",
    stale_after_secs: 180,
    target: "10.255.0.1",
    topology_identity_hash: sfoFraTopologyIdentityHash,
    transmitted: 4,
    throughput_mbps: null,
  },
  {
    address_family: "ipv4",
    bytes: null,
    client_id: "agent-fra-02",
    endpoint_side: "right",
    healthy: false,
    id: "92929292-aaaa-4bbb-8ccc-dddddddddddd",
    interface_name: "tunab",
    job_id: null,
    kind: "tunnel_reachability",
    latency_avg_ms: null,
    latency_max_ms: null,
    latency_mdev_ms: null,
    latency_min_ms: null,
    metadata: { source: "automatic", type: "tunnel_reachability" },
    observed_at: "2026-05-31T10:09:30Z",
    packet_loss_ratio: 1,
    peer_client_id: "agent-sfo-01",
    plan_id: tunnelPlans[0].id,
    plan_name: "sfo-fra-gre",
    reason: "no_reply",
    received: 0,
    received_at: "2026-05-31T10:09:31Z",
    role: "endpoint",
    seq: null,
    source: "automatic",
    stale_after_secs: 180,
    target: "10.255.0.0",
    topology_identity_hash: sfoFraTopologyIdentityHash,
    transmitted: 3,
    throughput_mbps: null,
  },
  {
    address_family: null,
    bytes: null,
    client_id: "agent-fra-02",
    endpoint_side: "right",
    healthy: true,
    id: "91919191-aaaa-4bbb-8ccc-dddddddddddd",
    interface_name: "ovpn42",
    job_id: externalNetworkStatusJobId,
    kind: "network_status",
    latency_max_ms: null,
    latency_mdev_ms: null,
    latency_min_ms: null,
    latency_avg_ms: null,
    metadata: {
      applied: false,
      runtime: {
        summary: {
          adapter_state: "observed_only",
          drift: false,
          healthy: true,
          manager: "external_observed",
          reasons: [],
          status: "observed",
        },
      },
    },
    observed_at: "2026-05-31T10:07:30Z",
    packet_loss_ratio: null,
    peer_client_id: "agent-sfo-01",
    plan_id: tunnelPlans[1].id,
    plan_name: "external-openvpn-observed",
    reason: null,
    received: null,
    received_at: "2026-05-31T10:07:30Z",
    role: null,
    seq: 0,
    source: "manual",
    stale_after_secs: null,
    target: null,
    topology_identity_hash: externalTopologyIdentityHash,
    transmitted: null,
    throughput_mbps: null,
  },
];

const networkTrends = [
  {
    automatic_count: 0,
    bytes_total: 4194304,
    client_id: "agent-fra-02",
    degraded_count: 0,
    healthy_count: 2,
    interface_name: "tunab",
    kind: "network_speed_test",
    latency_avg_ms: null,
    latency_max_ms: null,
    latency_min_ms: null,
    latest_observed_at: "2026-05-31T10:09:00Z",
    manual_count: 2,
    packet_loss_avg_ratio: null,
    peer_client_id: "agent-sfo-01",
    plan_id: tunnelPlans[0].id,
    plan_name: "sfo-fra-gre",
    sample_count: 2,
    topology_identity_hash: sfoFraTopologyIdentityHash,
    throughput_avg_mbps: 10.1,
    throughput_max_mbps: 11.8,
  },
  {
    automatic_count: 0,
    bytes_total: 0,
    client_id: "agent-sfo-01",
    degraded_count: 0,
    healthy_count: 3,
    interface_name: "tunab",
    kind: "tunnel_reachability",
    latency_avg_ms: 12.4,
    latency_max_ms: 14.8,
    latency_min_ms: 10.9,
    latest_observed_at: "2026-05-31T10:08:00Z",
    manual_count: 3,
    packet_loss_avg_ratio: 0.0025,
    peer_client_id: "agent-fra-02",
    plan_id: tunnelPlans[0].id,
    plan_name: "sfo-fra-gre",
    sample_count: 3,
    topology_identity_hash: sfoFraTopologyIdentityHash,
    throughput_avg_mbps: null,
    throughput_max_mbps: null,
  },
  {
    automatic_count: 1,
    bucket_secs: 300,
    bucket_start: "2026-05-31T10:05:00Z",
    bytes_total: 0,
    client_id: "agent-fra-02",
    degraded_count: 1,
    healthy_count: 0,
    interface_name: "tunab",
    kind: "tunnel_reachability",
    latency_avg_ms: null,
    latency_max_ms: null,
    latency_min_ms: null,
    latest_observed_at: "2026-05-31T10:09:30Z",
    manual_count: 0,
    packet_loss_avg_ratio: 1,
    peer_client_id: "agent-sfo-01",
    plan_id: tunnelPlans[0].id,
    plan_name: "sfo-fra-gre",
    sample_count: 1,
    retained: true,
    source_bucket_count: 1,
    effective_resolution_secs: 300,
    topology_identity_hash: sfoFraTopologyIdentityHash,
    throughput_avg_mbps: null,
    throughput_max_mbps: null,
  },
];

const topologyGraph = {
  edges: [
    {
      bandwidth_mbps: 100,
      cost_delta: 8,
      degraded_count: 0,
      enabled: true,
      health: "degraded",
      interface_name: "tunab",
      kind: "gre",
      latency_avg_ms: 12.4,
      latest_latency_avg_ms: 12.4,
      latest_packet_loss_ratio: 1,
      latest_speed_mbps: 10.1,
      latency_primary_family: "ipv4",
      latency_series_ms: [13.8, 12.9, 12.4],
      left_client_id: "agent-sfo-01",
      left_observed_at: "2026-05-31T10:02:00Z",
      left_runtime_reason: null,
      left_runtime_state: "healthy",
      left_reachability_observed_at: "2026-05-31T10:08:00Z",
      left_reachability_observation_id: "90909090-aaaa-4bbb-8ccc-dddddddddddd",
      left_reachability_latency_avg_ms: 12.4,
      left_reachability_reason: null,
      left_reachability_source: "manual",
      left_reachability_state: "reachable",
      left_tunnel_address: "10.255.0.0",
      ipv4_tunnel: { left: "10.255.0.0", right: "10.255.0.1", prefix_len: 31 },
      ipv6_tunnel: null,
      availability_reasons: [],
      unavailable_client_ids: [],
      adapter_state: "not_applicable",
      desired_missing_count: 0,
      kernel_link_probe_state: "success",
      kernel_namespace_covered: true,
      kernel_neighbor_probe_state: "success",
      kernel_route_probe_state: "success",
      neighbor_state: "healthy",
      packet_loss_avg_ratio: 0.0025,
      plan_id: tunnelPlans[0].id,
      plan_name: "sfo-fra-gre",
      reachability_state: "degraded",
      ospf_enabled: true,
      left_current_ospf_cost: 14,
      right_current_ospf_cost: 14,
      left_ospf_status: "verified",
      right_ospf_status: "verified",
      recommended_ospf_cost: 22,
      left_recommended_ospf_cost: 20,
      right_recommended_ospf_cost: 20,
      right_client_id: "agent-fra-02",
      right_observed_at: "2026-05-31T10:02:00Z",
      right_runtime_reason: null,
      right_runtime_state: "healthy",
      right_reachability_observed_at: "2026-05-31T10:09:30Z",
      right_reachability_observation_id: "92929292-aaaa-4bbb-8ccc-dddddddddddd",
      right_reachability_latency_avg_ms: null,
      right_reachability_reason: "latency_probe_missing_healthy_sample:3/3",
      right_reachability_source: "automatic",
      right_reachability_state: "probe_failed",
      right_tunnel_address: "10.255.0.1",
      routing_state: "healthy",
      runtime_reasons: [],
      runtime_state: "healthy",
      sample_count: 5,
      stale_present_count: 0,
      throughput_avg_mbps: 10.1,
      throughput_max_mbps: 11.8,
      topology_identity_hash: sfoFraTopologyIdentityHash,
      latest_observed_at: "2026-05-31T10:09:00Z",
    },
  ],
  end_unix: 1780222200,
  generated_at: "2026-05-31T10:10:00Z",
  nodes: [
    {
      healthy_tunnel_count: 0,
      client_id: "agent-sfo-01",
      degraded_tunnel_count: 1,
      display_name: "edge-sfo-01",
      latest_observed_at: "2026-05-31T10:09:00Z",
      status: "online",
      tags: ["provider:alpha", "country:US"],
      tunnel_count: 1,
    },
    {
      healthy_tunnel_count: 0,
      client_id: "agent-fra-02",
      degraded_tunnel_count: 1,
      display_name: "core-fra-02",
      latest_observed_at: "2026-05-31T10:09:00Z",
      status: "online",
      tags: ["bgp", "routing", "country:DE"],
      tunnel_count: 1,
    },
  ],
  start_unix: 1780135800,
};

const ospfRecommendations = [
  {
    configured_bandwidth_mbps: 100,
    confidence: "measured",
    cost_delta: 8,
    degraded_count: 0,
    evidence_summary:
      "12.4 ms avg; 0.25% loss; 10.1 Mbps avg, 11.8 Mbps max; 5 samples; latest 2026-05-31T10:09:00Z",
    effective_bandwidth_mbps: 10,
    interface_name: "tunab",
    latest_observed_at: "2026-05-31T10:09:00Z",
    latency_avg_ms: 12.4,
    left_client_id: "agent-sfo-01",
    packet_loss_avg_ratio: 0.0025,
    plan_id: tunnelPlans[0].id,
    plan_name: "sfo-fra-gre",
    plan_ospf_cost: 14,
    reason: "derived from persisted probe/speed-test trends",
    recommendation_id: "ospf-1234abcd5678ef90",
    recommended_ospf_cost: 22,
    left_recommended_ospf_cost: 20,
    right_recommended_ospf_cost: 20,
    right_client_id: "agent-fra-02",
    sample_count: 5,
    throughput_avg_mbps: 10.1,
    throughput_max_mbps: 11.8,
  },
];

export const ospfUpdatePlans = [
  {
    approval_scope: ["client:agent-sfo-01", "client:agent-fra-02"],
    change_summary:
      "Apply OSPF costs L 20 / R 20 through the two resolved endpoint updaters",
    confidence: "measured",
    control_mode: "reviewed",
    evidence: {
      configured_bandwidth_mbps: 100,
      degraded_count: 0,
      effective_bandwidth_mbps: 10,
      healthy_probe_streak: 3,
      latest_observed_at: "2026-05-31T10:09:00Z",
      latency_avg_ms: 12.4,
      packet_loss_avg_ratio: 0.0025,
      reason: "derived from persisted probe/speed-test trends",
      required_healthy_probe_streak: 2,
      sample_count: 5,
      throughput_avg_mbps: 10.1,
      throughput_max_mbps: 11.8,
    },
    interface_name: "tunab",
    left_client_id: "agent-sfo-01",
    left_updater_source: "configuration_preset",
    left_adapter_template_id: "66666666-6666-4666-8666-666666666666",
    left_adapter_template_name: "FRR OSPF updater",
    left_adapter_definition_hash: "c".repeat(64),
    left_current_ospf_cost: 14,
    left_ospf_status: "verified",
    maximum_cost_delta: 6,
    mutation_mode: "server_issued_adapter_jobs",
    plan_id: tunnelPlans[0].id,
    plan_name: "sfo-fra-gre",
    plan_revision: tunnelPlans[0].revision,
    privilege_required: true,
    recommendation_id: "ospf-1234abcd5678ef90",
    recommended_ospf_cost: 22,
    left_recommended_ospf_cost: 20,
    right_recommended_ospf_cost: 20,
    requires_approval: true,
    right_client_id: "agent-fra-02",
    right_updater_source: "plan_override",
    right_adapter_template_id: "55555555-5555-4555-8555-555555555555",
    right_adapter_template_name: "FRA routing cost",
    right_adapter_definition_hash: "d".repeat(64),
    right_current_ospf_cost: 14,
    right_ospf_status: "verified",
    status: "review_required",
    evidence_summary:
      "12.4 ms avg; 0.25% loss; 10.1 Mbps avg, 11.8 Mbps max; 5 samples; latest 2026-05-31T10:09:00Z",
  },
];

export async function installConsoleApiMock(
  page: Page,
  options: {
    accessBulkCoverage?: boolean;
    agentListOverride?: typeof agents;
    alertEvidenceSaturated?: boolean;
    alertDomainDuplicateCoverage?: boolean;
    alertLifecycleMalformed?: boolean;
    alertScopedGlobalCoverage?: boolean;
    alertStateCoverage?: boolean;
    fleetAlertBulkScale?: boolean;
    agentDeleteDelayMs?: number;
    agentDeleteFailedClientIds?: string[];
    agentDeleteRequestFailureClientIds?: string[];
    agentDeleteRequestFailure?: boolean;
    agentDeleteSyncJobIds?: string[];
    auditDetailOverride?: AuditLogRecord;
    auditLogsOverride?: AuditLogRecord[];
    backupPoliciesOverride?: BackupPolicyRecord[];
    backupArtifactsOverride?: typeof backupArtifacts;
    backupsOverride?: BackupRequestRecord[];
    bulkTagMutationDelayMs?: number;
    bulkTagScheduleImpacts?: TagMutationResponse["schedule_impacts"];
    bulkResolveDelayMs?: number;
    bulkResolveFailure?: boolean;
    configurationSourceApplyFailure?: boolean;
    configurationSourceSyncFailure?: boolean;
    dashboardLatestSampleAtOverride?: string;
    dashboardCountsTruncated?: boolean;
    dashboardSummaryOverride?: Partial<typeof dashboardOverview.summary>;
    fileTransferSourceArtifactsOverride?: typeof fileTransferSourceArtifacts;
    fileTransfersOverride?: typeof fileTransfers;
    fleetAlertStateFailure?: boolean;
    fleetAlertHistorySaturated?: boolean;
    ongoingAlertCount?: number;
    fleetAlertEventReviewFailure?: boolean;
    fleetAlertEventReviewRefreshAddsNew?: boolean;
    fleetAlertEventReviewSaturated?: boolean;
    fleetAlertEventReviewSaturatedCount?: number;
    fleetAlertEmptyTruncated?: boolean;
    /** Alerts, rules, webhooks and messages in the shape they are stored. */
    realisticAlerts?: boolean;
    fleetAlertSourceFailure?: "current" | "history" | "both";
    fleetAlertNotificationChannelsOverride?: FleetAlertNotificationChannelRecord[];
    requireRegisteredUpdates?: boolean;
    fleetSnapshotAfterDeleteDelayMs?: number;
    holdInitialFleetSnapshots?: boolean;
    holdInitialHomeSnapshot?: boolean;
    homeSnapshotSourceFailure?: "monitoring_cards" | "system_dashboard";
    recordPagesSaturated?: boolean;
    runtimeConfigApplyFailure?: boolean;
    failNextApplication?: Record<string,import("../../src/types").RuntimeRetryScope>;
    runtimeConfigBulkAgentCount?: number;
    runtimeConfigBulkPreviewStateDrift?: boolean;
    runtimeConfigBulkNoOpClientIds?: string[];
    runtimeConfigBulkStorageOnlyClientIds?: string[];
    runtimeConfigShadowedOverrideClientIds?: string[];
    runtimeConfigWorkspaceRefreshFailureAfterApply?: boolean;
    hostServiceInventoryOverride?: ReturnType<typeof hostServiceInventory>;
    hostStorageInventoryOverride?: ReturnType<typeof hostStorageInventory>;
    hostPackageUpdatePlansOverride?: ReturnType<typeof hostPackageUpdatePlans>;
    /** Output, stored request and servers of single jobs, by job id. */
    jobOutputsOverride?: Record<string, FixtureJobOutput[]>;
    jobRequestsOverride?: Record<string, { operation: unknown }>;
    commandTemplatesOverride?: CommandTemplateRecord[];
    jobTargetsOverride?: Record<string, JobTargetRecord[]>;
    jobRolloutsOverride?: JobRolloutRecord[];
    jobsOverride?: JobHistoryRecord[];
    jobTargetDelayMs?: number;
    monitoringCardsDelayMs?: number;
    monitoringCardsOverride?: MonitoringCardView[];
    monitoringNetworkRateExpectedOverride?: boolean;
    monitoringPingStateCoverage?: boolean;
    monitoringRangeOverride?: Partial<{
      effective_points: number;
      effective_resolution_secs: number;
      points: number;
      requested_step_secs: number;
      resolutions: Partial<{
        network: number;
        ping: number;
        resources: number;
        traffic: number;
      }>;
      source: string;
      step_secs: number;
      window: string;
    }>;
    networkSpeedSecondDispatchFailure?: boolean;
    networkAdapterDefinitionsOverride?: NetworkAdapterDefinitionRecord[];
    adapterTunnelPlans?: typeof tunnelPlans;
    ospfUpdatePlansOverride?: typeof ospfUpdatePlans;
    operatorRoleOverride?: "admin" | "operator" | "viewer";
    operatorScopesOverride?: string[];
    operatorAuthEventsOverride?: OperatorAuthEventRecord[];
    operatorSessionsOverride?: OperatorSessionRecord[];
    gatewaySessionsOverride?: GatewaySessionRecord[];
    clientKeyRevocationsOverride?: ClientKeyRevocationView[];
    privilegeVerificationDelayMs?: number;
    privilegeVerificationFailure?: "denied" | "unavailable";
    migrationLinksOverride?: MigrationLinkRecord[];
    restorePlansOverride?: RestorePlanRecord[];
    schedulesOverride?: Array<Partial<ScheduleRecord>>;
    storedAuthSession?: boolean;
    tagOrderStateOverride?: {
      namespace_natural_sort_enabled: boolean;
      tags: TagView[];
    };
    tagOrderUpdateDelayMs?: number;
    tagOrderUpdateFailure?: boolean;
    telemetryFailurePath?: "network-rates" | "rollups" | "tunnels";
    telemetryNetworkRateScales?: number[];
    trafficAccountingOverride?: Partial<(typeof trafficAccounting)[number]>;
    trafficAfterRuleChange?: Partial<TrafficAccountingRecord>;
    terminalSessionsOverride?: typeof terminalSessions;
    totpSetupDelayMs?: number;
    totpSetupOperatorIdOverride?: string;
    totpSetupSwitchSession?: boolean;
    portSpeedRulesDelayMs?: number;
    portSpeedRulesOverride?: VpsRuleValueRecord[];
    vpsRulesApplyDelayMs?: number;
    vpsRulesEffectiveDelayMsByClient?: Record<string, number>;
    vpsRulesEffectiveFailureClientIds?: string[];
    vpsRulesEffectiveGatedClientIds?: string[];
    vpsRuleValuesAdditional?: VpsRuleValueRecord[];
  } = {},
) {
  const privilegeSalt = Buffer.from("00112233445566778899aabbccddeeff", "hex");
  const privilegeSaltLength = Buffer.alloc(8);
  privilegeSaltLength.writeBigUInt64BE(BigInt(privilegeSalt.length));
  const schedulePrivilegeVerifierKey = Array.from(
    createHash("sha256")
      .update("vpsman-super-key-v1")
      .update(privilegeSaltLength)
      .update(privilegeSalt)
      .update("local-super-password")
      .digest(),
  );
  const saturatedFleetAlertEvents = Array.from(
    { length: options.fleetAlertEventReviewSaturatedCount ?? 201 },
    (_, index) => {
      const triggeredAt = new Date(
        Date.parse("2026-06-02T10:00:00Z") - index * 1_000,
      ).toISOString();
      return {
        ...fleetAlerts[8],
        id: `fleet-alert-event-review-${String(index).padStart(3, "0")}`,
        lifecycle: {
          ...fleetAlerts[8].lifecycle,
          last_confirmed_at: triggeredAt,
          triggered_at: triggeredAt,
        },
        observed_at: triggeredAt,
        operator_state: index === 0 ? "acknowledged" : "open",
        state_actor_id:
          index === 0 ? "99999999-aaaa-4bbb-8ccc-000000000001" : null,
        state_reason: index === 0 ? "fresh snapshot triage" : null,
        state_revision: index === 0 ? 1 : 0,
        state_updated_at: index === 0 ? "2026-06-02T10:00:01Z" : null,
        target_id: `fixture-terminal-job-${String(index).padStart(3, "0")}`,
        title:
          index === 200
            ? "Older incident beyond snapshot cap"
            : `Paged terminal incident ${String(index).padStart(3, "0")}`,
      };
    },
  );
  const scopedGlobalFleetAlert = {
    ...fleetAlerts[8],
    client_id: null,
    id: "fleet-alert-global-job-incident",
    operator_state: "open",
    severity: "warning",
    target_id: "fixture-global-job-01",
    title: "Whole-fleet job incident",
  };
  const unreadableEvent = {
    ...fleetAlerts[7],
    id: "fleet-alert-malformed-event-unknown",
    lifecycle: { ...fleetAlerts[7].lifecycle, state: "unknown" },
    operator_state: "open",
    title: "Malformed event lifecycle fixture",
  };
  await page.addInitScript(
    ({
      accessBulkCoverageFixture,
      agentListOverrideFixture,
      agentDeleteDelayMsFixture,
      agentDeleteFailedClientIdsFixture,
      agentDeleteRequestFailureClientIdsFixture,
      agentDeleteRequestFailureFixture,
      agentDeleteSyncJobIdsFixture,
      agentsFixture,
      agentUpdateReleasesFixture,
      auditDetailFixture,
      auditLogsFixture,
      artifactsFixture,
      backupPoliciesFixture,
      backupsFixture,
      bulkTagMutationDelayMsFixture,
      bulkTagScheduleImpactsFixture,
      bulkResolveDelayMsFixture,
      bulkResolveFailureFixture,
      configurationSourceApplyFailureFixture,
      configurationSourceSyncFailureFixture,
      dashboardOverviewFixture,
      dashboardLatestSampleAtOverrideFixture,
      dashboardCountsTruncatedFixture,
      dashboardSummaryOverrideFixture,
      systemDashboardFixture,
      configurationPresetsFixture,
      configurationSourcesFixture,
      networkAdapterDefinitionsFixture,
      runtimeConfigApplyStatesFixture,
      failNextApplication,
      runtimeConfigDefaultsFixture,
      runtimeFieldSchemaFixture,
      runtimeTunnelForcedFieldsFixture,
      runtimeConfigApplyFailureFixture,
      runtimeConfigBulkPreviewStateDriftFixture,
      runtimeConfigBulkNoOpClientIdsFixture,
      runtimeConfigBulkStorageOnlyClientIdsFixture,
      runtimeConfigShadowedOverrideClientIdsFixture,
      runtimeConfigWorkspaceRefreshFailureAfterApplyFixture,
      runtimeConfigPatchGeneratorsFixture,
      jobCommandTypeByOperationTypeFixture,
      commandTemplatesFixture,
      clientKeyRevocationsFixture,
      keyLifecycleReportFixture,
      fleetAlertNotificationChannelsFixture,
      fleetAlertNotificationsFixture,
      fleetAlertNotificationsTruncatedFixture,
      fleetAlertPoliciesFixture,
      fleetAlertHistoryFixture,
      fleetAlertHistoryTruncatedFixture,
      fleetAlertEventReviewFailureFixture,
      fleetAlertEventReviewRefreshAddsNewFixture,
      fleetAlertEventsFixture,
      fleetAlertsTruncatedFixture,
      fleetAlertSourceFailureFixture,
      fleetAlertStateFailureFixture,
      fleetAlertStatesFixture,
      fleetAlertsFixture,
      requireRegisteredUpdates,
      fleetSnapshotAfterDeleteDelayMsFixture,
      holdInitialFleetSnapshotsFixture,
      holdInitialHomeSnapshotFixture,
      homeSnapshotSourceFailureFixture,
      currentPolicyAlertsFixture,
      currentPolicyAlertsTruncatedFixture,
      policyAlertsFixture,
      policyAlertsTruncatedFixture,
      policyDryRunFixture,
      portForwardRulesFixture,
      fileTransferSourceArtifactsFixture,
      fileTransfersFixture,
      historyRetentionPoliciesFixture,
      hostProcessInventoryFixture,
      hostPackageUpdatePlansFixture,
      hostServiceInventoryFixture,
      hostStorageInventoryFixture,
      jobApprovalsFixture,
      jobRolloutsFixture,
      jobTargetDelayMsFixture,
      monitoringCardsDelayMsFixture,
      monitoringCardsOverrideFixture,
      monitoringNetworkRateExpectedOverrideFixture,
      monitoringPingStateCoverageFixture,
      monitoringRangeOverrideFixture,
      networkSpeedSecondDispatchFailureFixture,
      jobRequestsFixture,
      jobOutputsFixture,
      jobTargetsFixture,
      jobsFixture,
      networkObservationsFixture,
      networkObservationFieldsFixture,
      ospfRecommendationsFixture,
      ospfUpdatePlansFixture,
      networkTrendsFixture,
      operatorPreferencesFixture,
      operatorAuthEventsFixture,
      operatorSessionsFixture,
      gatewaySessionsFixture,
      operatorRoleOverrideFixture,
      operatorScopesOverrideFixture,
      privilegeVerificationDelayMsFixture,
      privilegeVerificationFailureFixture,
      schedulePrivilegeVerifierKeyFixture,
      processSupervisorInventoryFixture,
      schedulesFixture,
      migrationLinksFixture,
      restorePlansFixture,
      storedAuthSessionFixture,
      summaryFixture,
      suiteConfigKeysFixture,
      suiteConfigRedactedFixture,
      suiteConfigTomlFixture,
      suiteConfigValidationFixture,
      tagsFixture,
      tagOrderStateOverrideFixture,
      tagOrderUpdateDelayMsFixture,
      tagOrderUpdateFailureFixture,
      telemetryFailurePathFixture,
      telemetryNetworkRateScalesFixture,
      terminalSessionsFixture,
      totpSetupDelayMsFixture,
      totpSetupOperatorIdOverrideFixture,
      totpSetupSwitchSessionFixture,
      topologyGraphFixture,
      trafficAccountingFixture,
      trafficAccountingOverride,
      trafficAfterRuleChange,
      tunnelPlansFixture,
      portSpeedRulesDelayMsFixture,
      vpsRulesApplyDelayMsFixture,
      vpsRulesEffectiveDelayMsByClientFixture,
      vpsRulesEffectiveFailureClientIdsFixture,
      vpsRulesEffectiveGatedClientIdsFixture,
      vpsRuleValuesFixture,
      webhookDeliveriesFixture,
      webhookRulesFixture,
    }) => {
      // Anchor the default bill to the browser clock, including frozen-time tests.
      // Keep explicitly supplied periods fixed to exercise stale answers.
      {
        const now = new Date();
        const boundary = (month: number) =>
          Date.UTC(now.getUTCFullYear(), month, 14, 5);
        const month = now.getUTCMonth();
        const start = now.getTime() < boundary(month) ? month - 1 : month;
        const traffic = trafficAccountingFixture[0];
        if (trafficAccountingOverride?.reset_day !== -1) {
          traffic.cycle_start = new Date(boundary(start)).toISOString();
          traffic.cycle_end = new Date(boundary(start + 1)).toISOString();
        }
        traffic.last_sample_at = new Date(now.getTime() - 60_000).toISOString();
        traffic.updated_at = now.toISOString();
        Object.assign(traffic, trafficAccountingOverride);
      }
      if (storedAuthSessionFixture) {
        window.localStorage.setItem("vpsman.accessToken", "a".repeat(64));
        window.localStorage.setItem("vpsman.refreshToken", "b".repeat(64));
      }
      const originalFetch = window.fetch.bind(window);
      let fleetSnapshotsHeld = holdInitialFleetSnapshotsFixture;
      const fleetSnapshotWaiters: Array<() => void> = [];
      Object.defineProperty(window, "__vpsmanReleaseFleetSnapshots", {
        configurable: true,
        value: () => {
          fleetSnapshotsHeld = false;
          for (const resolve of fleetSnapshotWaiters.splice(0)) resolve();
        },
      });
      let homeSnapshotHeld = holdInitialHomeSnapshotFixture;
      const homeSnapshotWaiters: Array<() => void> = [];
      Object.defineProperty(window, "__vpsmanReleaseHomeSnapshot", {
        configurable: true,
        value: () => {
          homeSnapshotHeld = false;
          for (const resolve of homeSnapshotWaiters.splice(0)) resolve();
        },
      });
      const vpsRulesEffectiveGateResolvers = new Map<string, () => void>();
      const vpsRulesEffectiveGates = new Map(
        vpsRulesEffectiveGatedClientIdsFixture.map((clientId) => [
          clientId,
          new Promise<void>((resolve) => {
            vpsRulesEffectiveGateResolvers.set(clientId, resolve);
          }),
        ]),
      );
      (
        window as typeof window & {
          __releaseVpsRulesEffective?: (clientId: string) => void;
        }
      ).__releaseVpsRulesEffective = (clientId) => {
        vpsRulesEffectiveGateResolvers.get(clientId)?.();
        vpsRulesEffectiveGateResolvers.delete(clientId);
      };
      const runtimeTunnelConfig = (clientId: string, enabled: boolean) => ({
        client_id: clientId,
        desired: enabled ? "present" : "absent",
        error: null,
        job_id: enabled ? "4f100000-0000-4000-8000-000000000001" : null,
        status: enabled ? "queued" : "removed",
        updated_at: "2026-05-31T10:09:00Z",
      });
      const runtimeTunnelDispatch = (
        leftClientId: string,
        rightClientId: string,
      ) =>
        [leftClientId, rightClientId].map((clientId, index) => ({
          client_id: clientId,
          error: null,
          job_id: `4f200000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
          status: "queued",
        }));
      const setRuntimeTunnelConfig = (
        plan: Record<string, unknown>,
        enabled: boolean,
      ) => {
        const leftClientId = String(plan.left_client_id ?? "");
        const rightClientId = String(plan.right_client_id ?? "");
        plan.left_runtime_config = runtimeTunnelConfig(leftClientId, enabled);
        plan.right_runtime_config = runtimeTunnelConfig(rightClientId, enabled);
        return runtimeTunnelDispatch(leftClientId, rightClientId);
      };
      const targetCountsFromStatuses = (statuses: string[]) => {
        const counts = {
          agent_lost: 0,
          agent_timeout: 0,
          canceled: 0,
          completed: 0,
          control_timeout: 0,
          dispatching: 0,
          failed: 0,
          queued: 0,
          rejected: 0,
          running: 0,
          skipped: 0,
          total: statuses.length,
        };
        for (const status of statuses) {
          if (status in counts && status !== "total") {
            counts[status as keyof Omit<typeof counts, "total">] += 1;
          }
        }
        return counts;
      };
      const queuedTargetCounts = (total: number) =>
        targetCountsFromStatuses(Array.from({ length: total }, () => "queued"));
      const currentOperatorPreferences = { ...operatorPreferencesFixture };
      let currentSuiteConfigToml = suiteConfigTomlFixture;
      let suiteConfigVersion = 1;
      let mutableConfigurationPresets = configurationPresetsFixture.map(
        (record) => ({
          ...record,
          definition: structuredClone(record.definition),
        }),
      );
      // The control plane compares every server, also those a spec brings along.
      const comparedServers = new Set(
        configurationSourcesFixture.map((record) => record.client_id),
      );
      const otherSources = (agentListOverrideFixture ?? [])
        .filter((agent) => !comparedServers.has(agent.id))
        .flatMap((agent) =>
          configurationSourcesFixture
            .filter((record) => record.client_id === "agent-nyc-03")
            .map((record) => ({
              ...record,
              client_id: agent.id,
              runtime_sync: {
                reason: "The VPS acknowledged this effective configuration",
                state: "applied" as const,
              },
            })),
        );
      let mutableConfigurationSources = [
        ...configurationSourcesFixture,
        ...otherSources,
      ].map((record) => ({
        ...record,
        readiness: {
          ...record.readiness,
          evidence: structuredClone(record.readiness.evidence),
        },
        runtime_sync: { ...record.runtime_sync },
      }));
      let mutableNetworkAdapterDefinitions =
        networkAdapterDefinitionsFixture.map((record) => ({
          ...record,
          definition: structuredClone(record.definition),
        }));
      const networkAdapterReviews = new Map<string, {
        definition_id: string;
        updated_at: string;
        candidate: unknown;
        preview: NetworkAdapterPreviewResponse;
      }>();
      let networkAdapterReviewSequence = 0;
      const deletedAgentIds = new Set<string>();
      const deletedTunnelPlanIds = new Set<string>();
      const uptimeSourceWindow = window as typeof window & {
        __vpsmanTestTelemetryUptimesSource: {
          data: Array<{
            client_id: string;
            observed_at: string;
            uptime_secs: number;
          }> | null;
          error: string | null;
        };
      };
      uptimeSourceWindow.__vpsmanTestTelemetryUptimesSource = {
        data: [
          {
            client_id: "agent-sfo-01",
            observed_at: "2026-06-05T20:35:00Z",
            uptime_secs: 702_000,
          },
          {
            client_id: "agent-fra-02",
            observed_at: "2026-06-05T20:35:00Z",
            uptime_secs: 10_920,
          },
        ],
        error: null,
      };
      let mutablePortForwardRules = portForwardRulesFixture.map((rule) => ({
        ...rule,
        mappings: rule.mappings.map((mapping) => ({
          incoming: { ...mapping.incoming },
          target: { ...mapping.target },
        })),
      }));
      let telemetryNetworkRateRequestCount = 0;
      let monitoringCardsRequestCount = 0;
      let alertConfigurationMutationRevision = 0;
      let fleetAlertExternalChangePending = false;
      (
        window as unknown as {
          __vpsmanTriggerFleetAlertExternalChange: () => void;
        }
      ).__vpsmanTriggerFleetAlertExternalChange = () => {
        fleetAlertExternalChangePending = true;
      };
      const mutableHostPackageUpdatePlans = hostPackageUpdatePlansFixture.map(
        (plan) => ({
          ...plan,
          capability: plan.capability ? { ...plan.capability } : null,
          packages: plan.packages.map((item) => ({ ...item })),
        }),
      );
      const hostStorageStorageKey = "__vpsmanTestHostStorage";
      const persistedHostStorage = window.sessionStorage.getItem(
        hostStorageStorageKey,
      );
      if (persistedHostStorage) {
        Object.assign(
          hostStorageInventoryFixture,
          JSON.parse(persistedHostStorage),
        );
      }
      const persistHostStorage = () =>
        window.sessionStorage.setItem(
          hostStorageStorageKey,
          JSON.stringify(hostStorageInventoryFixture),
        );
      const rolloutStorageKey = "__vpsmanTestJobRollouts";
      const persistedJobRollouts =
        window.sessionStorage.getItem(rolloutStorageKey);
      let mutableJobRollouts = persistedJobRollouts
        ? (JSON.parse(persistedJobRollouts) as typeof jobRolloutsFixture)
        : jobRolloutsFixture.map((rollout) => ({
            ...rollout,
            canary_client_ids: [...rollout.canary_client_ids],
            targets: rollout.targets.map((target) => ({ ...target })),
          }));
      const persistJobRollouts = () =>
        window.sessionStorage.setItem(
          rolloutStorageKey,
          JSON.stringify(mutableJobRollouts),
        );
      const createdRolloutJobStorageKey = "__vpsmanTestCreatedRolloutJob";
      const persistedCreatedRolloutJob = window.sessionStorage.getItem(
        createdRolloutJobStorageKey,
      );
      if (persistedCreatedRolloutJob) {
        const createdJob = JSON.parse(
          persistedCreatedRolloutJob,
        ) as (typeof jobsFixture)[number];
        if (
          !(jobsFixture as Array<{ id: string }>).some(
            (job) => job.id === createdJob.id,
          )
        ) {
          jobsFixture.unshift(createdJob);
        }
      }
      const backendAgents = () =>
        agentsFixture.filter((agent) => !deletedAgentIds.has(agent.id));
      const dashboardAgents = () =>
        (agentListOverrideFixture ?? agentsFixture).filter(
          (agent) => !deletedAgentIds.has(agent.id),
        );
      const visibleAgents = () => dashboardAgents();
      let currentTagOrderState = structuredClone(
        tagOrderStateOverrideFixture ?? {
          namespace_natural_sort_enabled: false,
          tags: tagsFixture,
        },
      );
      let nextTagOrderGetGate: Promise<void> | null = null;
      let releaseNextTagOrderGet: (() => void) | null = null;
      let nextRuntimeConfigApplyGate: Promise<void> | null = null;
      let releaseNextRuntimeConfigApply: (() => void) | null = null;
      let nextBulkResolveGate: Promise<void> | null = null;
      let releaseNextBulkResolve: (() => void) | null = null;
      let terminalInputAcksHeld = false;
      const heldTerminalInputAcks: Array<() => void> = [];
      Object.defineProperty(window, "__vpsmanSetTagOrderState", {
        configurable: true,
        value: (state: typeof currentTagOrderState) => {
          currentTagOrderState = structuredClone(state);
        },
      });
      Object.defineProperty(window, "__vpsmanGateNextTagOrderGet", {
        configurable: true,
        value: () => {
          nextTagOrderGetGate = new Promise<void>((resolve) => {
            releaseNextTagOrderGet = resolve;
          });
        },
      });
      Object.defineProperty(window, "__vpsmanReleaseTagOrderGet", {
        configurable: true,
        value: () => {
          releaseNextTagOrderGet?.();
          releaseNextTagOrderGet = null;
        },
      });
      Object.defineProperty(window, "__vpsmanGateNextRuntimeConfigApply", {
        configurable: true,
        value: () => {
          nextRuntimeConfigApplyGate = new Promise<void>((resolve) => {
            releaseNextRuntimeConfigApply = resolve;
          });
        },
      });
      Object.defineProperty(window, "__vpsmanReleaseRuntimeConfigApply", {
        configurable: true,
        value: () => {
          releaseNextRuntimeConfigApply?.();
          releaseNextRuntimeConfigApply = null;
        },
      });
      Object.defineProperty(window, "__vpsmanGateNextBulkResolve", {
        configurable: true,
        value: () => {
          nextBulkResolveGate = new Promise<void>((resolve) => {
            releaseNextBulkResolve = resolve;
          });
        },
      });
      Object.defineProperty(window, "__vpsmanReleaseNextBulkResolve", {
        configurable: true,
        value: () => {
          releaseNextBulkResolve?.();
          releaseNextBulkResolve = null;
        },
      });
      Object.defineProperty(window, "__vpsmanGateTerminalInputAcks", {
        configurable: true,
        value: () => {
          terminalInputAcksHeld = true;
        },
      });
      Object.defineProperty(window, "__vpsmanReleaseTerminalInputAcks", {
        configurable: true,
        value: () => {
          terminalInputAcksHeld = false;
          for (const dispatchAck of heldTerminalInputAcks.splice(0)) {
            dispatchAck();
          }
        },
      });
      const visibleTunnelPlans = () =>
        tunnelPlansFixture.filter(
          (plan) =>
            !deletedTunnelPlanIds.has(plan.id) &&
            !deletedAgentIds.has(plan.left_client_id) &&
            !deletedAgentIds.has(plan.right_client_id),
        );
      const adapterAffectedResources = (
        definition: NetworkAdapterDefinitionRecord,
      ): NetworkAdapterPreviewResponse["affected_resources"] => {
        if (definition.adapter_kind === "port_forward") {
          return mutablePortForwardRules
            .filter(
              (rule) =>
                rule.adapter_definition_id === definition.id &&
                (!rule.deleted_at ||
                  (!rule.removal_confirmed_at && !rule.forgotten_at)),
            )
            .map((rule) => ({
              kind: "port_forward",
              resource_id: rule.id,
              resource_name: rule.name,
              client_ids: [rule.client_id],
              revision: rule.revision,
              protocol: rule.protocol,
              mapping_count: rule.mappings.length,
              endpoints: [],
              enabled: rule.enabled && !rule.deleted_at,
              cleanup_pending: Boolean(
                rule.deleted_at && !rule.removal_confirmed_at,
              ),
            }));
        }
        return visibleTunnelPlans().flatMap((plan) => {
          const config = asFixtureRecord(
            definition.adapter_kind === "routing_cost"
              ? plan.plan.ospf
              : asFixtureRecord(plan.plan)?.runtime_control,
          );
          const clientIds = [
            config?.left_adapter_template_id === definition.id
              ? plan.left_client_id
              : null,
            config?.right_adapter_template_id === definition.id
              ? plan.right_client_id
              : null,
          ].filter((id): id is string => id !== null);
          return clientIds.length
            ? [
                {
                  kind: definition.adapter_kind,
                  resource_id: plan.id,
                  resource_name: plan.name,
                  client_ids: clientIds,
                  revision: plan.revision,
                  endpoints: (["left", "right"] as const).flatMap((side) =>
                    config?.[side + "_adapter_template_id"] === definition.id
                      ? [
                          {
                            side,
                            client_id:
                              side === "left"
                                ? plan.left_client_id
                                : plan.right_client_id,
                            peer_id:
                              side === "left"
                                ? plan.right_client_id
                                : plan.left_client_id,
                            verification:
                              definition.adapter_kind === "routing_cost"
                                ? side === "left"
                                  ? plan.left_ospf_status
                                  : plan.right_ospf_status
                                : null,
                            observed_cost:
                              definition.adapter_kind === "routing_cost"
                                ? side === "left"
                                  ? plan.left_current_ospf_cost
                                  : plan.right_current_ospf_cost
                                : null,
                          },
                        ]
                      : [],
                  ),
                  enabled: plan.enabled,
                  cleanup_pending: false,
                },
              ]
            : [];
        });
      };
      const visibleTopologyGraph = () => {
        const visiblePlanIds = new Set(
          visibleTunnelPlans().map((plan) => plan.id),
        );
        const edges = topologyGraphFixture.edges.filter((edge) =>
          visiblePlanIds.has(edge.plan_id),
        );
        const visibleNodeIds = new Set(
          edges.flatMap((edge) => [edge.left_client_id, edge.right_client_id]),
        );
        return {
          ...topologyGraphFixture,
          edges,
          nodes: topologyGraphFixture.nodes.filter((node) =>
            visibleNodeIds.has(node.client_id),
          ),
        };
      };
      const requests = {
        backupArtifactHandoffs: [] as unknown[],
        backupPolicies: [] as unknown[],
        backupPolicyUpdates: [] as unknown[],
        backupPolicyPrunes: [] as unknown[],
        agentDeletes: [] as unknown[],
        agentSuspensions: [] as unknown[],
        bulkTagMutations: [] as unknown[],
        tagDeletes: [] as unknown[],
        tagOrderReads: [] as unknown[],
        tagOrderUpdates: [] as unknown[],
        bulkResolve: [] as unknown[],
        runtimeConfigPatches: [] as unknown[],
        runtimeConfigRetries: [] as unknown[],
        configurationPresetMutations: [] as unknown[],
        configurationSourceOverrides: [] as unknown[],
        networkAdapterMutations: [] as unknown[],
        runtimeConfigPatchGenerators: [] as unknown[],
        agentIdentities: [] as unknown[],
        clientKeyRevocations: [] as unknown[],
        fleetAlertNotificationDispatches: [] as unknown[],
        fleetAlertNotificationProcesses: [] as unknown[],
        fleetAlertNotificationChannels: [] as unknown[],
        fleetAlertPolicies: [] as unknown[],
        fleetAlertEventReviews: [] as unknown[],
        alertPages: [] as unknown[],
        fleetAlertResolutions: [] as unknown[],
        fleetAlertStates: [] as unknown[],
        fleetSnapshotReads: [] as unknown[],
        fileBrowserJobs: [] as unknown[],
        fileTransferHandoffs: [] as unknown[],
        fileTransferSourceUploads: [] as unknown[],
        historyRetentionPolicies: [] as unknown[],
        historyRetentionPrunes: [] as unknown[],
        jobs: [] as unknown[],
        jobTargetStatusReads: [] as unknown[],
        jobApprovals: [] as unknown[],
        jobApprovalDecisions: [] as unknown[],
        jobRolloutActions: [] as unknown[],
        jobOutputComparisons: [] as unknown[],
        commandTemplates: [] as unknown[],
        migrationLinks: [] as unknown[],
        operatorActions: [] as unknown[],
        operatorPreferences: [] as unknown[],
        privilegeVerifications: [] as unknown[],
        portForwardRules: [] as unknown[],
        restorePlans: [] as unknown[],
        scheduleActions: [] as unknown[],
        scheduleEventPreviews: [] as unknown[],
        schedulePrivilegeChecks: [] as unknown[],
        schedules: [] as unknown[],
        suiteConfigs: [] as unknown[],
        suiteConfigReads: 0,
        terminalControlAcks: [] as unknown[],
        terminalControls: [] as unknown[],
        totpSetups: [] as unknown[],
        tunnelPlanAllocations: [] as unknown[],
        tunnelPlanEnabledMutations: [] as unknown[],
        tunnelPlanConnectionAssessments: [] as unknown[],
        tunnelPlanDeletes: [] as unknown[],
        tunnelPlanEvidenceClears: [] as unknown[],
        tunnelPlanOspfCostUpdates: [] as unknown[],
        tunnelPlanOspfStatusChecks: [] as unknown[],
        tunnelPlans: [] as unknown[],
        vpsRules: [] as unknown[],
        webhookDeliveryRotations: [] as unknown[],
        webhookRuleDispatches: [] as unknown[],
        webhookRuleDryRuns: [] as unknown[],
        webhookRuleProcesses: [] as unknown[],
        webhookRules: [] as unknown[],
      };
      let networkSpeedDispatchCount = 0;
      Object.defineProperty(window, "__vpsmanTestRequests", {
        configurable: true,
        value: requests,
      });
      const runtimeOverridesByClient = new Map<string, Record<string, unknown>>(
        [
          [
            "agent-sfo-01",
            {
              network: { runtime_ip_argv: [] },
              telemetry_interval_secs: 45,
            },
          ],
        ],
      );
      for (const clientId of runtimeConfigShadowedOverrideClientIdsFixture) {
        const saved = runtimeOverridesByClient.get(clientId) ?? {};
        runtimeOverridesByClient.set(clientId, {
          ...saved,
          network: {
            ...(saved.network as Record<string, unknown> | undefined),
            apply_enabled: false,
          },
        });
      }
      const runtimeOverrideReasonByClient = new Map<string, string>([
        ["agent-sfo-01", "Lower-latency monitoring"],
      ]);
      const runtimeOverrideRevisionByClient = new Map<string, string>([
        ["agent-sfo-01", "4"],
      ]);
      const runtimeWorkspaceRefreshFailures = new Set<string>();
      const mergeRuntimeFixture = (
        inherited: Record<string, unknown>,
        override: Record<string, unknown>,
      ): Record<string, unknown> => {
        const merged = structuredClone(inherited);
        for (const [key, value] of Object.entries(override)) {
          const inheritedValue = merged[key];
          merged[key] =
            value &&
            typeof value === "object" &&
            !Array.isArray(value) &&
            inheritedValue &&
            typeof inheritedValue === "object" &&
            !Array.isArray(inheritedValue)
              ? mergeRuntimeFixture(
                  inheritedValue as Record<string, unknown>,
                  value as Record<string, unknown>,
                )
              : structuredClone(value);
        }
        return merged;
      };
      const runtimeFixtureChanges = (
        before: unknown,
        after: unknown,
        path = "",
      ): Array<{
        after: unknown;
        before: unknown;
        kind: string;
        path: string;
        pointer: string;
      }> => {
        if (JSON.stringify(before) === JSON.stringify(after)) return [];
        if (
          before &&
          after &&
          typeof before === "object" &&
          typeof after === "object" &&
          !Array.isArray(before) &&
          !Array.isArray(after)
        ) {
          const keys = new Set([
            ...Object.keys(before as Record<string, unknown>),
            ...Object.keys(after as Record<string, unknown>),
          ]);
          return [...keys].flatMap((key) =>
            runtimeFixtureChanges(
              (before as Record<string, unknown>)[key],
              (after as Record<string, unknown>)[key],
              path ? `${path}.${key}` : key,
            ),
          );
        }
        return [
          {
            after: after ?? null,
            before: before ?? null,
            kind:
              before === undefined
                ? "added"
                : after === undefined
                  ? "removed"
                  : "changed",
            path,
            pointer: `/${path.replace(/\./g, "/")}`,
          },
        ];
      };
      const runtimeOverrideHasPath = (
        value: Record<string, unknown>,
        path: string,
      ) => {
        let current: unknown = value;
        for (const segment of path.split(".")) {
          if (
            !current ||
            typeof current !== "object" ||
            Array.isArray(current) ||
            !Object.prototype.hasOwnProperty.call(current, segment)
          ) {
            return false;
          }
          current = (current as Record<string, unknown>)[segment];
        }
        return true;
      };
      // Servers with a tunnel: the control plane decides three settings there.
      const hasTunnelPlan = (clientId: string) =>
        tunnelPlansFixture.some(
          (plan) =>
            plan.left_client_id === clientId ||
            plan.right_client_id === clientId,
        );
      const runtimeInheritedFor = (clientId: string) =>
        hasTunnelPlan(clientId)
          ? mergeRuntimeFixture(runtimeConfigDefaultsFixture, {
              network: {
                apply_enabled: true,
                runtime_reconcile_enabled: true,
                runtime_status_telemetry_enabled: true,
              },
            })
          : (runtimeConfigDefaultsFixture as Record<string, unknown>);
      const runtimeSchemaFor = (clientId: string) =>
        runtimeFieldSchemaFixture.map((field) =>
          hasTunnelPlan(clientId) &&
          runtimeTunnelForcedFieldsFixture.includes(field.path)
            ? {
                ...field,
                allowed_operations: [],
                editable: false,
                owner: "control_plane",
                owner_link: "/network",
              }
            : field,
        );
      const setRuntimePath = (
        target: Record<string, unknown>,
        path: string[],
        value: unknown,
      ) => {
        let cursor = target;
        for (const segment of path.slice(0, -1)) {
          cursor[segment] ??= {};
          cursor = cursor[segment] as Record<string, unknown>;
        }
        cursor[path[path.length - 1]] = value;
      };
      /** Leaves a sparse document without empty sections, as it is stored. */
      const deleteRuntimePath = (
        target: Record<string, unknown>,
        path: string[],
      ) => {
        const [head, ...rest] = path;
        const child = target[head];
        if (rest.length === 0) delete target[head];
        else if (child && typeof child === "object" && !Array.isArray(child)) {
          deleteRuntimePath(child as Record<string, unknown>, rest);
          if (Object.keys(child).length === 0) delete target[head];
        }
      };
      const runtimeLeaves = (
        value: Record<string, unknown>,
        path = "",
      ): Array<{ path: string; value: unknown }> =>
        Object.entries(value).flatMap(([key, entry]) => {
          const at = path ? `${path}.${key}` : key;
          return entry &&
            typeof entry === "object" &&
            !Array.isArray(entry) &&
            Object.keys(entry).length > 0
            ? runtimeLeaves(entry as Record<string, unknown>, at)
            : [{ path: at, value: entry }];
        });
      const runtimeToml = (
        value: Record<string, unknown>,
        path: string[] = [],
      ): string => {
        const own: string[] = [];
        const sections: string[] = [];
        for (const [key, entry] of Object.entries(value)) {
          if (entry && typeof entry === "object" && !Array.isArray(entry)) {
            sections.push(
              runtimeToml(entry as Record<string, unknown>, [...path, key]),
            );
          } else own.push(`${key} = ${JSON.stringify(entry)}`);
        }
        const head =
          path.length > 0 && own.length > 0 ? [`[${path.join(".")}]`] : [];
        return [[...head, ...own].join("\n"), ...sections]
          .filter(Boolean)
          .join("\n\n");
      };
      /** Sections and one `key = value` per line: all the console writes. */
      const parseRuntimeToml = (
        text: string,
      ): Record<string, unknown> | null => {
        const root: Record<string, unknown> = {};
        let section: string[] = [];
        for (const raw of text.split(/\r?\n/u)) {
          const line = raw.trim();
          if (!line || line.startsWith("#")) continue;
          const table = line.match(/^\[([a-z0-9_.]+)\]$/u);
          if (table) {
            section = table[1].split(".");
            continue;
          }
          const at = line.indexOf("=");
          if (at < 1) return null;
          const value =
            /^\s*("(?:[^"\\]|\\.)*"|\[[^\]]*\]|[^#]*)/u.exec(
              line.slice(at + 1),
            )?.[1] ?? "";
          try {
            setRuntimePath(
              root,
              [...section, ...line.slice(0, at).trim().split(".")],
              JSON.parse(value.trim()),
            );
          } catch {
            return null;
          }
        }
        return root;
      };
      /**
       * The keys a new control plane file changes. Null when the control plane
       * refuses it: an unknown name, or a number outside its range. Which one
       * it was, the answer never says.
       */
      const suiteConfigChanges = (toml: string): string[] | null => {
        const next = parseRuntimeToml(toml);
        if (!next || next.version !== 1) return null;
        const ranges: Record<string, [number, number]> = {
          "capacity.api_db_pool": [1, 256],
          "capacity.dispatcher_batch": [1, 500],
          "capacity.dispatcher_in_flight": [1, 512],
          "capacity.gateway_telemetry_in_flight": [1, 512],
          "capacity.worker_db_pool": [1, 256],
        };
        for (const { path, value } of runtimeLeaves(next)) {
          const range = ranges[path];
          if (path !== "version" && !suiteConfigKeysFixture.includes(path)) {
            return null;
          }
          if (
            range &&
            (typeof value !== "number" || value < range[0] || value > range[1])
          ) {
            return null;
          }
        }
        return runtimeFixtureChanges(
          parseRuntimeToml(currentSuiteConfigToml),
          next,
        ).map((change) => change.path);
      };
      /** The operations of one change for many servers, or null if unreadable. */
      const parseRuntimePatch = (patch: string) => {
        const deletions: Array<{
          operation: string;
          path: string;
          value?: unknown;
        }> = [];
        const settings: string[] = [];
        for (const line of patch.split(/\r?\n/u)) {
          const deletion = line.trim().match(/^-(\[?)([a-z][a-z0-9_.]*)\]?$/u);
          if (deletion) {
            deletions.push({
              operation: deletion[1] ? "delete_table" : "delete_field",
              path: deletion[2],
            });
          } else settings.push(line);
        }
        const values = parseRuntimeToml(settings.join("\n"));
        const operations = values && [
          ...runtimeLeaves(values).map((leaf) => ({
            operation: "set",
            ...leaf,
          })),
          ...deletions,
        ];
        return operations && operations.length > 0 ? operations : null;
      };
      const runtimeApplyStates = runtimeConfigApplyStatesFixture.map(
        (state) => ({ ...state }) as Record<string, unknown>,
      );
      /** Servers this mock has sent something to since the page was opened. */
      const runtimeSentClientIds = new Set<string>();
      let runtimeSyncCount = 0;
      const queueRuntimeSync = (clientIds: string[], reason: string) => {
        for (const clientId of clientIds) {
          runtimeSyncCount += 1;
          runtimeSentClientIds.add(clientId);
          let state = runtimeApplyStates.find(
            (entry) => entry.client_id === clientId,
          );
          if (!state) {
            state = {
              applied_at: null,
              applied_content_hash: null,
              applied_job_id: null,
              applied_version: null,
              client_id: clientId,
            };
            runtimeApplyStates.push(state);
          }
          const now = new Date().toISOString();
          Object.assign(state, {
            retry_scope: undefined,
            source_revision: String(runtimeSyncCount),
            reconciled_revision: String(runtimeSyncCount),
            pending_content_hash: String(runtimeSyncCount % 10).repeat(64),
            pending_error: null,
            pending_job_id: `98989898-9898-4989-8989-${String(runtimeSyncCount).padStart(12, "0")}`,
            pending_reason: reason,
            pending_status: "queued",
            pending_updated_at: now,
            pending_version: runtimeSyncCount,
            updated_at: now,
          });
          const scope = failNextApplication[clientId];
          if (scope) {
            delete failNextApplication[clientId];
            Object.assign(state, {
              pending_status: "failed",
              pending_error: "service unavailable",
              retry_scope: scope,
            });
          }
        }
        // The outcome of a save never names a job; the apply state does later.
        return clientIds.map((clientId) => ({
          client_id: clientId,
          desired_revision: String(runtimeApplyStates.find(entry => entry.client_id === clientId)?.source_revision),
          error: null,
          job_id: null,
          status: "queued",
        }));
      };
      /** What was sent is confirmed by the time somebody asks again. */
      const confirmRuntimeSync = () => {
        for (const state of runtimeApplyStates) {
          const clientId = String(state.client_id);
          if (
            state.pending_status !== "queued" ||
            !runtimeSentClientIds.has(clientId) ||
            visibleAgents().find((agent) => agent.id === clientId)?.status !==
              "online"
          ) {
            continue;
          }
          const now = new Date().toISOString();
          Object.assign(state, {
            applied_at: now,
            applied_content_hash: state.pending_content_hash,
            applied_job_id: state.pending_job_id,
            applied_version: state.pending_version,
            pending_content_hash: null,
            pending_job_id: null,
            pending_reason: null,
            pending_status: null,
            pending_updated_at: null,
            pending_version: null,
            updated_at: now,
          });
        }
      };
      const runtimeWorkspaceFixture = (clientId: string) => {
        const savedOverride = runtimeOverridesByClient.get(clientId) ?? {};
        const effectiveSavedOverride = structuredClone(savedOverride);
        const inherited = runtimeInheritedFor(clientId);
        const runtimeFieldSchema = runtimeSchemaFor(clientId);
        // The network pages have the last word about these fields.
        const overruled = (field: { owner: string; path: string }) =>
          (field.owner === "server" || field.owner === "control_plane") &&
          runtimeOverrideHasPath(savedOverride, field.path);
        for (const field of runtimeFieldSchema.filter(overruled)) {
          deleteRuntimePath(effectiveSavedOverride, field.path.split("."));
        }
        const desired = mergeRuntimeFixture(inherited, effectiveSavedOverride);
        const applyState =
          runtimeApplyStates.find((state) => state.client_id === clientId) ??
          null;
        return {
          apply_state: applyState,
          client_id: clientId,
          desired,
          desired_content_hash:
            applyState?.pending_content_hash ??
            applyState?.applied_content_hash ??
            "c".repeat(64),
          desired_hash: "d".repeat(64),
          desired_toml: `${runtimeToml(desired)}\n`,
          field_schema: runtimeFieldSchema,
          generated_at: "2026-06-02T10:07:00Z",
          inherited,
          override_revision:
            runtimeOverrideRevisionByClient.get(clientId) ?? "0",
          provenance: runtimeFieldSchema.map((field) => {
            const overridden = runtimeOverrideHasPath(
              savedOverride,
              field.path,
            );
            const presetOwned = field.owner === "configuration_preset";
            const shadowedOverride = overruled(field);
            return {
              locked: field.owner !== "runtime_override",
              owner: field.owner,
              owner_link: field.owner_link,
              path: field.path,
              pointer: field.pointer,
              shadowed_override: shadowedOverride,
              source:
                overridden && !shadowedOverride
                  ? "VPS override"
                  : presetOwned
                    ? "Preset: fixture-baseline"
                    : "Default",
              source_chain: [
                "Default",
                ...(presetOwned ? ["Preset: fixture-baseline"] : []),
                ...(overridden ? ["VPS override"] : []),
              ],
            };
          }),
          saved_override: {
            diagnostic: null,
            exists: runtimeOverridesByClient.has(clientId),
            parsed: savedOverride,
            reason: runtimeOverridesByClient.has(clientId)
              ? (runtimeOverrideReasonByClient.get(clientId) ??
                "operator_runtime_config_override")
              : null,
            toml: runtimeOverridesByClient.has(clientId)
              ? `${runtimeToml(savedOverride)}\n`
              : "",
            updated_at: runtimeOverridesByClient.has(clientId)
              ? "2026-06-02T10:06:00Z"
              : null,
            updated_by: runtimeOverridesByClient.has(clientId)
              ? "fixture-admin"
              : null,
          },
        };
      };
      const fixtureTotpSecret = "JBSWY3DPEHPK3PXP";
      const decodeFixtureBase32 = (value: string) => {
        const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
        let bits = 0;
        let buffer = 0;
        const bytes: number[] = [];
        for (const character of value.replace(/=+$/u, "").toUpperCase()) {
          const digit = alphabet.indexOf(character);
          if (digit < 0) {
            throw new Error("Invalid fixture TOTP secret");
          }
          buffer = (buffer << 5) | digit;
          bits += 5;
          if (bits >= 8) {
            bits -= 8;
            bytes.push((buffer >>> bits) & 0xff);
          }
        }
        return new Uint8Array(bytes);
      };
      const fixtureTotpCode = async () => {
        let counter = Math.floor(Date.now() / 30_000);
        const counterBytes = new Uint8Array(8);
        for (let index = counterBytes.length - 1; index >= 0; index -= 1) {
          counterBytes[index] = counter & 0xff;
          counter = Math.floor(counter / 256);
        }
        const key = await crypto.subtle.importKey(
          "raw",
          decodeFixtureBase32(fixtureTotpSecret),
          { hash: "SHA-1", name: "HMAC" },
          false,
          ["sign"],
        );
        const digest = new Uint8Array(
          await crypto.subtle.sign("HMAC", key, counterBytes),
        );
        const offset = digest[digest.length - 1] & 0x0f;
        const binary =
          ((digest[offset] & 0x7f) << 24) |
          ((digest[offset + 1] & 0xff) << 16) |
          ((digest[offset + 2] & 0xff) << 8) |
          (digest[offset + 3] & 0xff);
        return String(binary % 1_000_000).padStart(6, "0");
      };
      Object.defineProperty(window, "__vpsmanFixtureTotpCode", {
        configurable: true,
        value: fixtureTotpCode,
      });
      const operatorRecords = [
        {
          created_at: "2026-01-01T00:00:00Z",
          deleted_at: null as string | null,
          disabled_at: null as string | null,
          id: "99999999-aaaa-4bbb-8ccc-000000000001",
          role: "admin",
          scopes: ["*"],
          session_refresh_ttl_secs: 31_536_000,
          status: "active",
          totp_enabled: false,
          username: "console-admin",
        },
        {
          created_at: "2026-01-02T00:00:00Z",
          deleted_at: null as string | null,
          disabled_at: null as string | null,
          id: "99999999-aaaa-4bbb-8ccc-000000000002",
          role: "operator",
          scopes: ["fleet:read", "jobs:write"],
          session_refresh_ttl_secs: 7_776_000,
          status: "active",
          totp_enabled: true,
          username: "noc-operator",
        },
      ];
      if (accessBulkCoverageFixture) {
        operatorRecords.forEach((record) => {
          record.totp_enabled = true;
        });
      }
      const sessionTime = (minutes:number)=>new Date(Date.now()+minutes*60000).toISOString();
      const operatorSessions:OperatorSessionRecord[] = operatorSessionsFixture ?? [
        {
          id: "88888888-aaaa-4bbb-8ccc-000000000001",
          operator_id: "99999999-aaaa-4bbb-8ccc-000000000001",
          operator_role: "admin",
          operator_username: "console-admin",
          current: true,
          created_at: sessionTime(-2880),
          expires_at: sessionTime(-2865),
          refresh_expires_at: sessionTime(17280),
          revoked: false,
          revoked_at: null as string | null,
        },
        {
          id: "88888888-aaaa-4bbb-8ccc-000000000002",
          operator_id: "99999999-aaaa-4bbb-8ccc-000000000001",
          operator_role: "admin",
          operator_username: "console-admin",
          current: false,
          created_at: sessionTime(-2820),
          expires_at: sessionTime(-2805),
          refresh_expires_at: sessionTime(17340),
          revoked: false,
          revoked_at: null as string | null,
        },
      ];
      if (accessBulkCoverageFixture) {
        operatorSessions.push({
          id: "88888888-aaaa-4bbb-8ccc-000000000003",
          operator_id: "99999999-aaaa-4bbb-8ccc-000000000002",
          operator_role: "operator",
          operator_username: "noc-operator",
          current: false,
          created_at: sessionTime(-2760),
          expires_at: sessionTime(-2745),
          refresh_expires_at: sessionTime(17400),
          revoked: false,
          revoked_at: null,
        });
      }
      const operatorView = (record: (typeof operatorRecords)[number]) => ({
        ...record,
        preferences: currentOperatorPreferences,
      });
      const selectedOperatorRecord =
        operatorRecords.find(
          (record) => record.role === operatorRoleOverrideFixture,
        ) ?? operatorRecords[0];
      const currentOperatorRecord = {
        ...selectedOperatorRecord,
        // No stored account is a viewer, but one can be asked for.
        role: operatorRoleOverrideFixture,
        scopes: operatorScopesOverrideFixture ?? selectedOperatorRecord.scopes,
      };
      const findOperator = (operatorId: string) =>
        operatorRecords.find((operator) => operator.id === operatorId) ??
        operatorRecords[0];
      const createdJobTargets = new Map<
        string,
        Array<{
          client_id: string;
          completed_at: string | null;
          exit_code: number | null;
          message: string | null;
          started_at: string | null;
          status: string;
        }>
      >();
      const createdJobOutputs = new Map<string, FixtureJobOutput[]>();
      const createdJobRequests = new Map<string, { operation: unknown }>();
      const currentJobApprovals = (
        jobApprovalsFixture as Array<Record<string, unknown>>
      ).map((approval) => ({ ...approval }));
      const commandTypeForOperation = (
        operation: Record<string, unknown> | undefined,
      ): string | null => {
        if (!operation) {
          return null;
        }
        const operationType =
          typeof operation.type === "string" ? operation.type : "shell";
        if (operationType === "shell") {
          return operation.pty ? "shell_pty" : "shell_argv";
        }
        const commandType = (
          jobCommandTypeByOperationTypeFixture as Record<string, string>
        )[operationType];
        if (!commandType) {
          throw new Error(`unknown mock job operation type: ${operationType}`);
        }
        return commandType;
      };
      const scheduleTargetIdsFromSelector = (selector: unknown): string[] => {
        const expression = typeof selector === "string" ? selector : "";
        if (!expression.trim() || expression.trim() === "id:*") {
          return visibleAgents().map((agent) => agent.id);
        }
        const ids = new Set<string>();
        for (const agent of visibleAgents()) {
          const tags = Array.isArray(agent.tags) ? agent.tags : [];
          const matchesId = expression.includes(`id:${agent.id}`) ||
            (expression.includes("vps.id in [") && expressionMatchesAgent(agent, expression));
          const matchesTag = tags.some(
            (tag) =>
              expression.includes(`tag:${tag}`) || expression.includes(tag),
          );
          if (matchesId || matchesTag) {
            ids.add(agent.id);
          }
        }
        return Array.from(ids);
      };
      const normalizeScheduleRecord = (schedule: Record<string, unknown>) => {
        const triggerKind =
          schedule.trigger_kind === "event" ? "event" : "cron";
        return {
          trigger_kind: triggerKind,
          is_backup_policy: schedule.is_backup_policy ?? backupPoliciesFixture.some(plan => plan.schedule_id === schedule.id),
          run_on:
            schedule.run_on ??
            (triggerKind === "event" ? "triggered_only" : "all_at_once"),
          definition_revision: schedule.definition_revision ?? 1,
          catch_up_limit:
            triggerKind === "event" ? null : (schedule.catch_up_limit ?? 1),
          catch_up_policy:
            triggerKind === "event"
              ? null
              : (schedule.catch_up_policy ?? "run_once"),
          command_type:
            triggerKind === "event"
              ? "shell"
              : schedule.command_type ??
                commandTypeForOperation(
                  schedule.operation as Record<string, unknown> | undefined,
                ) ??
                "shell_argv",
          created_at: schedule.created_at ?? "2026-06-02T10:00:00Z",
          cron_expr:
            triggerKind === "event"
              ? null
              : (schedule.cron_expr ?? "0 * * * *"),
          event_expression:
            triggerKind === "event"
              ? (schedule.event_expression ?? "alert.triggered")
              : null,
          event_armed_at:
            triggerKind === "event"
              ? (schedule.event_armed_at ?? "2026-06-02T10:00:00Z")
              : null,
          cadence_error:
            triggerKind === "event" ? null : (schedule.cadence_error ?? null),
          deferred_until: schedule.deferred_until ?? null,
          deleted_at: schedule.deleted_at ?? null,
          enabled: schedule.enabled ?? true,
          failure_count: schedule.failure_count ?? 0,
          id: schedule.id ?? "52525252-6161-4717-8abc-defdefdefdef",
          last_error: schedule.last_error ?? null,
          last_run_at: schedule.last_run_at ?? null,
          last_job_id: schedule.last_job_id ?? null,
          last_job_status: schedule.last_job_status ?? null,
          last_job_created_at: schedule.last_job_created_at ?? null,
          last_job_completed_at: schedule.last_job_completed_at ?? null,
          last_job_error: schedule.last_job_error ?? null,
          max_failures: schedule.max_failures ?? -1,
          max_timeout_secs: schedule.max_timeout_secs ?? null,
          name: schedule.name ?? "scheduled-job",
          next_run_at:
            triggerKind === "event"
              ? null
              : (schedule.next_run_at ?? "2026-06-02T11:00:00Z"),
          next_runs:
            triggerKind === "event"
              ? []
              : (schedule.next_runs ?? [
                  "2026-06-02T11:00:00Z",
                  "2026-06-02T12:00:00Z",
                  "2026-06-02T13:00:00Z",
                  "2026-06-02T14:00:00Z",
                  "2026-06-02T15:00:00Z",
                ]),
          operation:
            triggerKind === "event"
              ? null
              : "operation" in schedule
                ? schedule.operation
                : {
                    argv: ["uptime"],
                    pty: false,
                    type: "shell",
                  },
          event_argv_template:
            triggerKind === "event"
              ? (schedule.event_argv_template ?? null)
              : null,
          operation_error: schedule.operation_error ?? null,
          operation_payload_hash: schedule.operation_payload_hash,
          retry_delay_secs:
            triggerKind === "event" ? null : (schedule.retry_delay_secs ?? 300),
          selector_expression: schedule.selector_expression ?? "id:*",
          target_client_ids: Array.isArray(schedule.target_client_ids)
            ? schedule.target_client_ids
            : scheduleTargetIdsFromSelector(
                schedule.selector_expression ?? "id:*",
              ),
          timezone:
            triggerKind === "event" ? null : (schedule.timezone ?? "UTC"),
          updated_at:
            schedule.updated_at ??
            schedule.created_at ??
            "2026-06-02T10:00:00Z",
        };
      };
      const currentSchedules = (
        schedulesFixture as Array<Record<string, unknown>>
      ).map((schedule) => normalizeScheduleRecord(schedule));
      const findSchedule = (encodedScheduleId: string) => {
        const scheduleId = decodeURIComponent(encodedScheduleId);
        return (
          currentSchedules.find((schedule) => schedule.id === scheduleId) ??
          null
        );
      };
      const jsonResponse = (body: unknown, status = 200) =>
        Promise.resolve(
          new Response(JSON.stringify(body), {
            headers: { "Content-Type": "application/json" },
            status,
          }),
        );
      const tarResponse = (label: string) =>
        Promise.resolve(
          new Response(new TextEncoder().encode(label), {
            headers: { "Content-Type": "application/x-tar" },
            status: 200,
          }),
        );
      const emptyArrayResponse = () => jsonResponse([]);
      const approvalDecisionResponse = (
        approval: Record<string, unknown>,
        job: Record<string, unknown> | null,
      ) => jsonResponse({ approval, job });
      const buildWebhookDelivery = (
        request: Record<string, unknown>,
        status: string,
      ) => {
        const expression =
          typeof request.expression === "string" ? request.expression : "";
        const matchedAgents = visibleAgents().filter((agent) => {
          const tags = Array.isArray(agent.tags) ? agent.tags : [];
          return tags.some((tag) => expression.includes(tag));
        });
        const selectedAgents =
          matchedAgents.length > 0
            ? matchedAgents
            : visibleAgents().slice(0, 2);
        const ruleName =
          typeof request.name === "string" && request.name.trim()
            ? request.name.trim()
            : (webhookRulesFixture[0]?.name ?? "webhook-rule");
        const eventKind =
          typeof request.event_kind === "string" && request.event_kind.trim()
            ? request.event_kind.trim()
            : "interval.30sec";
        const eventId =
          typeof request.event_id === "string" && request.event_id.trim()
            ? request.event_id.trim()
            : "fixture-preview";
        const target =
          typeof request.target === "string" && request.target.trim()
            ? request.target.trim()
            : (webhookRulesFixture[0]?.target ??
              "https://hooks.example/vpsman");
        return {
          actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
          attempt_count:
            status === "queued" || status === "matched_dry_run" ? 0 : 1,
          cooldown_until_unix: 0,
          created_at: "2026-06-02T10:04:00Z",
          dedupe_key: `${ruleName}:${eventKind}:${eventId}`,
          delivered_at: status === "delivered" ? "2026-06-02T10:04:05Z" : null,
          error: null,
          event_id: eventId,
          event_kind: eventKind,
          id: "acacacac-1111-4111-8111-111111111111",
          last_attempt_at:
            status === "queued" || status === "matched_dry_run"
              ? null
              : "2026-06-02T10:04:05Z",
          matched_vps: selectedAgents,
          message: `${ruleName} ${eventKind} count=${selectedAgents.length}`,
          next_attempt_at: status === "queued" ? "2026-06-02T10:09:00Z" : null,
          payload: {
            event_kind: eventKind,
            matched_count: selectedAgents.length,
            rule_name: ruleName,
          },
          rule_id:
            typeof request.id === "string"
              ? request.id
              : (webhookRulesFixture[0]?.id ??
                "fefefefe-1111-4111-8111-111111111111"),
          rule_name: ruleName,
          status,
          target,
        };
      };
      const withReviewPreviewHash = (
        delivery: Record<string, unknown>,
        reviewPreviewHash: string | null,
      ) =>
        reviewPreviewHash
          ? { ...delivery, review_preview_hash: reviewPreviewHash }
          : delivery;

      const readJsonBody = async (
        input: RequestInfo | URL,
        init?: RequestInit,
      ) => {
        const body = init?.body;
        if (typeof body === "string") {
          return JSON.parse(body) as unknown;
        }
        if (input instanceof Request) {
          return input.clone().json() as Promise<unknown>;
        }
        return null;
      };
      const asFixtureRecord = (
        value: unknown,
      ): Record<string, unknown> | null =>
        value && !Array.isArray(value) && typeof value === "object"
          ? (value as Record<string, unknown>)
          : null;
      const fixtureSchemaDefault = (fieldSchema: unknown, field: string) => {
        const schema = asFixtureRecord(fieldSchema) ?? {};
        const fields =
          asFixtureRecord(schema.fields) ??
          asFixtureRecord(schema.properties) ??
          {};
        const spec = asFixtureRecord(fields[field]);
        return spec && "default" in spec ? spec.default : undefined;
      };
      const tomlLiteralFixture = (value: unknown): string => {
        if (typeof value === "string") {
          return JSON.stringify(value);
        }
        if (typeof value === "boolean") {
          return value ? "true" : "false";
        }
        if (typeof value === "number" && Number.isFinite(value)) {
          return String(value);
        }
        if (Array.isArray(value)) {
          return `[${value.map((item) => tomlLiteralFixture(item)).join(", ")}]`;
        }
        if (value === null || value === undefined) {
          return '""';
        }
        return JSON.stringify(value);
      };
      const renderPatchGeneratorBodyFixture = (
        rawGeneratorBody: string,
        values: Record<string, unknown>,
        fieldSchema: unknown,
      ) =>
        // Blanks written with spaces are left alone, as the control plane does.
        rawGeneratorBody.replace(
          /\{\{([A-Za-z0-9_.-]+)\}\}/g,
          (_match, field: string) =>
            tomlLiteralFixture(
              field in values
                ? values[field]
                : fixtureSchemaDefault(fieldSchema, field),
            ),
        );
      const affectedSectionsForTomlFixture = (
        toml: string,
        fallback: string,
      ) => {
        const sections = Array.from(
          toml.matchAll(/^\s*\[([^\]]+)\]/gm),
          (match) => match[1].trim(),
        ).filter(Boolean);
        return sections.length > 0 ? sections : [fallback];
      };
      const artifactBodyForTransfer = (clientId: string, sessionId: string) =>
        `server-side transfer handoff ${clientId} ${sessionId}`;
      const sha256HexForText = async (value: string) => {
        const digest = await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(value),
        );
        return Array.from(new Uint8Array(digest), (byte) =>
          byte.toString(16).padStart(2, "0"),
        ).join("");
      };
      /** The same text for the same content, whatever the order of its keys. */
      const canonical = (value: unknown): string =>
        JSON.stringify(value, (_key, entry: unknown) =>
          entry && typeof entry === "object" && !Array.isArray(entry)
            ? Object.fromEntries(
                Object.entries(entry).sort(([left], [right]) =>
                  left < right ? -1 : 1,
                ),
              )
            : entry,
        );
      const verifyEventSchedulePrivilege = async (
        request: Record<string, unknown>,
        scheduleId: string | null,
      ) => {
        // Reconstruct API-owned canonical fields independently of the UI signer.
        const intent = {
          version: 3,
          action: scheduleId ? "schedule.update" : "schedule.create",
          schedule_id: scheduleId,
          definition_revision: scheduleId ? request.expected_definition_revision : null,
          name: String(request.name).trim(),
          command_type: "shell",
          operation_payload_hash: await sha256HexForText(
            JSON.stringify(request.event_argv_template ?? ["/bin/true"]),
          ),
          selector_expression: String(request.selector_expression).trim(),
          resolved_targets: [...(request.target_client_ids as string[])].sort(),
          trigger_kind: "event",
          run_on: request.run_on,
          cron_expr: request.cron_expr ?? null,
          timezone: request.timezone ?? null,
          event_expression: String(request.event_expression).trim(),
          enabled: request.enabled,
          catch_up_policy: request.catch_up_policy ?? null,
          catch_up_limit: request.catch_up_limit ?? null,
          retry_delay_secs: request.retry_delay_secs ?? null,
          max_failures: request.max_failures,
          ...(request.max_timeout_secs == null
            ? {}
            : { max_timeout_secs: request.max_timeout_secs }),
          deferred_until: null,
          deleted: false,
        };
        const assertion = request.privilege_assertion as {
          assertion_hex?: string;
          nonce_hex?: string;
          issued_unix?: number;
          expires_unix?: number;
        } | undefined;
        let approved = false;
        if (
          /^[0-9a-f]{64}$/.test(assertion?.assertion_hex ?? "") &&
          /^[0-9a-f]{32}$/.test(assertion?.nonce_hex ?? "") &&
          Number.isSafeInteger(assertion?.issued_unix) &&
          Number.isSafeInteger(assertion?.expires_unix)
        ) {
          const bytesFromHex = (hex: string) => Uint8Array.from(
            hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16),
          );
          const timestamps = new Uint8Array(16);
          const timestampView = new DataView(timestamps.buffer);
          timestampView.setBigUint64(0, BigInt(assertion!.issued_unix!));
          timestampView.setBigUint64(8, BigInt(assertion!.expires_unix!));
          const intentHash = await sha256HexForText(JSON.stringify(intent));
          const key = await crypto.subtle.importKey(
            "raw",
            Uint8Array.from(schedulePrivilegeVerifierKeyFixture),
            { name: "HMAC", hash: "SHA-256" },
            false,
            ["verify"],
          );
          approved = await crypto.subtle.verify(
            "HMAC",
            key,
            bytesFromHex(assertion!.assertion_hex!),
            Uint8Array.from([
              ...new TextEncoder().encode("vpsman-gateway-privilege-assertion-v1" + intentHash),
              ...bytesFromHex(assertion!.nonce_hex!),
              ...timestamps,
            ]),
          );
        }
        requests.schedulePrivilegeChecks.push({ approved, intent });
        return approved;
      };
      const valueMatches = (
        value: string,
        pattern: string,
        contains: boolean,
      ) => {
        const normalizedValue = value.toLocaleLowerCase();
        const normalizedPattern = pattern.toLocaleLowerCase();
        if (
          normalizedPattern.includes("*") ||
          normalizedPattern.includes("?")
        ) {
          const regex = new RegExp(
            `^${normalizedPattern
              .replace(/[.+^${}()|[\]\\]/g, "\\$&")
              .replace(/\*/g, ".*")
              .replace(/\?/g, ".")}$`,
          );
          return regex.test(normalizedValue);
        }
        return contains
          ? normalizedValue.includes(normalizedPattern)
          : normalizedValue === normalizedPattern;
      };
      type SelectorToken =
        | { kind: "and" | "left" | "or" | "right" }
        | { kind: "term"; raw: string };
      type SelectorExpr =
        | { type: "term"; raw: string }
        | { type: "and"; left: SelectorExpr; right: SelectorExpr }
        | { type: "or"; left: SelectorExpr; right: SelectorExpr };
      const tokenizeSelectorExpression = (
        expression: string,
      ): SelectorToken[] => {
        const tokens: SelectorToken[] = [];
        let index = 0;
        while (index < expression.length) {
          const char = expression[index];
          if (/\s/.test(char)) {
            index += 1;
            continue;
          }
          if (char === "(" || char === ")") {
            tokens.push({ kind: char === "(" ? "left" : "right" });
            index += 1;
            continue;
          }
          if (char === "&" || char === "|") {
            if (expression[index + 1] !== char) {
              throw new Error("Use && or || for boolean operators");
            }
            tokens.push({ kind: char === "&" ? "and" : "or" });
            index += 2;
            continue;
          }
          const start = index;
          while (
            index < expression.length &&
            !/[\s()&|]/.test(expression[index])
          ) {
            index += 1;
          }
          const raw = expression.slice(start, index);
          const lower = raw.toLocaleLowerCase();
          if (lower === "and" || lower === "or") {
            tokens.push({ kind: lower === "and" ? "and" : "or" });
          } else {
            tokens.push({ kind: "term", raw });
          }
        }
        return tokens;
      };
      const parseSelectorExpression = (
        expression: string,
      ): SelectorExpr | null => {
        const tokens = tokenizeSelectorExpression(expression.replace(/vps\.id in \[([^\]]+)\]/g,
          (_, patterns: string) => "literal-id:" + patterns.replace(/\s/g, "")));
        if (tokens.length === 0) {
          return null;
        }
        let position = 0;
        const peek = () => tokens[position];
        const consume = () => tokens[position++];
        const startsPrimary = () => {
          const token = peek();
          return token?.kind === "term" || token?.kind === "left";
        };
        const parsePrimary = (): SelectorExpr => {
          const token = consume();
          if (!token) {
            throw new Error("Expression is incomplete");
          }
          if (token.kind === "term") {
            return { type: "term", raw: token.raw };
          }
          if (token.kind === "left") {
            const nested = parseOr();
            if (consume()?.kind !== "right") {
              throw new Error("Missing closing parenthesis");
            }
            return nested;
          }
          throw new Error("Operator is missing an operand");
        };
        const parseAnd = (): SelectorExpr => {
          let current = parsePrimary();
          while (peek()?.kind === "and" || startsPrimary()) {
            if (peek()?.kind === "and") {
              consume();
            }
            current = { type: "and", left: current, right: parsePrimary() };
          }
          return current;
        };
        const parseOr = (): SelectorExpr => {
          let current = parseAnd();
          while (peek()?.kind === "or") {
            consume();
            current = { type: "or", left: current, right: parseAnd() };
          }
          return current;
        };
        const parsed = parseOr();
        if (position < tokens.length) {
          throw new Error("Unexpected token after expression");
        }
        return parsed;
      };
      const termMatchesAgent = (
        agent: (typeof agentsFixture)[number],
        term: string,
      ) => {
        const separator = term.indexOf(":");
        if (separator > 0) {
          const namespace = term.slice(0, separator).toLocaleLowerCase();
          const value = term.slice(separator + 1);
          if (!value) {
            return false;
          }
          if (namespace === "literal-id") {
            return value.split(",").some((pattern) => new RegExp(pattern.slice(1,-1)).test(agent.id));
          }
          if (namespace === "id") {
            return valueMatches(agent.id, value, false);
          }
          if (namespace === "name") {
            return valueMatches(agent.display_name, value, false);
          }
          if (namespace === "tag") {
            return agent.tags.some((tag) => valueMatches(tag, value, false));
          }
          if (namespace === "provider") {
            return agent.tags.some((tag) =>
              valueMatches(tag, `provider:${value}`, false),
            );
          }
          if (namespace === "country" || namespace === "region") {
            return agent.tags.some((tag) =>
              valueMatches(tag, `country:${value}`, false),
            );
          }
          if (namespace === "status") {
            return valueMatches(agent.status, value, false);
          }
          return false;
        }
        return (
          valueMatches(agent.id, term, true) ||
          valueMatches(agent.display_name, term, true)
        );
      };
      const evaluateSelectorExpression = (
        agent: (typeof agentsFixture)[number],
        expression: SelectorExpr | null,
      ): boolean => {
        if (!expression) {
          return true;
        }
        if (expression.type === "and") {
          return (
            evaluateSelectorExpression(agent, expression.left) &&
            evaluateSelectorExpression(agent, expression.right)
          );
        }
        if (expression.type === "or") {
          return (
            evaluateSelectorExpression(agent, expression.left) ||
            evaluateSelectorExpression(agent, expression.right)
          );
        }
        return termMatchesAgent(agent, expression.raw);
      };
      const expressionMatchesAgent = (
        agent: (typeof agentsFixture)[number],
        expression: string,
      ) =>
        evaluateSelectorExpression(agent, parseSelectorExpression(expression));
      const resolveBulkTargets = (body: unknown) => {
        const request = body as { selector_expression?: string } | null;
        const expression = request?.selector_expression?.trim() ?? "";
        if (!expression) {
          return [];
        }
        return visibleAgents()
          .filter((agent) => expressionMatchesAgent(agent, expression))
          .sort((left, right) => left.id.localeCompare(right.id));
      };
      const mutateAlertConfigurationFixture = (
        records: Array<Record<string, unknown>>,
        body: unknown,
      ) => {
        const request = body as {
          action?: "enable" | "disable" | "delete";
          confirmed?: boolean;
          items?: Array<{
            expected_updated_at?: string;
            id?: string;
            reviewed_name?: string;
          }>;
        } | null;
        const action = request?.action;
        const items = request?.items ?? [];
        const selected = items.map((item) =>
          records.find((record) => record.id === item.id),
        );
        const validAction =
          action === "enable" || action === "disable" || action === "delete";
        const valid =
          request?.confirmed === true &&
          validAction &&
          items.length > 0 &&
          selected.every(
            (record, index) =>
              record &&
              record.name === items[index]?.reviewed_name &&
              record.updated_at === items[index]?.expected_updated_at &&
              (action === "delete" ||
                (action === "enable" && record.enabled === false) ||
                (action === "disable" && record.enabled === true)),
          );
        if (!valid || !action) {
          return {
            body: {
              error: "alert_configuration_snapshot_stale",
              message: "Alert configuration changed before confirmation",
              status: 409,
            },
            status: 409,
          };
        }
        alertConfigurationMutationRevision += 1;
        const committedUpdatedAt = `2026-06-02T10:07:00.${String(
          alertConfigurationMutationRevision,
        ).padStart(6, "0")}Z`;
        if (action === "delete") {
          const deletedIds = new Set(items.map((item) => item.id));
          for (let index = records.length - 1; index >= 0; index -= 1) {
            if (deletedIds.has(String(records[index]?.id))) {
              records.splice(index, 1);
            }
          }
        } else {
          for (const record of selected) {
            if (!record) continue;
            record.enabled = action === "enable";
            record.updated_at = committedUpdatedAt;
          }
        }
        const outcomes = items.map((item, index) => {
          const record = selected[index];
          const { signing_secret: _secret, ...safeRecord } = record ?? {};
          return {
            id: item.id,
            name: String(record?.name ?? ""),
            record: action === "delete" ? null : safeRecord,
            result:
              action === "enable"
                ? "enabled"
                : action === "disable"
                  ? "disabled"
                  : "deleted",
          };
        });
        return { body: { action, outcomes }, status: 200 };
      };
      const jobTargetsFor = (jobId: string) => {
        const createdTargets = createdJobTargets.get(jobId);
        if (createdTargets) {
          return createdTargets.map((target) => ({ ...target, job_id: jobId }));
        }
        if (jobTargetsFixture[jobId]) return jobTargetsFixture[jobId];
        // Stages survive a reload of the page, and know their servers.
        const staged = mutableJobRollouts.find(
          (record) => record.job_id === jobId,
        );
        if (staged) {
          return staged.targets.map(({ client_id, message, status }) => ({
            client_id,
            completed_at:
              status === "completed" ? "2026-05-31T10:09:00Z" : null,
            exit_code: status === "completed" ? 0 : null,
            job_id: jobId,
            message,
            started_at:
              status === "queued" ? null : "2026-05-31T10:08:55Z",
            status,
          }));
        }
        const job = (
          jobsFixture as Array<{
            id: string;
            status: string;
            target_count: number;
            completed_at: string | null;
          }>
        ).find((candidate) => candidate.id === jobId) ?? {
          completed_at: "2026-05-31T10:09:00Z",
          id: jobId,
          status: "completed",
          target_count: 1,
        };
        const outputs =
          createdJobOutputs.get(jobId) ??
          (
            jobOutputsFixture as Record<
              string,
              Array<{
                client_id: string;
                exit_code?: number | null;
                stream: string;
              }>
            >
          )[jobId] ??
          [];
        const outputClientIds = Array.from(
          new Set(outputs.map((output) => output.client_id)),
        );
        const fallbackClientIds = visibleAgents()
          .slice(0, Math.max(1, job.target_count))
          .map((agent) => agent.id);
        const clientIds =
          outputClientIds.length > 0 ? outputClientIds : fallbackClientIds;
        return clientIds.map((clientId, index) => {
          const statusOutput = outputs.find(
            (output) =>
              output.client_id === clientId && output.stream === "status",
          );
          // "Partly succeeded" is a state of the job, never of one server.
          const status =
            job.status === "partial_success"
              ? index === 0
                ? "failed"
                : "completed"
              : job.status;
          return {
            client_id: clientId,
            completed_at: job.completed_at,
            exit_code:
              statusOutput?.exit_code ?? (status === "completed" ? 0 : null),
            job_id: jobId,
            started_at: "2026-05-31T10:08:55Z",
            status,
          };
        });
      };
      // Enough of the job search language for the queries the pages send:
      // words, "=", "!=", "in", "not in", "&&", "||", "!", brackets, comments.
      // Snapshot links supply absolute creation bounds. Relative times and
      // lengths are left to the database contract tests.
      const jobMatchesSearch = (
        job: {
          created_at: string;
          actor_id: string | null;
          command_type: string;
          id: string;
          payload_hash: string;
          source_schedule_id?: string | null;
          status: string;
        },
        query: string,
      ): boolean => {
        const tokens =
          query
            .replace(/#[^\n]*/g, "")
            .match(
              /"(?:[^"\\]|\\.)*"|&&|\|\||!=|<=|>=|[()[\],=<>!]|[^\s()[\],=<>!"]+/g,
            ) ?? [];
        let at = 0;
        const plain = (token = "") =>
          token.startsWith('"') ? token.slice(1, -1) : token;
        const valuesOf = (field: string): string[] => {
          switch (field) {
            case "actor_id":
              return [job.actor_id ?? "null"];
            case "id":
              return [job.id];
            case "result":
            case "status":
              return [job.status];
            case "schedule_id":
              return [job.source_schedule_id ?? "null"];
            case "rollout":
            case "stages":
              return [mutableJobRollouts.find((entry) => entry.job_id === job.id)?.status ?? "none"];
            case "source":
              return [
                job.source_schedule_id
                  ? "schedule"
                  : job.actor_id
                    ? "operator"
                    : "automation",
              ];
            case "client_id":
            case "target":
              return jobTargetsFor(job.id).map((target) => target.client_id);
            default:
              return [job.command_type];
          }
        };
        const clause = (): boolean => {
          if (tokens[at] === "!") {
            at += 1;
            return !clause();
          }
          if (tokens[at] === "(") {
            at += 1;
            const value = either();
            at += 1;
            return value;
          }
          const word = plain(tokens[at]);
          at += 1;
          const negative = tokens[at] === "not" && tokens[at + 1] === "in";
          if (negative) at += 1;
          if (tokens[at] === "in") {
            at += 2;
            const wanted: string[] = [];
            while (at < tokens.length && tokens[at] !== "]") {
              if (tokens[at] !== ",") wanted.push(plain(tokens[at]));
              at += 1;
            }
            at += 1;
            return (
              valuesOf(word).some((value) => wanted.includes(value)) !== negative
            );
          }
          if (tokens[at] === "=" || tokens[at] === "!=") {
            const same = tokens[at] === "=";
            const wanted = plain(tokens[at + 1]);
            at += 2;
            if (word === "target_result") {
              // The one form the pages ask in: a server and its states.
              const [, id, states] =
                wanted.match(/^id = (\S+) && status in \[([^\]]+)\]$/) ?? [];
              return jobTargetsFor(job.id).some(
                (target) =>
                  target.client_id === id &&
                  states.split(", ").includes(target.status),
              );
            }
            return valuesOf(word).includes(wanted) === same;
          }
          if (/^[<>]=?$/.test(tokens[at] ?? "")) {
            const op=tokens[at];
            const bound=Date.parse(plain(tokens[at+1]));
            at += 2;
            if(word==="created_at"&&Number.isFinite(bound)){
              const when=Date.parse(job.created_at);
              return op===">="?when>=bound:op==="<="?when<=bound:op===">"?when>bound:when<bound;
            }
            return true;
          }
          return [
            job.id,
            job.command_type,
            job.command_type.replace(/_/g, " "),
            job.status,
            job.actor_id ?? "worker automation",
            job.payload_hash,
          ]
            .join(" ")
            .toLowerCase()
            .includes(word.toLowerCase());
        };
        const every = (): boolean => {
          let value = clause();
          while (at < tokens.length && ![")", "||"].includes(tokens[at])) {
            if (tokens[at] === "&&") at += 1;
            const next = clause();
            value = value && next;
          }
          return value;
        };
        const either = (): boolean => {
          let value = every();
          while (tokens[at] === "||") {
            at += 1;
            const next = every();
            value = value || next;
          }
          return value;
        };
        return tokens.length === 0 || either();
      };
      const outputComparisonFor = async (jobId: string, mode: string) => {
        const comparisonMode = mode === "text" ? "text" : "binary";
        const targets = jobTargetsFor(jobId);
        const outputs =
          createdJobOutputs.get(jobId) ??
          (
            jobOutputsFixture as Record<
              string,
              Array<{
                client_id: string;
                data_base64?: string;
                stream: string;
              }>
            >
          )[jobId] ??
          [];
        const rows = [] as Array<{
          byte_count: number;
          client_id: string;
          exit_code: number | null;
          group_id: string;
          job_id: string;
          matches_largest_group: boolean;
          output_compare_basis: string;
          output_digest_hex: string;
          preview: string;
          status: string;
          stream_count: number;
        }>;
        const grouped = new Map<string, typeof rows>();
        for (const target of targets) {
          const chunks = outputs.filter(
            (output) => output.client_id === target.client_id,
          );
          const decoded = chunks
            .map((chunk) => (chunk.data_base64 ? atob(chunk.data_base64) : ""))
            .join("");
          const normalized =
            comparisonMode === "text"
              ? decoded.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trimEnd()
              : decoded;
          const streamKey = chunks
            .map((chunk) => `${chunk.stream}:${chunk.data_base64 ?? ""}`)
            .join("|");
          const signature = comparisonMode === "text" ? normalized : streamKey;
          const digest = await sha256HexForText(signature);
          const groupKey = `${target.status}:${target.exit_code ?? "-"}:${digest}`;
          const row = {
            byte_count: decoded.length,
            client_id: target.client_id,
            exit_code: target.exit_code,
            group_id: "",
            job_id: jobId,
            matches_largest_group: false,
            output_compare_basis: comparisonMode,
            output_digest_hex: digest,
            preview: normalized || "No retained output",
            status: target.status,
            stream_count: chunks.length,
          };
          const groupRows = grouped.get(groupKey) ?? [];
          groupRows.push(row);
          grouped.set(groupKey, groupRows);
        }
        const ordered = Array.from(grouped.values()).sort(
          (left, right) =>
            right.length - left.length ||
            left[0].client_id.localeCompare(right[0].client_id),
        );
        const largest = ordered[0]?.length ?? 0;
        const groups = ordered.map((groupRows, index) => {
          const groupId = `g${index + 1}`;
          for (const row of groupRows) {
            row.group_id = groupId;
            row.matches_largest_group =
              largest > 0 && groupRows.length === largest;
            rows.push(row);
          }
          return {
            byte_count: groupRows.reduce(
              (total, row) => total + row.byte_count,
              0,
            ),
            client_ids: groupRows.map((row) => row.client_id),
            exit_code: groupRows[0].exit_code,
            group_id: groupId,
            output_compare_basis: groupRows[0].output_compare_basis,
            output_digest_hex: groupRows[0].output_digest_hex,
            preview: groupRows[0].preview,
            representative_client_id: groupRows[0].client_id,
            status: groupRows[0].status,
            stream_count: groupRows.reduce(
              (total, row) => total + row.stream_count,
              0,
            ),
            target_count: groupRows.length,
          };
        });
        return {
          compared_at: "2026-05-31T10:09:30Z",
          compared_targets: rows.length,
          group_count: groups.length,
          groups,
          job_id: jobId,
          mode: comparisonMode,
          rows,
          total_targets: targets.length,
        };
      };
      const requestJsonBody = async (
        input: RequestInfo | URL,
        init?: RequestInit,
      ) => {
        let rawBody = init?.body;
        if (rawBody === undefined && input instanceof Request) {
          rawBody = await input.clone().text();
        }
        if (typeof rawBody === "string") {
          return rawBody.trim() ? JSON.parse(rawBody) : {};
        }
        if (rawBody instanceof Blob) {
          const text = await rawBody.text();
          return text.trim() ? JSON.parse(text) : {};
        }
        if (rawBody instanceof URLSearchParams) {
          return Object.fromEntries(rawBody.entries());
        }
        if (rawBody instanceof FormData) {
          return Object.fromEntries(rawBody.entries());
        }
        return {};
      };
      const buildVpsRulesPreview = (body: Record<string, unknown>) => {
        const operation = body.operation === "unset" ? "unset" : "upsert";
        const keys =
          operation === "unset"
            ? ((body.keys as string[] | undefined) ?? ["traffic.quota.total"])
            : Object.keys(
                (body.values as Record<string, string> | undefined) ?? {
                  "traffic.reset_day": "14 05:00",
                },
              );
        const values =
          (body.values as Record<string, string> | undefined) ?? {};
        const targets = resolveBulkTargets(body);
        const changes = targets.flatMap((target) =>
          keys.map((key) => {
            const after =
              operation === "unset" ? null : (values[key] ?? "14 05:00");
            const before =
              vpsRuleValuesFixture.find(
                (row) => row.client_id === target.id && row.key === key,
              )?.value_raw ?? null;
            const validationErrors =
              key === "billing.price" && after?.endsWith("/w")
                ? ["billing_plan_period_invalid"]
                : [];
            return {
              action:
                validationErrors.length > 0
                  ? "invalid"
                  : operation === "unset"
                    ? before === null
                      ? "unchanged"
                      : "unset"
                    : before === after
                      ? "unchanged"
                      : "set",
              after,
              before,
              client_id: target.id,
              display_name: target.display_name,
              key,
              validation: validationErrors.length > 0 ? "invalid" : "ok",
              validation_errors: validationErrors,
            };
          }),
        );
        return {
          changed_row_count: changes.filter((change) =>
            ["set", "unset"].includes(change.action),
          ).length,
          changes,
          invalid_row_count: changes.filter(
            (change) => change.validation !== "ok",
          ).length,
          matched_vps_count: targets.length,
          preview_hash: "",
          committed_records: [],
        };
      };
      /** The hash stands for the values on every server, before and after. */
      const reviewVpsRules = async (body: Record<string, unknown>) => {
        const review = buildVpsRulesPreview(body);
        return {
          ...review,
          preview_hash: await sha256HexForText(canonical(review.changes)),
        };
      };
      const monitoringCardItemsPayload = (fixedClientId: string | null) => {
        const networkScale =
          telemetryNetworkRateScalesFixture[
            Math.min(
              monitoringCardsRequestCount,
              telemetryNetworkRateScalesFixture.length - 1,
            )
          ] ?? 1;
        monitoringCardsRequestCount += 1;
        const cardAgents = fixedClientId
          ? visibleAgents().filter((client) => client.id === fixedClientId)
          : visibleAgents();
        const items = cardAgents.map((client, clientIndex) => ({
          billing:
            client.id === "agent-sfo-01"
              ? {
                  currency: "CNY",
                  currency_display: "¥",
                  cycle: "14",
                  disabled: false,
                  display: "29.90 ¥/m",
                  period: "month",
                  period_code: "m",
                  price: "29.90",
                }
              : null,
          client,
          product_name:
            vpsRuleValuesFixture.find(
              (rule) =>
                rule.client_id === client.id && rule.key === "product.name",
            )?.value_raw ?? null,
          network_rate_expected:
            monitoringNetworkRateExpectedOverrideFixture ?? true,
          network:
            client.id === "agent-sfo-01" &&
            monitoringNetworkRateExpectedOverrideFixture !== false
              ? [
                  {
                    bucket_secs: 60,
                    bucket_start: "2026-06-05T20:35:00Z",
                    client_id: client.id,
                    interface: "eth0",
                    rx_bps_avg: 19_200_000 * networkScale,
                    rx_bytes_avg: 71_303_168,
                    rx_bytes_delta: 480_000 * networkScale,
                    sample_count: 1,
                    tx_bps_avg: 18_400_000 * networkScale,
                    tx_bytes_avg: 68_157_440,
                    tx_bytes_delta: 458_752 * networkScale,
                    updated_at: "2026-06-05T20:35:00Z",
                  },
                ]
              : [],
          network_history:
            client.id === "agent-sfo-01" &&
            monitoringNetworkRateExpectedOverrideFixture !== false
              ? [
                  [9_600_000, 9_200_000],
                  [14_400_000, 13_800_000],
                  [19_200_000, 18_400_000],
                ].map(([rxBps, txBps], index) => ({
                  bucket_secs: 60,
                  bucket_start: [
                    "2026-06-05T20:33:00Z",
                    "2026-06-05T20:34:00Z",
                    "2026-06-05T20:35:00Z",
                  ][index],
                  client_id: client.id,
                  interface: "eth0",
                  rx_bps_avg: rxBps * networkScale,
                  rx_bytes_avg: 71_303_168,
                  rx_bytes_delta: 240_000 * (index + 1) * networkScale,
                  sample_count: 1,
                  tx_bps_avg: txBps * networkScale,
                  tx_bytes_avg: 68_157_440,
                  tx_bytes_delta: 230_000 * (index + 1) * networkScale,
                  updated_at: [
                    "2026-06-05T20:33:00Z",
                    "2026-06-05T20:34:00Z",
                    "2026-06-05T20:35:00Z",
                  ][index],
                }))
              : [],
          port_speed:
            client.id === "agent-sfo-01"
              ? { bps: 1_500_000_000, display: "1.5 Gbps" }
              : null,
          primary_ping:
            monitoringPingStateCoverageFixture && clientIndex < 2
              ? {
                  checked_at: new Date().toISOString(),
                  enabled: true,
                  generation: 1,
                  latency_avg_ms: clientIndex === 0 ? 18.5 : 68,
                  loss_ratio: clientIndex === 0 ? 0 : 0.2,
                  reason: clientIndex === 0 ? null : "Intermittent packet loss",
                  state: clientIndex === 0 ? "ok" : "degraded",
                  status: clientIndex === 0 ? "ok" : "degraded",
                  target_id:
                    clientIndex === 0
                      ? "61000000-0000-4000-8000-000000000001"
                      : "61000000-0000-4000-8000-000000000002",
                  target_name:
                    clientIndex === 0
                      ? "Fixture healthy gateway"
                      : "Fixture degraded gateway",
                }
              : null,
          primary_ping_history:
            monitoringPingStateCoverageFixture && clientIndex < 2
              ? [
                  {
                    bucket_secs: 60,
                    bucket_start: new Date().toISOString(),
                    client_id: client.id,
                    generation: 1,
                    is_primary: true,
                    latency_avg_ms: clientIndex === 0 ? 18.5 : 68,
                    latency_max_ms: clientIndex === 0 ? 19 : 70,
                    latency_min_ms: clientIndex === 0 ? 18 : 66,
                    latest_checked_at: new Date().toISOString(),
                    latest_reason:
                      clientIndex === 0 ? null : "Intermittent packet loss",
                    latest_status: clientIndex === 0 ? "ok" : "degraded",
                    loss_ratio_avg: clientIndex === 0 ? 0 : 0.2,
                    loss_ratio_max: clientIndex === 0 ? 0 : 0.2,
                    sample_count: 3,
                    success_count: clientIndex === 0 ? 3 : 2,
                    target_id:
                      clientIndex === 0
                        ? "61000000-0000-4000-8000-000000000001"
                        : "61000000-0000-4000-8000-000000000002",
                    target_name:
                      clientIndex === 0
                        ? "Fixture healthy gateway"
                        : "Fixture degraded gateway",
                    updated_at: new Date().toISOString(),
                  },
                ]
              : [],
          resource_history: [],
          resources:
            client.id === "agent-sfo-01"
              ? {
                  bucket_secs: 60,
                  bucket_start: "2026-06-05T20:35:00Z",
                  client_id: client.id,
                  connections_observed_at: "2026-06-05T20:35:00Z",
                  connections_sample_count: 1,
                  cpu_cores_max: 4,
                  cpu_load_1_avg: 0.71,
                  cpu_load_1_max: 0.71,
                  cpu_load_5_avg: 0.62,
                  cpu_load_5_max: 0.62,
                  cpu_load_15_avg: 0.55,
                  cpu_load_15_max: 0.55,
                  cpu_usage_avg: 0.24,
                  cpu_usage_sample_count: 1,
                  disk_available_bytes_avg: 40_000_000_000,
                  disk_available_bytes_min: 40_000_000_000,
                  disk_sample_count: 1,
                  disk_total_bytes_max: 100_000_000_000,
                  disk_used_ratio_avg: 0.6,
                  disk_used_ratio_max: 0.6,
                  latest_observed_at: "2026-06-05T20:35:00Z",
                  memory_available_bytes_avg: 5_000_000_000,
                  memory_available_bytes_min: 5_000_000_000,
                  memory_total_bytes_max: 8_000_000_000,
                  memory_used_ratio_avg: 0.375,
                  memory_used_ratio_max: 0.375,
                  sample_count: 1,
                  swap_available_bytes_avg: 2_800_000_000,
                  swap_available_bytes_min: 2_700_000_000,
                  swap_sample_count: 1,
                  swap_total_bytes_max: 4_000_000_000,
                  swap_used_ratio_avg: 0.3,
                  swap_used_ratio_max: 0.325,
                  tcp_sockets_latest: 37,
                  udp_sockets_latest: 4,
                  updated_at: "2026-06-05T20:35:00Z",
                }
              : null,
          system_information:
            client.id === "agent-sfo-01"
              ? {
                  architecture: "x86_64",
                  cpu_model: "AMD EPYC 7B13 64-Core Processor",
                  kernel_release: "6.8.0-31-generic",
                  os_name: "Ubuntu 24.04 LTS",
                  reported_at: "2026-06-05T20:35:00Z",
                  uptime_observed_at: "2026-06-05T20:35:00Z",
                  uptime_secs: 702_000,
                  virtualization: "kvm",
                }
              : null,
          traffic:
            trafficAccountingFixture.find(
              (row) => row.client_id === client.id,
            ) ?? null,
        }));
        if (monitoringCardsOverrideFixture) {
          items.splice(
            0,
            items.length,
            ...monitoringCardsOverrideFixture.filter((card) =>
              cardAgents.some((client) => client.id === card.client.id),
            ),
          );
        }
        return items;
      };
      const monitoringDetailFixture = (clientId: string) => {
        const client =
          agentsFixture.find((candidate) => candidate.id === clientId) ??
          agentsFixture[0]!;
        const starts = [
          "2026-06-23T07:20:00Z",
          "2026-06-23T07:25:00Z",
          "2026-06-23T07:30:00Z",
        ];
        const resources = starts.map((bucketStart, index) => ({
          bucket_secs: 60,
          bucket_start: bucketStart,
          client_id: client.id,
          connections_observed_at: bucketStart,
          connections_sample_count: 1,
          cpu_cores_max: 4,
          cpu_load_1_avg: [0.72, 1.08, 0.84][index],
          cpu_load_1_max: [0.9, 1.24, 1.02][index],
          cpu_load_5_avg: [0.65, 0.82, 0.79][index],
          cpu_load_5_max: [0.78, 0.94, 0.88][index],
          cpu_load_15_avg: [0.58, 0.68, 0.71][index],
          cpu_load_15_max: [0.66, 0.75, 0.79][index],
          cpu_usage_avg: [0.22, 0.37, 0.29][index],
          cpu_usage_sample_count: 1,
          disk_available_bytes_avg: [72, 71.8, 71.7][index] * 1_000_000_000,
          disk_available_bytes_min: [71.9, 71.7, 71.6][index] * 1_000_000_000,
          disk_sample_count: 1,
          disk_total_bytes_max: 120_000_000_000,
          disk_used_ratio_avg: 1 - [72, 71.8, 71.7][index] / 120,
          disk_used_ratio_max: 1 - [71.9, 71.7, 71.6][index] / 120,
          latest_observed_at: bucketStart,
          memory_available_bytes_avg: [6.4, 6.1, 6.25][index] * 1_000_000_000,
          memory_available_bytes_min: [6.2, 5.9, 6.1][index] * 1_000_000_000,
          memory_total_bytes_max: 8_000_000_000,
          memory_used_ratio_avg: 1 - [6.4, 6.1, 6.25][index] / 8,
          memory_used_ratio_max: 1 - [6.2, 5.9, 6.1][index] / 8,
          sample_count: 1,
          swap_available_bytes_avg: [3.2, 3, 2.8][index] * 1_000_000_000,
          swap_available_bytes_min: [3.1, 2.9, 2.7][index] * 1_000_000_000,
          swap_sample_count: 1,
          swap_total_bytes_max: 4_000_000_000,
          swap_used_ratio_avg: 1 - [3.2, 3, 2.8][index] / 4,
          swap_used_ratio_max: 1 - [3.1, 2.9, 2.7][index] / 4,
          tcp_sockets_latest: [34, 41, 38][index],
          udp_sockets_latest: [5, 6, 5][index],
          updated_at: bucketStart,
        }));
        const network = starts.map((bucketStart, index) => ({
          bucket_secs: 60,
          bucket_start: bucketStart,
          client_id: client.id,
          interface: "eth0",
          rx_bps_avg: [640_000, 1_280_000, 920_000][index],
          rx_bytes_avg: [18, 18.4, 18.9][index] * 1_000_000_000,
          rx_bytes_delta: [4_800_000, 9_600_000, 6_900_000][index],
          sample_count: 1,
          tx_bps_avg: [320_000, 510_000, 420_000][index],
          tx_bytes_avg: [8, 8.2, 8.45][index] * 1_000_000_000,
          tx_bytes_delta: [2_400_000, 3_825_000, 3_150_000][index],
          updated_at: bucketStart,
        }));
        const pingTargets = [
          {
            checked_at: starts[2],
            enabled: true,
            generation: 3,
            latency_avg_ms: 22.4,
            loss_ratio: 0,
            reason: null,
            state: "ok",
            status: "ok",
            target_id: "51515151-1111-4111-8111-111111111111",
            target_name: "Singapore gateway",
          },
          {
            checked_at: starts[2],
            enabled: true,
            generation: 2,
            latency_avg_ms: 31.8,
            loss_ratio: 0.03,
            reason: "One of three probes timed out",
            state: "degraded",
            status: "degraded",
            target_id: "52525252-2222-4222-8222-222222222222",
            target_name: "Cloudflare DNS",
          },
        ];
        const ping = pingTargets.flatMap((target, targetIndex) =>
          starts.map((bucketStart, index) => ({
            bucket_secs: 60,
            bucket_start: bucketStart,
            client_id: client.id,
            generation: target.generation,
            is_primary: targetIndex === 0,
            latency_avg_ms:
              targetIndex === 0
                ? [24.2, 21.7, 22.4][index]
                : [29.6, null, 31.8][index],
            latency_max_ms:
              targetIndex === 0
                ? [25.3, 23.1, 24.0][index]
                : [31.2, null, 34.5][index],
            latency_min_ms:
              targetIndex === 0
                ? [23.4, 20.9, 21.5][index]
                : [28.4, null, 29.7][index],
            latest_checked_at: bucketStart,
            latest_reason:
              targetIndex === 1 && index === 1
                ? "Probe timeout"
                : target.reason,
            latest_status:
              targetIndex === 1 && index === 1 ? "timeout" : target.status,
            loss_ratio_avg: targetIndex === 0 ? 0 : [0, 1, 0.03][index],
            loss_ratio_max: targetIndex === 0 ? 0 : [0, 1, 0.09][index],
            sample_count: 3,
            success_count:
              targetIndex === 1 && index === 1 ? 0 : targetIndex === 1 ? 2 : 3,
            target_id: target.target_id,
            target_name: target.target_name,
          })),
        );
        return {
          client,
          product_name:
            vpsRuleValuesFixture.find(
              (rule) =>
                rule.client_id === client.id && rule.key === "product.name",
            )?.value_raw ?? null,
          network,
          network_current_detail: [
            network[network.length - 1],
            {
              ...network[network.length - 1],
              interface: "wg0",
            },
          ],
          tunnel_current_detail: telemetryTunnelsPayload().filter(
            (tunnel) =>
              tunnel.client_id === client.id && tunnel.interface === "tunab",
          ),
          ping,
          ping_targets: pingTargets,
          primary_ping: pingTargets[0],
          range: {
            end_unix: Date.parse(starts[2]) / 1_000,
            effective_points:
              monitoringRangeOverrideFixture?.effective_points ?? 3,
            effective_resolution_secs:
              monitoringRangeOverrideFixture?.effective_resolution_secs ?? 60,
            points: monitoringRangeOverrideFixture?.points ?? 11,
            requested_step_secs:
              monitoringRangeOverrideFixture?.requested_step_secs ?? 60,
            resolutions: {
              network:
                monitoringRangeOverrideFixture?.resolutions?.network ?? 60,
              ping: monitoringRangeOverrideFixture?.resolutions?.ping ?? 60,
              resources:
                monitoringRangeOverrideFixture?.resolutions?.resources ?? 60,
              traffic:
                monitoringRangeOverrideFixture?.resolutions?.traffic ?? 60,
            },
            source: monitoringRangeOverrideFixture?.source ?? "raw",
            start_unix: Date.parse(starts[0]) / 1_000,
            step_secs: monitoringRangeOverrideFixture?.step_secs ?? 60,
            window: monitoringRangeOverrideFixture?.window ?? "15m",
          },
          resources,
          system_information: null,
          traffic:
            trafficAccountingFixture.find(
              (row) => row.client_id === client.id,
            ) ?? trafficAccountingFixture[0],
          traffic_history: starts.map((bucketStart, index) => ({
            bucket_secs: 60,
            bucket_start: bucketStart,
            reset_count: 0,
            rx_bytes: [508, 509, 510][index] * 1_000_000_000,
            sample_count: 1,
            total_bytes: [2_406, 2_408, 2_410][index] * 1_000_000_000,
            tx_bytes: [1_898, 1_899, 1_900][index] * 1_000_000_000,
          })),
        };
      };

      const availableSnapshotSource = (data: unknown) => ({
        data,
        error: null,
      });
      const unavailableSnapshotSource = (error: string) => ({
        data: null,
        error,
      });
      /** A list the account may not read is answered with a code, not data. */
      const readableSnapshotSource = (
        needed: string[],
        source: unknown,
        code = "operator_scope_insufficient",
      ) => {
        const scopes = operatorScopesOverrideFixture ?? ["*"];
        return scopes.includes("*") ||
          needed.every((scope) => scopes.includes(scope))
          ? source
          : unavailableSnapshotSource(code);
      };
      const fleetSummaryPayload = () => {
        const currentAgents = visibleAgents();
        const online = currentAgents.filter(
          (agent) => agent.status === "online" && Boolean(agent.last_seen_at),
        ).length;
        const offline = currentAgents.filter((agent) =>
          ["offline", "disconnected"].includes(agent.status),
        ).length;
        const never = currentAgents.filter(
          (agent) => agent.status === "never",
        ).length;
        const stale = currentAgents.filter(
          (agent) => agent.status === "stale",
        ).length;
        const suspended = currentAgents.filter(
          (agent) => agent.status === "suspended",
        ).length;
        const revoked = currentAgents.filter(
          (agent) => agent.status === "revoked",
        ).length;
        const unknown =
          currentAgents.length -
          online -
          offline -
          never -
          suspended -
          revoked -
          stale;
        return {
          ...summaryFixture,
          never,
          offline,
          online,
          suspended,
          revoked,
          stale,
          total: currentAgents.length,
          unknown,
          warnings: offline + never + revoked + stale + unknown,
        };
      };
      const telemetryNetworkRatesPayload = () => {
        const scale =
          telemetryNetworkRateScalesFixture[
            Math.min(
              telemetryNetworkRateRequestCount,
              telemetryNetworkRateScalesFixture.length - 1,
            )
          ] ?? 1;
        telemetryNetworkRateRequestCount += 1;
        return [
          {
            client_id: "agent-fra-02",
            interface: "eth0",
            bucket_start: "2026-05-31T10:00:00Z",
            bucket_secs: 300,
            sample_count: 2,
            rx_bytes_avg: 45875200,
            tx_bytes_avg: 62914560,
            rx_bytes_delta: 65536,
            tx_bytes_delta: 131072,
            rx_bps_avg: 8738 * scale,
            tx_bps_avg: 17476 * scale,
            updated_at: "2026-05-31T10:02:05Z",
          },
          {
            client_id: "agent-fra-02",
            interface: "tunab",
            bucket_start: "2026-05-31T10:00:00Z",
            bucket_secs: 300,
            sample_count: 2,
            rx_bytes_avg: 18350080,
            tx_bytes_avg: 22544384,
            rx_bytes_delta: 0,
            tx_bytes_delta: 0,
            rx_bps_avg: 3125000,
            tx_bps_avg: 2760000,
            updated_at: "2026-05-31T10:02:05Z",
          },
          {
            client_id: "agent-fra-02",
            interface: "ovpn42",
            bucket_start: "2026-05-31T09:55:00Z",
            bucket_secs: 300,
            sample_count: 1,
            rx_bytes_avg: 7864320,
            tx_bytes_avg: 7340032,
            rx_bytes_delta: 0,
            tx_bytes_delta: 0,
            rx_bps_avg: 980000 * scale,
            tx_bps_avg: 860000 * scale,
            updated_at: "2026-05-31T10:00:10Z",
          },
          {
            client_id: "agent-sfo-01",
            interface: "eth0",
            bucket_start: "2026-05-31T10:00:00Z",
            bucket_secs: 300,
            sample_count: 3,
            rx_bytes_avg: 73400320,
            tx_bytes_avg: 68157440,
            rx_bytes_delta: 393216,
            tx_bytes_delta: 458752,
            rx_bps_avg: 19200000 * scale,
            tx_bps_avg: 18400000 * scale,
            updated_at: "2026-05-31T10:02:06Z",
          },
        ];
      };
      const telemetryTunnelsPayload = () => [
        {
          client_id: "agent-fra-02",
          observed_at: "2026-05-31T10:02:00Z",
          interface: "tunab",
          kind: "gre",
          ownership_mode: "agent_builtin",
          mutation_policy: "managed_declared_plan",
          plan_id: "dddddddd-eeee-4fff-8000-111111111111",
          plan_name: "sfo-fra-gre",
          plan_runtime_manager: "agent_builtin",
          endpoint_side: "right",
          peer_client_id: "agent-sfo-01",
          source: "declared_plan_status",
          operstate: "up",
          mtu: 1500,
          link_type: 65534,
          address: "00:00:00:00:00:00",
          rx_bytes: 18350080,
          tx_bytes: 22544384,
          traffic_source: "interface_counters",
          traffic_status: "ok",
          traffic_reason: null,
          traffic_checked_unix: 1780202520,
          adapter_health: null,
          latency_monitoring_enabled: true,
          latency_status: "down",
          latency_reason: "latency_probe_missing_healthy_sample:3/3",
          latency_primary_family: "ipv4",
          latency_target: "10.255.0.0",
          latency_checked_unix: 1780202520,
          latency_avg_ms: null,
          packet_loss_ratio: 1,
          latency_healthy_windows: 0,
          latency_missed_windows: 3,
        },
        {
          client_id: "agent-sfo-01",
          observed_at: "2026-05-31T10:02:00Z",
          interface: "tunab",
          kind: "gre",
          ownership_mode: "agent_builtin",
          mutation_policy: "managed_declared_plan",
          plan_id: "dddddddd-eeee-4fff-8000-111111111111",
          plan_name: "sfo-fra-gre",
          plan_runtime_manager: "agent_builtin",
          endpoint_side: "left",
          peer_client_id: "agent-fra-02",
          source: "declared_plan_status",
          operstate: "up",
          mtu: 1476,
          link_type: 778,
          address: "00:00:00:00:00:00",
          rx_bytes: 22544384,
          tx_bytes: 18350080,
          traffic_source: "interface_counters",
          traffic_status: "ok",
          traffic_reason: null,
          traffic_checked_unix: 1780202520,
          adapter_health: null,
          latency_monitoring_enabled: true,
          latency_status: "healthy",
          latency_reason: "probe_ok",
          latency_primary_family: "ipv4",
          latency_target: "10.255.0.1",
          latency_checked_unix: 1780202520,
          latency_avg_ms: 18.4,
          packet_loss_ratio: 0,
          latency_healthy_windows: 5,
          latency_missed_windows: 0,
        },
        {
          client_id: "agent-sfo-01",
          observed_at: "2026-05-31T10:00:00Z",
          interface: "ovpn42",
          kind: "openvpn",
          ownership_mode: "external_observed",
          mutation_policy: "observe_only_declared_plan",
          plan_id: "eeeeeeee-ffff-4000-8111-222222222222",
          plan_name: "external-openvpn-observed",
          plan_runtime_manager: "external_observed",
          endpoint_side: "left",
          peer_client_id: "agent-fra-02",
          source: "declared_interface_status",
          operstate: "up",
          mtu: 1500,
          link_type: null,
          address: null,
          rx_bytes: 7340032,
          tx_bytes: 7864320,
          traffic_source: "interface_counters",
          traffic_status: "ok",
          traffic_reason: null,
          traffic_checked_unix: 1780202400,
          adapter_health: null,
          latency_monitoring_enabled: true,
          latency_status: "healthy",
          latency_reason: "probe_ok",
          latency_primary_family: "ipv4",
          latency_target: "10.44.0.1",
          latency_checked_unix: 1780202400,
          latency_avg_ms: 18.1,
          packet_loss_ratio: 0,
          latency_healthy_windows: 3,
          latency_missed_windows: 0,
        },
        {
          client_id: "agent-fra-02",
          observed_at: "2026-05-31T10:00:00Z",
          interface: "ovpn42",
          kind: "openvpn",
          ownership_mode: "external_observed",
          mutation_policy: "observe_only_declared_plan",
          plan_id: "eeeeeeee-ffff-4000-8111-222222222222",
          plan_name: "external-openvpn-observed",
          plan_runtime_manager: "external_observed",
          endpoint_side: "right",
          peer_client_id: "agent-sfo-01",
          source: "declared_interface_status",
          operstate: "unknown",
          mtu: 1500,
          link_type: null,
          address: null,
          rx_bytes: 7864320,
          tx_bytes: 7340032,
          traffic_source: "interface_counters",
          traffic_status: "ok",
          traffic_reason: null,
          traffic_checked_unix: 1780202400,
          adapter_health: null,
          latency_monitoring_enabled: true,
          latency_status: "missed",
          latency_reason: "latency_probe_missing_healthy_sample:1/3",
          latency_primary_family: "ipv4",
          latency_target: "10.44.0.0",
          latency_checked_unix: 1780202400,
          latency_avg_ms: null,
          packet_loss_ratio: 1,
          latency_healthy_windows: 0,
          latency_missed_windows: 1,
        },
      ];
      const dashboardOverviewPayload = (requestUrl: string, selected?:string[]) => {
        const params = new URL(requestUrl, window.location.href).searchParams;
        const requestedWindow = params.get("window") ?? "1d";
        const requestedGroupBy = params.get("group_by") ?? "labels";
        const requestedResourceMetric =
          params.get("resource_metric") ??
          dashboardOverviewFixture.resource_curve.metric;
        const scopeKind = params.get("scope_kind") ?? "all";
        const scopeValue = params.get("scope_value");
        const startAt = params.get("start_at");
        const endAt = params.get("end_at");
        const scopedAgents = dashboardAgents().filter((agent) => {
          if (agent.status==="suspended") return false;
          if(scopeKind==="clients") return selected?.includes(agent.id);
          if (scopeKind === "all" || !scopeValue) return true;
          if (scopeKind === "client") {
            return agent.id === scopeValue || agent.display_name === scopeValue;
          }
          const expected =
            scopeKind === "provider" || scopeKind === "country"
              ? scopeValue.startsWith(`${scopeKind}:`)
                ? scopeValue
                : `${scopeKind}:${scopeValue}`
              : scopeValue;
          return agent.tags.includes(expected);
        });
        const scopedClientIds = new Set(scopedAgents.map((agent) => agent.id));
        const scopedResourceSeries =
          dashboardOverviewFixture.resource_curve.series
            .filter((series) => scopedClientIds.has(series.client_id))
            .map((series) => {
              if (requestedResourceMetric === "cpu_load") return series;

              const transform =
                requestedResourceMetric === "memory_used"
                  ? (value: number) =>
                      0.36 + Math.min(Math.max(value, 0) / 4, 0.52)
                  : (value: number) =>
                      0.82 - Math.min(Math.max(value, 0) / 4, 0.62);
              const points = series.points.map((point) => ({
                ...point,
                value: transform(point.value),
              }));

              return {
                ...series,
                critical_threshold: null,
                current: points.at(-1)?.value ?? transform(series.current),
                peak: transform(series.peak),
                points,
                threshold_direction:
                  requestedResourceMetric === "memory_used" ? "above" : "below",
                warning_threshold: null,
              };
            });
        return {
          ...dashboardOverviewFixture,
          group_by: requestedGroupBy,
          label_clusters: dashboardOverviewFixture.label_clusters.map(
            (cluster) => ({
              ...cluster,
              counts_truncated:
                dashboardCountsTruncatedFixture || cluster.counts_truncated,
            }),
          ),
          operations: {
            ...dashboardOverviewFixture.operations,
            alerts_truncated:
              dashboardCountsTruncatedFixture ||
              dashboardOverviewFixture.operations.alerts_truncated,
            backups_truncated:
              dashboardCountsTruncatedFixture ||
              dashboardOverviewFixture.operations.backups_truncated,
            running_jobs_truncated:
              dashboardCountsTruncatedFixture ||
              dashboardOverviewFixture.operations.running_jobs_truncated,
          },
          resource_curve: {
            ...dashboardOverviewFixture.resource_curve,
            latest_sample_at:
              dashboardLatestSampleAtOverrideFixture ??
              dashboardOverviewFixture.resource_curve.latest_sample_at,
            metric: requestedResourceMetric,
            sampled_clients: scopedResourceSeries.length,
            series: scopedResourceSeries,
          },
          resources: {
            ...dashboardOverviewFixture.resources,
            sampled_clients: scopedResourceSeries.length,
          },
          summary: {
            ...dashboardOverviewFixture.summary,
            ...dashboardSummaryOverrideFixture,
            ...(scopeKind==="clients"?{
              total:scopedAgents.length,
              online:scopedAgents.filter(agent=>agent.status==="online").length,
              offline:scopedAgents.filter(agent=>agent.status==="offline").length,
            }:{}),
            running_jobs_truncated:
              dashboardCountsTruncatedFixture ||
              dashboardOverviewFixture.summary.running_jobs_truncated,
            warnings_truncated:
              dashboardCountsTruncatedFixture ||
              dashboardOverviewFixture.summary.warnings_truncated,
          },
          scope: {
            kind: scopeKind,
            client_ids:[...scopedClientIds].sort(),
            missing_client_ids:selected?.filter(id=>!scopedClientIds.has(id))??[],
            label:scopeKind==="clients"?"Selected servers":
              scopeKind === "all"
                ? "All VPS"
                : scopeKind === "provider"
                  ? `provider:${scopeValue}`
                  : scopeKind === "country"
                    ? `country:${scopeValue}`
                    : scopeValue,
            matched_clients: scopedAgents.length,
            query: scopeValue ? `${scopeKind}:${scopeValue}` : null,
            value: scopeValue,
          },
          time_range: {
            ...dashboardOverviewFixture.time_range,
            end_at: endAt ?? dashboardOverviewFixture.time_range.end_at,
            mode: startAt
              ? "custom"
              : requestedWindow === "all"
                ? "all"
                : "window",
            start_at: startAt ?? dashboardOverviewFixture.time_range.start_at,
            window: startAt ? null : requestedWindow,
          },
          window: requestedWindow,
        };
      };

      const applySuspensionFixture = (
        clientId: string,
        action: "suspend" | "unsuspend",
        reason: unknown,
      ) => {
        const agent = agentsFixture.find(
          (candidate) => candidate.id === clientId,
        );
        if (!agent) return null;
        const fromStatus = agent.status;
        agent.status = action === "suspend" ? "suspended" : "stale";
        return {
          agent,
          resolved_alert_count: action === "suspend" ? 1 : 0,
          skipped_unstarted_job_ids:
            action === "suspend"
              ? ["91919191-9191-4191-8191-919191919191"]
              : [],
          suspended_at: action === "suspend" ? "2026-06-05T20:45:00Z" : null,
          suspended_by:
            action === "suspend"
              ? "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
              : null,
          suspended_from_status: action === "suspend" ? fromStatus : null,
          suspended_reason: action === "suspend" ? (reason ?? null) : null,
        };
      };

      const successfulDeleteFixture = (clientId: string) => {
        deletedAgentIds.add(clientId);
        return {
          client_id: clientId,
          deleted: true,
          deleted_at: "2026-06-02T10:07:00Z",
          post_commit: [
            {
              error: null,
              operation: "gateway_session_disconnect",
              status: "completed",
            },
            {
              error: null,
              operation: "job_terminal_reconciliation",
              status: "completed",
            },
          ],
          runtime_sync: [
            ...agentDeleteSyncJobIdsFixture.map((jobId, index) => ({
              client_id: index === 0 ? "agent-fra-02" : `peer-${index + 1}`,
              error: null,
              job_id: jobId,
              status: "queued",
            })),
            ...agentDeleteFailedClientIdsFixture.map((failedClientId) => ({
              client_id: failedClientId,
              error:
                "Runtime apply job could not be queued because the server failed while creating it. Desired state remains saved; inspect API logs and retry",
              job_id: null,
              status: "queue_failed",
            })),
          ],
        };
      };

      const publishFleetStateInvalidationFixture = (changedCount: number) => {
        if (changedCount === 0) return;
        window.setTimeout(() => {
          const socket = (
            window as typeof window & {
              __vpsmanTestWebSockets: Array<EventTarget>;
            }
          ).__vpsmanTestWebSockets.at(-1);
          socket?.dispatchEvent(
            new MessageEvent("message", {
              data: JSON.stringify({
                type: "fleet_state_invalidated",
              }),
            }),
          );
        }, 0);
      };

      // Anchor all four examples to one instant, preserving the original
      // intervals. Advancing the test clock should age real observations.
      const shiftNetworkTime = Date.now() - Date.parse("2026-05-31T10:10:00Z");
      const observationDate = (time: string) => new Date(Date.parse(time) + shiftNetworkTime).toISOString();
      const observed = networkObservationsFixture.map((row) => ({
        ...row,
        observed_at: observationDate(row.observed_at),
        received_at: observationDate(row.received_at),
      }));
      window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : String(input);
        const pathname = new URL(url, window.location.href).pathname;
        const method = (
          init?.method ?? (input instanceof Request ? input.method : "GET")
        ).toUpperCase();
        const trackedWindow = window as typeof window & {
          __vpsmanFetchRequests?: Array<{ method: string; url: string }>;
        };
        trackedWindow.__vpsmanFetchRequests ??= [];
        trackedWindow.__vpsmanFetchRequests.push({ method, url });
        if (pathname === "/api/v1/home/snapshot" && method === "GET") {
          if (homeSnapshotHeld) {
            await new Promise<void>((resolve) => {
              homeSnapshotWaiters.push(resolve);
            });
          }
          const fleetSummary = availableSnapshotSource(fleetSummaryPayload());
          const fleetAgents = availableSnapshotSource(dashboardAgents());
          const telemetryRollups =
            telemetryFailurePathFixture === "rollups"
              ? unavailableSnapshotSource("telemetry_rollups_unavailable")
              : availableSnapshotSource([]);
          const telemetryNetworkRates =
            telemetryFailurePathFixture === "network-rates"
              ? unavailableSnapshotSource("telemetry_network_rates_unavailable")
              : availableSnapshotSource(telemetryNetworkRatesPayload());
          const fleetAlerts = ["current", "both"].includes(
            fleetAlertSourceFailureFixture ?? "",
          )
            ? unavailableSnapshotSource(
                "Simulated current fleet alert source failure.",
              )
            : availableSnapshotSource(fleetAlertsFixture.slice(0,200));
          let homeMonitoringCards;
          if (homeSnapshotSourceFailureFixture === "monitoring_cards") {
            homeMonitoringCards = unavailableSnapshotSource(
              "home_snapshot_monitoring_cards_unavailable",
            );
          } else {
            if (monitoringCardsDelayMsFixture > 0) {
              await new Promise((resolve) =>
                window.setTimeout(resolve, monitoringCardsDelayMsFixture),
              );
            }
            homeMonitoringCards = availableSnapshotSource(
              monitoringCardItemsPayload(null),
            );
          }
          const homeSystemDashboard =
            homeSnapshotSourceFailureFixture === "system_dashboard"
              ? unavailableSnapshotSource(
                  "home_snapshot_system_dashboard_unavailable",
                )
              : availableSnapshotSource(
                  new URL(url, window.location.href).searchParams.get(
                    "include_system_history",
                  ) === "false"
                    ? { ...systemDashboardFixture, series: [] }
                    : systemDashboardFixture,
                );
          return jsonResponse({
            generated_at: "2026-06-05T20:44:58Z",
            operator: operatorView(currentOperatorRecord),
            summary: fleetSummary,
            agents: fleetAgents,
            telemetry_rollups: telemetryRollups,
            telemetry_network_rates: telemetryNetworkRates,
            fleet_alerts: readableSnapshotSource(
              ["fleet:read", "backups:read"],
              fleetAlerts,
              "forbidden",
            ),
            fleet_alerts_truncated: fleetAlertsTruncatedFixture,
            monitoring_cards: homeMonitoringCards,
            jobs: availableSnapshotSource(jobsFixture),
            file_transfers: availableSnapshotSource(fileTransfersFixture),
            terminal_sessions: availableSnapshotSource(terminalSessionsFixture),
            backups: availableSnapshotSource(backupsFixture),
            backup_artifacts: availableSnapshotSource(artifactsFixture),
            audit: availableSnapshotSource(auditLogsFixture),
            schedules: availableSnapshotSource(
              currentSchedules.filter((schedule) => !schedule.deleted_at).slice(0,1000),
            ),
            system_dashboard: homeSystemDashboard,
            dashboard_overview: availableSnapshotSource(
              dashboardOverviewPayload(url),
            ),
          });
        }
        if (pathname === "/api/v1/dashboard/overview") {
          const selected=method==="POST"?await readJsonBody(input,init) as {client_ids:string[]}:null;
          return jsonResponse(dashboardOverviewPayload(url,selected?.client_ids));
        }
        if (pathname === "/api/v1/system/dashboard") {
          return jsonResponse(systemDashboardFixture);
        }
        if (pathname === "/api/v1/admin/suite-config") {
          if (method === "GET") {
            requests.suiteConfigReads += 1;
            return jsonResponse({
              revision: String(suiteConfigVersion).padStart(64, "0"),
              api_environment: {},
              api_started_at: "2026-06-02T10:00:00Z",
              api_build: {
                version: "9.8.7",
                release_tag: "v9.8.7",
                build_number: 45,
              },
              keys_changed_since_api_start:
                suiteConfigChanges(suiteConfigTomlFixture) ?? [],
              effective_require_registered_agent_updates: false,
              exists: true,
              hot_reload_note:
                "API dispatcher limits, gateway-control read timeout, job-output artifact threshold, update-registration enforcement, gateway runtime timing, and worker tick/schedule/notification/webhook/retention controls are applied by running services after this file changes.",
              path: "config/vpsman.toml",
              redacted: suiteConfigRedactedFixture,
              restart_required_note:
                "Bind addresses, gateway/API URLs and identities, database URL/migration path/pool sizes, secret refs, object-store clients and local object directories, worker once mode, and connect/write timeout changes require service restart.",
              toml: currentSuiteConfigToml,
              validation: suiteConfigValidationFixture,
            });
          }
          if (method === "PUT") {
            const body = (await requestJsonBody(input, init)) as {
              toml?: string;
              expected_revision?: string;
            };
            requests.suiteConfigs.push(body);
            if (
              body.expected_revision !==
              String(suiteConfigVersion).padStart(64, "0")
            ) {
              return jsonResponse({ error: "suite_config_review_stale" }, 409);
            }
            const toml = body.toml ?? currentSuiteConfigToml;
            const changedKeys = suiteConfigChanges(toml);
            if (!changedKeys) {
              return jsonResponse({ error: "suite_config_invalid" }, 400);
            }
            currentSuiteConfigToml = toml;
            suiteConfigVersion++;
            return jsonResponse({
              audit_status: "applied_recorded",
              changed_keys: changedKeys,
              path: "config/vpsman.toml",
              validation: suiteConfigValidationFixture,
            });
          }
        }
        if (pathname === "/api/v1/admin/suite-config/validate") {
          const body = (await requestJsonBody(input, init)) as {
            toml?: string;
          };
          const draftToml = body.toml ?? currentSuiteConfigToml;
          const changedKeys = suiteConfigChanges(draftToml);
          return changedKeys
            ? jsonResponse({
                changed_keys: changedKeys,
                exists: true,
                old_redacted: suiteConfigRedactedFixture,
                path: "config/vpsman.toml",
                redacted: suiteConfigRedactedFixture,
                validation: suiteConfigValidationFixture,
              })
            : jsonResponse({ error: "suite_config_invalid" }, 400);
        }
        if (pathname === "/api/v1/fleet/snapshot" && method === "GET") {
          if (fleetSnapshotsHeld) {
            await new Promise<void>((resolve) =>
              fleetSnapshotWaiters.push(resolve),
            );
          }
          if (
            deletedAgentIds.size > 0 &&
            fleetSnapshotAfterDeleteDelayMsFixture > 0
          ) {
            await new Promise((resolve) =>
              window.setTimeout(
                resolve,
                requireRegisteredUpdates,
      fleetSnapshotAfterDeleteDelayMsFixture,
              ),
            );
          }
          const mode = new URL(url, window.location.href).searchParams.get(
            "mode",
          );
          requests.fleetSnapshotReads.push({ mode });
          if (mode !== "live" && mode !== "full") {
            return jsonResponse(
              {
                error: "fleet_snapshot_mode_invalid",
                message: "fleet snapshot mode must be live or full",
              },
              400,
            );
          }
          const summary = availableSnapshotSource(fleetSummaryPayload());
          const agents = availableSnapshotSource(dashboardAgents());
          const telemetryRollups =
            telemetryFailurePathFixture === "rollups"
              ? unavailableSnapshotSource("telemetry_rollups_unavailable")
              : availableSnapshotSource([]);
          const telemetryNetworkRates =
            telemetryFailurePathFixture === "network-rates"
              ? unavailableSnapshotSource("telemetry_network_rates_unavailable")
              : availableSnapshotSource(telemetryNetworkRatesPayload());
          const telemetryTunnels =
            telemetryFailurePathFixture === "tunnels"
              ? unavailableSnapshotSource("telemetry_tunnels_unavailable")
              : availableSnapshotSource(telemetryTunnelsPayload());
          const snapshot: Record<string, unknown> = {
            require_registered_agent_updates: requireRegisteredUpdates,
            agents,
            generated_at: "2026-06-02T10:02:00Z",
            mode,
            summary,
            telemetry_network_rates: telemetryNetworkRates,
            telemetry_rollups: telemetryRollups,
            telemetry_tunnels: telemetryTunnels,
            telemetry_uptimes:
              uptimeSourceWindow.__vpsmanTestTelemetryUptimesSource,
          };
          if (mode === "full") {
            const fleetAlerts = ["current", "both"].includes(
              fleetAlertSourceFailureFixture ?? "",
            )
              ? unavailableSnapshotSource(
                  "Simulated current fleet alert source failure.",
                )
              : availableSnapshotSource(fleetAlertsFixture.slice(0,200));
            const fleetAlertHistory = ["history", "both"].includes(
              fleetAlertSourceFailureFixture ?? "",
            )
              ? unavailableSnapshotSource(
                  "Simulated fleet alert history source failure.",
                )
              : availableSnapshotSource(fleetAlertHistoryFixture.slice(0,200));
            Object.assign(snapshot, {
              current_policy_alerts: availableSnapshotSource(
                currentPolicyAlertsFixture,
              ),
              current_policy_alerts_truncated:
                currentPolicyAlertsTruncatedFixture,
              fleet_alert_notification_channels: readableSnapshotSource(
                ["integrations:read"],
                availableSnapshotSource(fleetAlertNotificationChannelsFixture),
              ),
              fleet_alert_notifications: readableSnapshotSource(
                ["integrations:read"],
                availableSnapshotSource(fleetAlertNotificationsFixture),
              ),
              fleet_alert_notifications_truncated:
                fleetAlertNotificationsTruncatedFixture,
              fleet_alert_policies: availableSnapshotSource(
                fleetAlertPoliciesFixture,
              ),
              fleet_alert_history: readableSnapshotSource(
                ["fleet:read", "backups:read"],
                fleetAlertHistory,
                "forbidden",
              ),
              fleet_alert_history_truncated: fleetAlertHistoryTruncatedFixture,
              fleet_alerts: readableSnapshotSource(
                ["fleet:read", "backups:read"],
                fleetAlerts,
                "forbidden",
              ),
              fleet_alerts_truncated: fleetAlertsTruncatedFixture,
              policy_alerts: availableSnapshotSource(policyAlertsFixture),
              policy_alerts_truncated: policyAlertsTruncatedFixture,
              traffic_accounting: availableSnapshotSource(
                trafficAccountingFixture,
              ),
              vps_rule_values: readableSnapshotSource(
                ["config:read"],
                availableSnapshotSource(vpsRuleValuesFixture),
              ),
              webhook_rule_deliveries: readableSnapshotSource(
                ["integrations:read", "jobs:read"],
                availableSnapshotSource(webhookDeliveriesFixture),
              ),
              webhook_rule_deliveries_truncated: false,
              webhook_rules: readableSnapshotSource(
                ["integrations:read", "jobs:read"],
                availableSnapshotSource(webhookRulesFixture),
              ),
            });
          }
          return jsonResponse(snapshot);
        }
        if (pathname === "/api/v1/fleet/summary") {
          return jsonResponse(fleetSummaryPayload());
        }
        if (pathname === "/api/v1/fleet-alerts/resolve" && method === "POST") {
          const body = (await readJsonBody(input, init)) as {
            confirmed?: boolean;
            reason?: string;
            items?: Array<{
              alert_id?: string;
              expected_trigger_generation?: number;
            }>;
          };
          requests.fleetAlertResolutions.push(body);
          const reason = body.reason?.trim() ?? "";
          const items = body.items ?? [];
          if (
            !body.confirmed ||
            !reason ||
            reason.length > 1024 ||
            items.length < 1 ||
            items.length > 1_000
          ) {
            return jsonResponse(
              {
                error: "fleet_alert_resolution_invalid",
                message:
                  "Resolution requires a bounded reviewed batch, explicit confirmation, and a reason of at most 1024 characters.",
              },
              400,
            );
          }
          const reviewed = items.map((item) => {
            const alert = fleetAlertsFixture.find(
              (stored) => stored.id === item.alert_id,
            );
            return { alert, item };
          });
          if (
            reviewed.some(
              ({ alert, item }) =>
                !alert ||
                alert.record_kind !== "event" ||
                !["triggered", "persisting"].includes(alert.lifecycle.state) ||
                alert.lifecycle.trigger_generation !==
                  item.expected_trigger_generation,
            )
          ) {
            return jsonResponse(
              {
                error: "fleet_alert_resolution_snapshot_stale",
                message: "The reviewed incident batch is no longer current.",
              },
              409,
            );
          }
          const resolvedAlerts = reviewed.map(({ alert }) => {
            const current = alert!;
            const resolvedAlert = {
              ...current,
              lifecycle: {
                ...current.lifecycle,
                resolution_actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
                resolution_note: reason,
                resolution_reason: "operator_resolved",
                resolved_at: "2026-07-01T12:00:00Z",
                state: "resolved",
              },
            };
            const alertIndex = fleetAlertsFixture.findIndex(
              (stored) => stored.id === current.id,
            );
            fleetAlertsFixture.splice(alertIndex, 1);
            const eventReviewIndex = fleetAlertEventsFixture.findIndex(
              (stored) => stored.id === current.id,
            );
            if (eventReviewIndex >= 0) {
              fleetAlertEventsFixture.splice(eventReviewIndex, 1);
            }
            const historyIndex = fleetAlertHistoryFixture.findIndex(
              (stored) => stored.id === current.id,
            );
            if (historyIndex >= 0) {
              fleetAlertHistoryFixture.splice(historyIndex, 1, resolvedAlert);
            } else {
              fleetAlertHistoryFixture.unshift(resolvedAlert);
            }
            return resolvedAlert;
          });
          return jsonResponse({
            alerts: resolvedAlerts,
          });
        }
        if (
          pathname.startsWith("/api/v1/fleet-alerts/") &&
          pathname.endsWith("/resolve") &&
          method === "POST"
        ) {
          const body = (await readJsonBody(input, init)) as {
            confirmed?: boolean;
            reason?: string;
          };
          const alertId = decodeURIComponent(
            pathname.slice("/api/v1/fleet-alerts/".length, -"/resolve".length),
          );
          requests.fleetAlertResolutions.push({ alert_id: alertId, ...body });
          const alertIndex = fleetAlertsFixture.findIndex(
            (alert) => alert.id === alertId,
          );
          const alert = fleetAlertsFixture[alertIndex];
          if (!alert) {
            const terminal = fleetAlertHistoryFixture.find(
              (stored) =>
                stored.id === alertId &&
                stored.record_kind === "event" &&
                stored.lifecycle.state === "resolved",
            );
            if (terminal) {
              return jsonResponse(terminal);
            }
          }
          if (
            !alert ||
            alert.record_kind !== "event" ||
            !["triggered", "persisting"].includes(alert.lifecycle.state)
          ) {
            return jsonResponse(
              {
                error: "fleet_alert_not_resolvable",
                message:
                  "Only a current Triggered or Persisting occurrence can be resolved.",
              },
              409,
            );
          }
          const reason = body.reason?.trim() ?? "";
          if (!body.confirmed || !reason || reason.length > 1024) {
            return jsonResponse(
              {
                error: "fleet_alert_resolution_invalid",
                message:
                  "Resolution requires explicit confirmation and a reason of at most 1024 characters.",
              },
              400,
            );
          }
          const resolvedAlert = {
            ...alert,
            lifecycle: {
              ...alert.lifecycle,
              resolution_actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
              resolution_note: reason,
              resolution_reason: "operator_resolved",
              resolved_at: "2026-07-01T12:00:00Z",
              state: "resolved",
            },
          };
          fleetAlertsFixture.splice(alertIndex, 1);
          const eventReviewIndex = fleetAlertEventsFixture.findIndex(
            (stored) => stored.id === alertId,
          );
          if (eventReviewIndex >= 0) {
            fleetAlertEventsFixture.splice(eventReviewIndex, 1);
          }
          const historyIndex = fleetAlertHistoryFixture.findIndex(
            (stored) => stored.id === alertId,
          );
          if (historyIndex >= 0) {
            fleetAlertHistoryFixture.splice(historyIndex, 1, resolvedAlert);
          } else {
            fleetAlertHistoryFixture.unshift(resolvedAlert);
          }
          return jsonResponse(resolvedAlert);
        }
        if (
          pathname === "/api/v1/fleet-alert-events/sync" &&
          method === "POST"
        ) {
          const body = (await readJsonBody(input, init)) as {
            known_alert_ids?: unknown;
          };
          const knownAlertIds = Array.isArray(body.known_alert_ids)
            ? body.known_alert_ids.filter(
                (alertId): alertId is string => typeof alertId === "string",
              )
            : [];
          requests.fleetAlertEventReviews.push({
            kind: "sync",
            known_alert_ids: knownAlertIds,
          });
          if (fleetAlertEventReviewFailureFixture) {
            return jsonResponse(
              {
                error: "fleet_alert_event_sync_unavailable",
                message:
                  "Simulated current occurrence synchronization failure.",
              },
              503,
            );
          }
          if (
            fleetAlertEventReviewRefreshAddsNewFixture &&
            fleetAlertExternalChangePending &&
            !fleetAlertEventsFixture.some(
              (alert) => alert.id === "fleet-alert-new-after-review-end",
            )
          ) {
            fleetAlertExternalChangePending = false;
            const externallyResolvedIndex = fleetAlertEventsFixture.findIndex(
              (alert) => alert.title === "Older incident beyond snapshot cap",
            );
            if (externallyResolvedIndex >= 0) {
              fleetAlertEventsFixture.splice(externallyResolvedIndex, 1);
            }
            const newest = fleetAlertEventsFixture[0];
            fleetAlertEventsFixture.unshift({
              ...newest,
              id: "fleet-alert-new-after-review-end",
              lifecycle: {
                ...newest.lifecycle,
                last_confirmed_at: "2026-06-02T10:05:00Z",
                triggered_at: "2026-06-02T10:05:00Z",
              },
              observed_at: "2026-06-02T10:05:00Z",
              operator_state: "open",
              state_actor_id: null,
              state_reason: null,
              state_revision: 0,
              state_updated_at: null,
              target_id: "fixture-terminal-job-new",
              title: "New incident after review reached end",
            });
          }
          const authoritativeEvents = fleetAlertEventsFixture.map(
            (alert) =>
              fleetAlertsFixture.find((current) => current.id === alert.id) ??
              alert,
          );
          const headItems = authoritativeEvents.slice(0, 200);
          const hasMore = fleetAlertEventsFixture.length > headItems.length;
          const knownIds = new Set(knownAlertIds);
          return jsonResponse({
            current_items: authoritativeEvents.filter((alert) =>
              knownIds.has(alert.id),
            ),
            head: {
              has_more: hasMore,
              items: headItems,
              next_cursor: hasMore
                ? `fixture-event-cursor:${headItems.length}`
                : null,
            },
          });
        }
        if (pathname === "/api/v1/fleet-alert-events" && method === "GET") {
          const requestUrl = new URL(url, window.location.href);
          const cursor = requestUrl.searchParams.get("cursor");
          requests.fleetAlertEventReviews.push({ kind: "older", cursor });
          if (fleetAlertEventReviewFailureFixture) {
            return jsonResponse(
              {
                error: "fleet_alert_events_unavailable",
                message: "Simulated unresolved occurrence review failure.",
              },
              503,
            );
          }
          const offset = cursor
            ? Number(cursor.replace("fixture-event-cursor:", ""))
            : 0;
          if (!Number.isInteger(offset) || offset < 0) {
            return jsonResponse(
              {
                error: "fleet_alert_cursor_invalid",
                message: "Fixture incident cursor is invalid.",
              },
              400,
            );
          }
          const limit = Math.min(
            200,
            Math.max(1, Number(requestUrl.searchParams.get("limit") ?? 50)),
          );
          const items = fleetAlertEventsFixture
            .slice(offset, offset + limit)
            .map(
              (alert) =>
                fleetAlertsFixture.find((current) => current.id === alert.id) ??
                alert,
            );
          const nextOffset = offset + items.length;
          const hasMore = nextOffset < fleetAlertEventsFixture.length;
          return jsonResponse({
            has_more: hasMore,
            items,
            next_cursor: hasMore ? `fixture-event-cursor:${nextOffset}` : null,
          });
        }
        if (pathname === "/api/v1/fleet-alerts" && method === "GET") {
          if (
            fleetAlertSourceFailureFixture === "current" ||
            fleetAlertSourceFailureFixture === "both"
          ) {
            return jsonResponse(
              {
                error: "fleet_alerts_unavailable",
                message: "Simulated current fleet alert source failure.",
              },
              503,
            );
          }
          return jsonResponse(fleetAlertsFixture);
        }
        if (pathname === "/api/v1/fleet-alerts/search" && method === "POST") {
          const query = (await readJsonBody(input, init)) as {
            view: "current" | "history" | "conditions";
            client_ids?: string[];
            severity?: string;
            category?: string;
            start_unix?: number | null;
            cursor?: string | null;
            limit: number;
          };
          requests.alertPages.push(query);
          const history = query.view === "history";
          if (
            (!history && fleetAlertsTruncatedFixture && !fleetAlertsFixture.length) ||
            fleetAlertSourceFailureFixture === "both" ||
            fleetAlertSourceFailureFixture === (history ? "history" : "current")
          ) {
            return jsonResponse(
              { message: "Alerts are unavailable", error: "alerts_unavailable" },
              503,
            );
          }
          const all = history
            ? fleetAlertHistoryFixture
            : [
                ...fleetAlertsFixture.filter((alert) => alert.record_kind !== "event"),
                ...(query.view === "conditions" ? [] : fleetAlertEventsFixture),
              ];
          const matches = all.filter(
            (alert) =>
              (!query.client_ids ||
                (alert.client_id !== null &&
                  query.client_ids.includes(alert.client_id))) &&
              (!query.category || query.category === alert.category) &&
              (!query.severity || query.severity === alert.severity) &&
              (!query.start_unix ||
                Date.parse(alert.lifecycle.triggered_at) >= query.start_unix * 1000),
          );
          const start = query.cursor
            ? matches.findIndex((a) => a.id === query.cursor) + 1
            : 0;
          const items = matches.slice(start, start + query.limit);
          const more = matches.length > start + items.length;
          return jsonResponse({
            items,
            has_more: more,
            next_cursor: more ? items.at(-1)?.id : null,
          });
        }
        if (pathname === "/api/v1/fleet-alert-history" && method === "GET") {
          if (
            fleetAlertSourceFailureFixture === "history" ||
            fleetAlertSourceFailureFixture === "both"
          ) {
            return jsonResponse(
              {
                error: "fleet_alert_history_unavailable",
                message: "Simulated fleet alert history source failure.",
              },
              503,
            );
          }
          return jsonResponse(fleetAlertHistoryFixture);
        }
        if (pathname === "/api/v1/fleet-alert-states" && method === "GET") {
          return jsonResponse(fleetAlertStatesFixture);
        }
        if (
          pathname === "/api/v1/fleet-alert-states/bulk" &&
          method === "POST"
        ) {
          const body = (await readJsonBody(input, init)) as {
            action?: string;
            confirmed?: boolean;
            items?: Array<{
              alert_id?: string;
              expected_revision?: number;
            }>;
            muted_for_secs?: number | null;
            reason?: string | null;
          };
          requests.fleetAlertStates.push(body);
          if (fleetAlertStateFailureFixture) {
            return jsonResponse(
              {
                error: "fleet_alert_state_snapshot_stale",
                message: "Simulated fleet alert triage failure.",
              },
              409,
            );
          }
          const items = body.items ?? [];
          const ids = items.map((item) => item.alert_id ?? "");
          if (
            !body.confirmed ||
            items.length === 0 ||
            items.length > 1_000 ||
            ids.some((id) => !id) ||
            new Set(ids).size !== ids.length
          ) {
            return jsonResponse(
              {
                error: "fleet_alert_state_items_invalid",
                message: "The alert-state batch is invalid.",
              },
              400,
            );
          }
          const currentRevision = (alertId: string) =>
            fleetAlertStatesFixture.find((state) => state.alert_id === alertId)
              ?.revision ??
            [...fleetAlertsFixture, ...fleetAlertEventsFixture].find(
              (alert) => alert.id === alertId,
            )?.state_revision ??
            0;
          if (
            items.some(
              (item) =>
                currentRevision(item.alert_id ?? "") !== item.expected_revision,
            )
          ) {
            return jsonResponse(
              {
                error: "fleet_alert_state_snapshot_stale",
                message: "The reviewed alert state changed.",
              },
              409,
            );
          }
          const states = items
            .map((item) => {
              const alertId = item.alert_id ?? "";
              const storedState = fleetAlertStatesFixture.find(
                (state) => state.alert_id === alertId,
              );
              const currentAlert = [
                ...fleetAlertsFixture,
                ...fleetAlertEventsFixture,
              ].find((alert) => alert.id === alertId);
              const state =
                body.action === "clear"
                  ? "open"
                  : body.action === "mute"
                    ? "muted"
                    : body.action === "escalate"
                      ? "escalated"
                      : "acknowledged";
              const mutedUntilUnix = state === "muted" ? 1_900_000_000 : null;
              const escalationLevel =
                state === "escalated"
                  ? (storedState?.escalation_level ??
                      currentAlert?.escalation_level ??
                      0) + 1
                  : state === "open"
                    ? 0
                    : (storedState?.escalation_level ??
                      currentAlert?.escalation_level ??
                      0);
              const revision = currentRevision(alertId) + 1;
              const next = {
                actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
                alert_id: alertId,
                created_at: storedState?.created_at ?? "2026-06-02T10:02:00Z",
                escalation_level: escalationLevel,
                muted_until_unix: mutedUntilUnix,
                reason: body.reason ?? null,
                revision,
                state,
                updated_at: "2026-06-02T10:02:00Z",
              };
              const stateIndex = fleetAlertStatesFixture.findIndex(
                (stored) => stored.alert_id === alertId,
              );
              if (stateIndex >= 0) {
                fleetAlertStatesFixture.splice(stateIndex, 1, next);
              } else {
                fleetAlertStatesFixture.push(next);
              }
              for (const alert of [
                ...fleetAlertsFixture,
                ...fleetAlertEventsFixture,
              ]) {
                if (alert.id === alertId) {
                  alert.operator_state = state;
                  alert.muted_until_unix = mutedUntilUnix;
                  alert.escalation_level = escalationLevel;
                  alert.state_actor_id = next.actor_id;
                  alert.state_reason = next.reason;
                  alert.state_revision = revision;
                  alert.state_updated_at = next.updated_at;
                }
              }
              return next;
            })
            .sort((left, right) => left.alert_id.localeCompare(right.alert_id));
          return jsonResponse({
            batch_id: "abababab-1111-4111-8111-abababababab",
            states,
          });
        }
        if (pathname === "/api/v1/fleet-alert-states" && method === "POST") {
          const body = await readJsonBody(input, init);
          requests.fleetAlertStates.push(body);
          if (fleetAlertStateFailureFixture) {
            return jsonResponse(
              {
                error: "fleet_alert_state_update_failed",
                message: "Simulated fleet alert triage failure.",
              },
              500,
            );
          }
          const request = body as {
            action?: string;
            alert_id?: string;
            muted_for_secs?: number | null;
            reason?: string | null;
          };
          const alertId = request.alert_id ?? fleetAlertsFixture[0].id;
          const currentAlert = [
            ...fleetAlertsFixture,
            ...fleetAlertEventsFixture,
          ].find((alert) => alert.id === alertId);
          const state =
            request.action === "clear"
              ? "open"
              : request.action === "mute"
                ? "muted"
                : request.action === "escalate"
                  ? "escalated"
                  : "acknowledged";
          const mutedUntilUnix = state === "muted" ? 1_900_000_000 : null;
          const escalationLevel =
            state === "escalated"
              ? (currentAlert?.escalation_level ?? 0) + 1
              : state === "open"
                ? 0
                : (currentAlert?.escalation_level ?? 0);
          for (const alert of [
            ...fleetAlertsFixture,
            ...fleetAlertEventsFixture,
          ]) {
            if (alert.id === alertId) {
              alert.operator_state = state;
              alert.muted_until_unix = mutedUntilUnix;
              alert.escalation_level = escalationLevel;
              alert.state_actor_id = "99999999-aaaa-4bbb-8ccc-000000000001";
              alert.state_reason = request.reason ?? null;
              alert.state_revision = (alert.state_revision ?? 0) + 1;
              alert.state_updated_at = "2026-06-02T10:02:00Z";
            }
          }
          return jsonResponse({
            actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
            alert_id: alertId,
            created_at: "2026-06-02T10:02:00Z",
            escalation_level: escalationLevel,
            muted_until_unix: mutedUntilUnix,
            reason: request.reason ?? null,
            revision: currentAlert?.state_revision ?? 1,
            state,
            updated_at: "2026-06-02T10:02:00Z",
          });
        }
        const effectiveVpsRulesMatch = pathname.match(
          /^\/api\/v1\/vps-rules\/effective\/([^/]+)$/,
        );
        if (effectiveVpsRulesMatch && method === "GET") {
          const clientId = decodeURIComponent(effectiveVpsRulesMatch[1]);
          await vpsRulesEffectiveGates.get(clientId);
          const delayMs =
            vpsRulesEffectiveDelayMsByClientFixture[clientId] ?? 0;
          if (delayMs > 0) {
            await new Promise((resolve) => window.setTimeout(resolve, delayMs));
          }
          if (vpsRulesEffectiveFailureClientIdsFixture.includes(clientId)) {
            return jsonResponse(
              {
                error: "vps_rules_unavailable",
                message: "Fixture could not load the selected VPS rules.",
              },
              500,
            );
          }
          return jsonResponse(
            vpsRuleValuesFixture.filter((row) => row.client_id === clientId),
          );
        }
        if (pathname === "/api/v1/vps-rules" && method === "GET") {
          const params = new URL(url, window.location.href).searchParams;
          if (
            params.get("key") === "network.port_speed" &&
            portSpeedRulesDelayMsFixture > 0
          ) {
            await new Promise((resolve) =>
              window.setTimeout(resolve, portSpeedRulesDelayMsFixture),
            );
          }
          return jsonResponse(vpsRuleValuesFixture);
        }
        if (pathname === "/api/v1/vps-rules/dry-run" && method === "POST") {
          const body = (await readJsonBody(input, init)) as Record<
            string,
            unknown
          >;
          requests.vpsRules.push({ body, pathname });
          return jsonResponse(await reviewVpsRules(body));
        }
        if (
          (pathname === "/api/v1/vps-rules/bulk-upsert" ||
            pathname === "/api/v1/vps-rules/bulk-unset") &&
          method === "POST"
        ) {
          const body = await readJsonBody(input, init);
          requests.vpsRules.push({ body, pathname });
          if (vpsRulesApplyDelayMsFixture > 0) {
            await new Promise((resolve) =>
              window.setTimeout(resolve, vpsRulesApplyDelayMsFixture),
            );
          }
          const operation = pathname.endsWith("/bulk-unset")
            ? "unset"
            : "upsert";
          const request = {
            ...(body as Record<string, unknown>),
            operation,
          };
          const response = await reviewVpsRules(request);
          const refusal =
            body.confirmed !== true
              ? "vps_rules_confirmation_required"
              : body.preview_hash !== response.preview_hash
                ? "vps_rules_preview_hash_mismatch"
                : response.invalid_row_count > 0
                  ? "vps_rules_preview_contains_invalid_rows"
                  : null;
          if (refusal) return jsonResponse({ error: refusal }, 409);
          if (body.confirmed === true && operation === "upsert") {
            for (const change of response.changes) {
              if (change.action !== "set" || change.after === null) {
                continue;
              }
              const existing = vpsRuleValuesFixture.find(
                (row) =>
                  row.client_id === change.client_id && row.key === change.key,
              );
              if (existing) {
                existing.parsed_display = change.after;
                existing.updated_at = "2026-06-02T10:02:00Z";
                existing.updated_by = "fixture-admin";
                existing.value_json = change.after;
                existing.value_raw = change.after;
              } else {
                vpsRuleValuesFixture.push({
                  client_id: change.client_id,
                  key: change.key,
                  parsed_display: change.after,
                  source_id: null,
                  source_kind: "operator",
                  state: "ok",
                  updated_at: "2026-06-02T10:02:00Z",
                  updated_by: "fixture-admin",
                  validation_errors: [],
                  value_json: change.after,
                  value_raw: change.after,
                });
              }
            }
          }
          if (body.confirmed === true && operation === "unset") {
            for (const change of response.changes) {
              for (
                let index = vpsRuleValuesFixture.length - 1;
                index >= 0;
                index -= 1
              ) {
                const row = vpsRuleValuesFixture[index];
                if (
                  row.client_id === change.client_id &&
                  row.key === change.key
                ) {
                  vpsRuleValuesFixture.splice(index, 1);
                }
              }
            }
          }
          if (body.confirmed === true) {
            if (
              trafficAfterRuleChange &&
              response.changes.some(
                (change) =>
                  change.client_id === trafficAccountingFixture[0]?.client_id &&
                  change.key.startsWith("traffic.") &&
                  change.action !== "unchanged",
              )
            ) {
              Object.assign(
                trafficAccountingFixture[0],
                trafficAfterRuleChange,
              );
            }
            response.committed_records = response.changes
              .flatMap((change) => {
                const record = vpsRuleValuesFixture.find(
                  (row) =>
                    row.client_id === change.client_id &&
                    row.key === change.key,
                );
                return record ? [{ ...record }] : [];
              })
              .sort(
                (left, right) =>
                  left.client_id.localeCompare(right.client_id) ||
                  left.key.localeCompare(right.key),
              );
          }
          return jsonResponse(response);
        }
        if (pathname === "/api/v1/traffic-accounting" && method === "GET") {
          return jsonResponse(trafficAccountingFixture);
        }
        if (pathname === "/api/v1/monitoring/cards" && method === "GET") {
          if (monitoringCardsDelayMsFixture > 0) {
            await new Promise((resolve) =>
              window.setTimeout(resolve, monitoringCardsDelayMsFixture),
            );
          }
          const params = new URL(url, window.location.href).searchParams;
          const offset = Math.max(0, Number(params.get("offset") ?? "0"));
          const limit = Math.max(1, Number(params.get("limit") ?? "1000"));
          const fixedClientId = params
            .get("selector_expression")
            ?.match(/^id:([^\s]+)$/)?.[1];
          const items = monitoringCardItemsPayload(fixedClientId ?? null);
          const page = items.slice(offset, offset + limit);
          const nextOffset = offset + page.length;
          return jsonResponse({
            items: page,
            limit,
            next_offset: nextOffset < items.length ? nextOffset : null,
            offset,
            total: items.length,
          });
        }
        const clientMonitoringMatch = pathname.match(
          /^\/api\/v1\/clients\/([^/]+)\/monitoring$/,
        );
        if (clientMonitoringMatch && method === "GET") {
          const detail = monitoringDetailFixture(
            decodeURIComponent(clientMonitoringMatch[1]),
          );
          const projection = new URL(
            url,
            window.location.href,
          ).searchParams.get("projection");
          if (projection === "resources") {
            return jsonResponse({
              ...detail,
              ping: [],
              ping_targets: [],
              primary_ping: null,
              product_name: null,
              system_information: null,
            });
          }
          if (projection === "ping") {
            return jsonResponse({
              ...detail,
              resources: [],
              network: [],
              network_current_detail: [],
              tunnel_current_detail: [],
              traffic: null,
              traffic_history: [],
              product_name: null,
              system_information: null,
            });
          }
          return jsonResponse(detail);
        }
        const trafficAccountingMatch = pathname.match(
          /^\/api\/v1\/traffic-accounting\/([^/]+)$/,
        );
        if (trafficAccountingMatch && method === "GET") {
          const clientId = decodeURIComponent(trafficAccountingMatch[1]);
          return jsonResponse(
            trafficAccountingFixture.find(
              (row) => row.client_id === clientId,
            ) ?? null,
          );
        }
        if (pathname === "/api/v1/policy-alerts" && method === "GET") {
          return jsonResponse(policyAlertsFixture);
        }
        if (pathname === "/api/v1/fleet-alert-policies" && method === "GET") {
          return jsonResponse(fleetAlertPoliciesFixture);
        }
        if (
          pathname === "/api/v1/fleet-alert-policies/dry-run" &&
          method === "POST"
        ) {
          const request = (await readJsonBody(input, init)) as {
            rules: Array<Record<string, unknown>>;
          };
          const [current] = policyDryRunFixture.rule_previews;
          return jsonResponse({
            ...policyDryRunFixture,
            // One line for each check that was sent; the first one is true now.
            rule_previews: request.rules.map((rule, index) => ({
              ...current,
              category: rule.category,
              preview_mode:
                rule.rule_kind === "occurrence" ? "prospective" : "current",
              resolve_condition_expression: rule.resolve_condition_expression,
              resolve_meta_condition: rule.resolve_meta_condition,
              rule_name: rule.name,
              severity: rule.severity,
              trigger_condition_expression: rule.trigger_condition_expression,
              trigger_meta_condition: rule.trigger_meta_condition,
              true_count:
                index === 0 && rule.rule_kind !== "occurrence" ? 1 : 0,
            })),
          });
        }
        if (
          pathname === "/api/v1/fleet-alert-policies/bulk-mutate" &&
          method === "POST"
        ) {
          const body = await readJsonBody(input, init);
          requests.fleetAlertPolicies.push(body);
          const result = mutateAlertConfigurationFixture(
            fleetAlertPoliciesFixture as Array<Record<string, unknown>>,
            body,
          );
          return jsonResponse(result.body, result.status);
        }
        if (pathname === "/api/v1/fleet-alert-policies" && method === "POST") {
          const body = await readJsonBody(input, init);
          requests.fleetAlertPolicies.push(body);
          const request = body as {
            enabled?: boolean;
            id?: string;
            name?: string;
            notes?: string | null;
            rules?: Array<Record<string, unknown>>;
            selector_expression?: string;
          };
          const savedAt = "2026-06-02T10:02:00Z";
          const id = request.id ?? "eeeeeeee-1111-4111-8111-111111111111";
          const rules = request.rules ?? [];
          const saved = {
            active_critical_count: 0,
            active_info_count: 0,
            active_warning_count: 0,
            created_at: savedAt,
            created_by: "99999999-aaaa-4bbb-8ccc-000000000001",
            enabled: request.enabled ?? true,
            enabled_rule_count: rules.filter((rule) => rule.enabled).length,
            id,
            incomplete_vps_count: 0,
            last_evaluated_at: savedAt,
            matched_vps_count: 1,
            name: request.name ?? "saved-policy",
            notes: request.notes ?? null,
            rule_count: rules.length,
            // What the control plane adds to each check when it stores it.
            rules: rules.map((rule, index) => ({
              ...rule,
              armed_after_evidence_seq: 43,
              armed_at: savedAt,
              created_at: savedAt,
              group_id: id,
              id: rule.id ?? `eeeeeeee-2222-4111-8111-${String(index).padStart(12, "0")}`,
              rule_version: 1,
              sort_order: index,
              system_seed_key: null,
              updated_at: savedAt,
            })),
            selector_expression: request.selector_expression ?? "tag:edge",
            updated_at: savedAt,
            updated_by: "99999999-aaaa-4bbb-8ccc-000000000001",
          };
          const policies = fleetAlertPoliciesFixture as unknown as Array<
            Record<string, unknown>
          >;
          const stored = policies.findIndex((policy) => policy.id === id);
          if (stored >= 0) policies.splice(stored, 1, saved);
          else policies.push(saved);
          return jsonResponse(saved);
        }
        if (
          pathname === "/api/v1/fleet-alert-notification-channels" &&
          method === "GET"
        ) {
          return jsonResponse(fleetAlertNotificationChannelsFixture);
        }
        if (
          pathname === "/api/v1/fleet-alert-notification-channels" &&
          method === "POST"
        ) {
          const body = await readJsonBody(input, init);
          requests.fleetAlertNotificationChannels.push(body);
          return jsonResponse({
            ...(body as Record<string, unknown>),
            actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
            configuration_error: null,
            created_at: "2026-06-02T10:02:00Z",
            id: "efefefef-1111-4111-8111-111111111111",
            updated_at: "2026-06-02T10:02:00Z",
          });
        }
        if (
          pathname ===
            "/api/v1/fleet-alert-notification-channels/bulk-mutate" &&
          method === "POST"
        ) {
          const body = await readJsonBody(input, init);
          requests.fleetAlertNotificationChannels.push(body);
          const result = mutateAlertConfigurationFixture(
            fleetAlertNotificationChannelsFixture as Array<
              Record<string, unknown>
            >,
            body,
          );
          return jsonResponse(result.body, result.status);
        }
        const notificationChannelMatch = pathname.match(
          /^\/api\/v1\/fleet-alert-notification-channels\/([^/]+)$/,
        );
        if (notificationChannelMatch && method === "DELETE") {
          const channelId = decodeURIComponent(notificationChannelMatch[1]);
          const channelIndex = (
            fleetAlertNotificationChannelsFixture as Array<
              Record<string, unknown>
            >
          ).findIndex((channel) => channel.id === channelId);
          if (channelIndex >= 0) {
            fleetAlertNotificationChannelsFixture.splice(channelIndex, 1);
          }
          for (const delivery of fleetAlertNotificationsFixture as Array<
            Record<string, unknown>
          >) {
            if (
              delivery.channel_id === channelId &&
              ["queued", "failed", "in_progress"].includes(
                String(delivery.status),
              )
            ) {
              delivery.status = "canceled_disabled";
              delivery.error = "fleet alert notification channel deleted";
              delivery.next_attempt_at = null;
              delivery.delivered_at = null;
            }
          }
          requests.fleetAlertNotificationChannels.push({ delete: channelId });
          return jsonResponse({ deleted: true, id: channelId });
        }
        const deliveryHistory=(list:Record<string,unknown>[])=>{
          const params=new URL(url,window.location.href).searchParams;
          const rows=list.filter(item=>{
            for(const column of ["rule_id","channel_id","status","delivery_id","alert_id"]){
              const value=params.get(column);
              if(value===null)continue;
              const observed=column==="alert_id"&&item.rule_id?(item.payload as {alert?:{id?:string}})?.alert?.id:item[column==="delivery_id"?"id":column];
              if(observed!==value)return false;
            }
            return true;
          });
          const start=Number(params.get("offset")??0);
          return rows.slice(start,start+Number(params.get("limit")??100));
        };
        const singleAlert=pathname.match(/^\/api\/v1\/fleet-alerts\/([^/]+)$/);
        if(singleAlert&&method==="GET"&&singleAlert[1]!=="export"){
          const record=[...fleetAlertsFixture,...fleetAlertHistoryFixture].find(alert=>alert.id===decodeURIComponent(singleAlert[1]));
          return record?jsonResponse(record):jsonResponse({error:"fleet_alert_not_found"},404);
        }
        if (
          pathname === "/api/v1/fleet-alert-notifications" &&
          method === "GET"
        ) {
          return jsonResponse(deliveryHistory(fleetAlertNotificationsFixture));
        }
        if (
          pathname === "/api/v1/fleet-alert-notifications/dispatch" &&
          method === "POST"
        ) {
          const body = await readJsonBody(input, init);
          requests.fleetAlertNotificationDispatches.push(body);
          return jsonResponse(
            fleetAlertNotificationsFixture.map(
              (delivery: Record<string, unknown>) => ({
                ...delivery,
                review_preview_hash: (body as { dry_run?: boolean } | null)
                  ?.dry_run
                  ? "1111111111111111111111111111111111111111111111111111111111111111"
                  : delivery.review_preview_hash,
              }),
            ),
          );
        }
        if (
          pathname === "/api/v1/fleet-alert-notifications/process" &&
          method === "POST"
        ) {
          const body = (await readJsonBody(input, init)) as {
            dry_run?: boolean;
            delivery_ids?:string[];
            status?: string | null;
          } | null;
          requests.fleetAlertNotificationProcesses.push(body);
          return jsonResponse(
            (fleetAlertNotificationsFixture as Array<Record<string, unknown>>)
              .filter(
                (delivery) => delivery.status === (body?.status ?? "queued") && (!body?.delivery_ids||body.delivery_ids.includes(String(delivery.id))),
              )
              .map((delivery) => ({
                ...delivery,
                review_preview_hash: body?.dry_run ? "2".repeat(64) : null,
                status: body?.dry_run ? "delivery_dry_run" : "delivered",
              })),
          );
        }
        if (pathname === "/api/v1/webhook-rules" && method === "GET") {
          return jsonResponse(webhookRulesFixture);
        }
        if (pathname === "/api/v1/webhook-rules" && method === "POST") {
          const body = (await readJsonBody(input, init)) as Record<
            string,
            unknown
          >;
          requests.webhookRules.push(body);
          const existingRule = webhookRulesFixture.find(
            (rule: Record<string, unknown>) => rule.id === body.id,
          );
          const nextSecret = body.signing_secret;
          const signingSecretSet = body.clear_signing_secret
            ? false
            : typeof nextSecret === "string" && nextSecret.trim()
              ? true
              : Boolean(existingRule?.signing_secret_set);
          const {
            signing_secret: _secret,
            clear_signing_secret: _clear,
            ...redactedBody
          } = body;
          const storedRule = {
            ...redactedBody,
            actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
            created_at: "2026-06-02T10:04:00Z",
            id:
              typeof body.id === "string"
                ? body.id
                : "adadadad-1111-4111-8111-111111111111",
            signing_secret_set: signingSecretSet,
            updated_at: "2026-06-02T10:04:00Z",
          };
          const storedIndex = webhookRulesFixture.findIndex(
            (rule: Record<string, unknown>) => rule.id === storedRule.id,
          );
          if (storedIndex >= 0) {
            webhookRulesFixture.splice(storedIndex, 1, storedRule);
          } else {
            webhookRulesFixture.push(storedRule);
          }
          return jsonResponse(storedRule);
        }
        if (
          pathname === "/api/v1/webhook-rules/bulk-mutate" &&
          method === "POST"
        ) {
          const body = await readJsonBody(input, init);
          requests.webhookRules.push(body);
          const result = mutateAlertConfigurationFixture(
            webhookRulesFixture as Array<Record<string, unknown>>,
            body,
          );
          // Later the worker cancels what a webhook that is off still had to send.
          const on = new Set(
            (webhookRulesFixture as Array<Record<string, unknown>>)
              .filter((rule) => rule.enabled)
              .map((rule) => rule.id),
          );
          for (const { id } of (body as { items: Array<{ id: string }> })
            .items) {
            for (const delivery of webhookDeliveriesFixture as Array<
              Record<string, unknown>
            >) {
              if (
                delivery.rule_id === id &&
                !on.has(id) &&
                ["queued", "failed", "in_progress"].includes(
                  String(delivery.status),
                )
              ) {
                delivery.status = "canceled_disabled";
                delivery.error = "webhook rule disabled";
                delivery.next_attempt_at = null;
              }
            }
          }
          return jsonResponse(result.body, result.status);
        }
        if (pathname === "/api/v1/webhook-rules/dry-run" && method === "POST") {
          const body = (await readJsonBody(input, init)) as Record<
            string,
            unknown
          >;
          requests.webhookRuleDryRuns.push(body);
          const delivery = buildWebhookDelivery(body, "matched_dry_run");
          return jsonResponse({
            delivery,
            matched_vps: delivery.matched_vps,
            payload_context: delivery.payload,
            rendered_message: delivery.message,
            validation_errors: [],
          });
        }
        if (
          pathname === "/api/v1/webhook-rules/dispatch" &&
          method === "POST"
        ) {
          const body = (await readJsonBody(input, init)) as Record<
            string,
            unknown
          >;
          requests.webhookRuleDispatches.push(body);
          const matchingRules = webhookRulesFixture.filter(
            (rule: Record<string, unknown>) =>
              !body.rule_id || rule.id === body.rule_id,
          );
          return jsonResponse(
            matchingRules.map((rule: Record<string, unknown>) =>
              withReviewPreviewHash(
                buildWebhookDelivery(
                  {
                    ...rule,
                    event_id: body.event_id,
                    event_kind: body.event_kind,
                  },
                  body.dry_run ? "matched_dry_run" : "queued",
                ),
                body.dry_run
                  ? "3333333333333333333333333333333333333333333333333333333333333333"
                  : null,
              ),
            ),
          );
        }
        const webhookRuleMatch = pathname.match(
          /^\/api\/v1\/webhook-rules\/([^/]+)$/,
        );
        if (webhookRuleMatch && method === "DELETE") {
          const ruleId = decodeURIComponent(webhookRuleMatch[1]);
          const ruleIndex = (
            webhookRulesFixture as Array<Record<string, unknown>>
          ).findIndex((rule) => rule.id === ruleId);
          if (ruleIndex >= 0) {
            webhookRulesFixture.splice(ruleIndex, 1);
          }
          for (const delivery of webhookDeliveriesFixture as Array<
            Record<string, unknown>
          >) {
            if (
              delivery.rule_id === ruleId &&
              ["queued", "failed", "in_progress"].includes(
                String(delivery.status),
              )
            ) {
              delivery.status = "canceled_disabled";
              delivery.error = "webhook rule deleted";
              delivery.next_attempt_at = null;
              delivery.delivered_at = null;
            }
          }
          requests.webhookRules.push({ delete: ruleId });
          return jsonResponse({ deleted: true, id: ruleId });
        }
        if (pathname === "/api/v1/webhook-deliveries" && method === "GET") {
          return jsonResponse(deliveryHistory(webhookDeliveriesFixture));
        }
        if (
          pathname === "/api/v1/webhook-deliveries/process" &&
          method === "POST"
        ) {
          const body = (await readJsonBody(input, init)) as {
            dry_run?: boolean;
            delivery_ids?:string[];
            status?: string | null;
          } | null;
          requests.webhookRuleProcesses.push(body);
          return jsonResponse(
            (webhookDeliveriesFixture as Array<Record<string, unknown>>)
              .filter(
                (delivery) => delivery.status === (body?.status ?? "queued") && (!body?.delivery_ids||body.delivery_ids.includes(String(delivery.id))),
              )
              .map((delivery) => ({
                ...delivery,
                review_preview_hash: body?.dry_run ? "4".repeat(64) : null,
                status: body?.dry_run ? "delivery_dry_run" : "delivered",
              })),
          );
        }
        if (
          pathname === "/api/v1/webhook-deliveries/rotate" &&
          method === "POST"
        ) {
          const body = (await readJsonBody(input, init)) as {
            confirmed?: boolean;
            older_than?: string | null;
            rule_id?: string | null;
            status?: string | null;
            preview_hash?: string | null;
          } | null;
          requests.webhookDeliveryRotations.push(body);
          const matchedCount = webhookDeliveriesFixture.filter(
            (delivery: Record<string, unknown>) =>
              (!body?.rule_id || delivery.rule_id === body.rule_id) &&
              (!body?.status || delivery.status === body.status),
          ).length;
          return jsonResponse({
            confirmation_required: !body?.confirmed,
            deleted_count: body?.confirmed ? matchedCount : 0,
            matched_count: matchedCount,
            older_than: body?.older_than ?? "2025-12-31T00:00:00.000Z",
            preview_hash: body?.preview_hash ?? "9".repeat(64),
            rule_id: body?.rule_id ?? null,
            status: body?.status ?? null,
          });
        }
        if (pathname === "/api/v1/agents/suspensions" && method === "POST") {
          const body = (await readJsonBody(input, init)) as {
            action: "suspend" | "unsuspend";
            client_ids: string[];
            confirmed: boolean;
            reason?: string | null;
          };
          requests.agentSuspensions.push({ bulk: true, ...body });
          const outcomes = body.client_ids.map((clientId) => {
            const result = applySuspensionFixture(
              clientId,
              body.action,
              body.reason,
            );
            return result
              ? {
                  client_id: clientId,
                  result,
                  status: "succeeded",
                }
              : {
                  client_id: clientId,
                  error_code: "agent_not_found",
                  error_message:
                    "The VPS does not exist or is no longer visible.",
                  status: "rejected",
                };
          });
          publishFleetStateInvalidationFixture(
            outcomes.filter((outcome) => outcome.status === "succeeded").length,
          );
          return jsonResponse({ outcomes });
        }
        const deleteAgentMatch = pathname.match(
          /^\/api\/v1\/agents\/([^/]+)\/delete$/,
        );
        const suspensionMatch = pathname.match(
          /^\/api\/v1\/agents\/([^/]+)\/(suspend|unsuspend)$/,
        );
        if (suspensionMatch && method === "POST") {
          const clientId = decodeURIComponent(suspensionMatch[1]);
          const action = suspensionMatch[2] as "suspend" | "unsuspend";
          const body = (await readJsonBody(input, init)) as Record<
            string,
            unknown
          > | null;
          requests.agentSuspensions.push({
            action,
            bulk: false,
            client_id: clientId,
            ...(body ?? {}),
          });
          const result = applySuspensionFixture(clientId, action, body?.reason);
          if (!result) {
            return jsonResponse({ error: "agent_not_found" }, 404);
          }
          return jsonResponse(result);
        }
        if (pathname === "/api/v1/agents/deletions" && method === "POST") {
          if (agentDeleteDelayMsFixture > 0) {
            await new Promise((resolve) =>
              window.setTimeout(resolve, agentDeleteDelayMsFixture),
            );
          }
          const body = (await readJsonBody(input, init)) as {
            confirmed: boolean;
            items: Array<{
              client_id: string;
              privilege_assertion?: unknown;
            }>;
            reason?: string | null;
          };
          requests.agentDeletes.push({ bulk: true, ...body });
          if (agentDeleteRequestFailureFixture) {
            return jsonResponse(
              {
                error: "fixture_delete_refused",
                message:
                  "Fixture refused the VPS deletion before changing inventory.",
              },
              503,
            );
          }
          const outcomes = body.items.map((item) =>
            agentDeleteRequestFailureClientIdsFixture.includes(item.client_id)
              ? {
                  client_id: item.client_id,
                  error_code: "fixture_delete_refused",
                  error_message:
                    "Fixture refused the VPS deletion before changing inventory.",
                  status: "rejected",
                }
              : {
                  client_id: item.client_id,
                  result: successfulDeleteFixture(item.client_id),
                  status: "succeeded",
                },
          );
          publishFleetStateInvalidationFixture(
            outcomes.filter((outcome) => outcome.status === "succeeded").length,
          );
          return jsonResponse({ outcomes });
        }
        if (deleteAgentMatch && method === "POST") {
          if (agentDeleteDelayMsFixture > 0) {
            await new Promise((resolve) =>
              window.setTimeout(resolve, agentDeleteDelayMsFixture),
            );
          }
          const clientId = decodeURIComponent(deleteAgentMatch[1]);
          const body = (await readJsonBody(input, init)) as Record<
            string,
            unknown
          > | null;
          requests.agentDeletes.push({
            bulk: false,
            client_id: clientId,
            ...(body ?? {}),
          });
          if (
            agentDeleteRequestFailureFixture ||
            agentDeleteRequestFailureClientIdsFixture.includes(clientId)
          ) {
            return jsonResponse(
              {
                error: "fixture_delete_refused",
                message:
                  "Fixture refused the VPS deletion before changing inventory.",
              },
              503,
            );
          }
          return jsonResponse(successfulDeleteFixture(clientId));
        }
        if (pathname === "/api/v1/agents") {
          return jsonResponse(dashboardAgents());
        }
        if (pathname === "/api/v1/gateway-sessions" && method === "GET") {
          const active =
            new URL(url, window.location.href).searchParams.get("active_only") ===
            "true";
          return jsonResponse(
            definitionPage(
              gatewaySessionsFixture.filter(
                (row) => !active || row.status === "active",
              ),
              (row) => row.id,
            ),
          );
        }
        if (
          method === "POST" &&
          (pathname === "/api/v1/gateway-sessions/search" ||
            pathname === "/api/v1/operator-sessions/search")
        ) {
          const {
            q = "",
            limit = 50,
            offset = 0,
            client_ids,
          } = (await readJsonBody(input, init)) as {
            q?: string;
            limit?: number;
            offset?: number;
            client_ids?: string[];
          };
          const owner = q.match(/operator = "([^"]+)"/)?.[1];
          const text = q
            .replace(/operator = "[^"]+"/, "")
            .replace(/[()]/g, "")
            .replace("&&", "")
            .trim()
            .toLowerCase();
          const source = pathname.includes("gateway-sessions")
            ? gatewaySessionsFixture.filter(
                (row) => !client_ids || client_ids.includes(row.client_id),
              )
            : operatorSessions.filter((row) => !owner || row.operator_id === owner);
          const matches = source.filter(
            (row) => !text || Object.values(row).join(" ").toLowerCase().includes(text),
          );
          return jsonResponse({
            fields: [],
            total: matches.length,
            rows: matches.slice(offset, offset + limit),
          });
        }
        if (pathname === "/api/v1/auth/bootstrap-status" && method === "GET") {
          return jsonResponse({
            bootstrap_required: false,
          });
        }
        if (
          (pathname === "/api/v1/auth/login" ||
            pathname === "/api/v1/auth/bootstrap") &&
          method === "POST"
        ) {
          return jsonResponse({
            access_token:
              "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            expires_in_secs: 900,
            operator: operatorView(currentOperatorRecord),
            refresh_expires_in_secs: 1_209_600,
            refresh_token:
              "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            token_type: "Bearer",
          });
        }
        if (pathname === "/api/v1/auth/me" && method === "GET")
          return jsonResponse(operatorView(currentOperatorRecord));
        if (pathname === "/api/v1/auth/privilege/verify" && method === "POST") {
          const body = await readJsonBody(input, init);
          requests.privilegeVerifications.push(body);
          if (privilegeVerificationDelayMsFixture > 0) {
            await new Promise((resolve) =>
              window.setTimeout(resolve, privilegeVerificationDelayMsFixture),
            );
          }
          if (privilegeVerificationFailureFixture === "denied") {
            return jsonResponse(
              {
                error: "privilege_verification_failed",
                message: "The privilege assertion was rejected.",
              },
              403,
            );
          }
          if (privilegeVerificationFailureFixture === "unavailable") {
            return jsonResponse(
              {
                error: "privilege_verification_unavailable",
                message: "The gateway could not verify privilege material.",
              },
              503,
            );
          }
          return jsonResponse({ verified: true });
        }
        if (pathname === "/api/v1/auth/preferences" && method === "PUT") {
          const body = await readJsonBody(input, init);
          requests.operatorPreferences.push(body);
          Object.assign(currentOperatorPreferences, body);
          return jsonResponse(operatorView(currentOperatorRecord));
        }
        if (pathname === "/api/v1/auth/totp/setup" && method === "POST") {
          const body = asFixtureRecord(await readJsonBody(input, init)) ?? {};
          requests.totpSetups.push(body);
          const password = String(body.password ?? "");
          if (password.length < 12) {
            return jsonResponse({ error: "password_too_short" }, 400);
          }
          if (password !== "valid-password-123") {
            return jsonResponse(
              {
                error: "invalid_totp_credentials",
                message: "The current password is incorrect.",
              },
              400,
            );
          }
          if (totpSetupSwitchSessionFixture && operatorSessions.length > 1) {
            operatorSessions.forEach((session, index) => {
              session.current = index === 1;
            });
          }
          if (totpSetupDelayMsFixture > 0) {
            await new Promise((resolve) =>
              window.setTimeout(resolve, totpSetupDelayMsFixture),
            );
          }
          return jsonResponse({
            algorithm: "SHA1",
            digits: 6,
            operator_id:
              totpSetupOperatorIdOverrideFixture ?? currentOperatorRecord.id,
            otpauth_uri: `otpauth://totp/vpsman:console-admin?secret=${fixtureTotpSecret}&issuer=vpsman`,
            period_secs: 30,
            secret_base32: fixtureTotpSecret,
          });
        }
        if (pathname === "/api/v1/auth/totp/confirm" && method === "POST") {
          const body = asFixtureRecord(await readJsonBody(input, init)) ?? {};
          if (
            String(body.password ?? "") !== "valid-password-123" ||
            String(body.code ?? "") !== (await fixtureTotpCode())
          ) {
            return jsonResponse(
              {
                error: "invalid_totp_credentials",
                message:
                  "The current password or authenticator code is incorrect.",
              },
              400,
            );
          }
          currentOperatorRecord.totp_enabled = true;
          return jsonResponse(operatorView(currentOperatorRecord));
        }
        if (pathname === "/api/v1/auth/totp/disable" && method === "POST") {
          const body = asFixtureRecord(await readJsonBody(input, init)) ?? {};
          if (
            String(body.password ?? "") !== "valid-password-123" ||
            String(body.code ?? "") !== (await fixtureTotpCode())
          ) {
            return jsonResponse(
              {
                error: "invalid_totp_credentials",
                message:
                  "The current password or authenticator code is incorrect.",
              },
              400,
            );
          }
          currentOperatorRecord.totp_enabled = false;
          return jsonResponse(operatorView(currentOperatorRecord));
        }
        if (pathname === "/api/v1/operators" && method === "POST") {
          const body = asFixtureRecord(await readJsonBody(input, init)) ?? {};
          requests.operatorActions.push({ action: "create", body });
          const record = {
            created_at: "2026-01-03T00:00:00Z",
            deleted_at: null as string | null,
            disabled_at: null as string | null,
            id: `99999999-aaaa-4bbb-8ccc-${String(operatorRecords.length + 1).padStart(12, "0")}`,
            role: String(body.role ?? "operator"),
            scopes: Array.isArray(body.scopes) ? body.scopes.map(String) : [],
            session_refresh_ttl_secs:
              typeof body.session_refresh_ttl_secs === "number"
                ? body.session_refresh_ttl_secs
                : 31_536_000,
            status: "active",
            totp_enabled: false,
            username: String(body.username ?? "new-operator"),
          };
          operatorRecords.push(record);
          return jsonResponse(operatorView(record));
        }
        if (pathname === "/api/v1/operators" && method === "GET") {
          return jsonResponse(operatorRecords.map(operatorView));
        }
        if (pathname === "/api/v1/operators/statuses" && method === "POST") {
          const body = asFixtureRecord(await readJsonBody(input, init)) ?? {};
          requests.operatorActions.push({ action: "status-bulk", body });
          const status = String(body.status ?? "");
          const items = Array.isArray(body.items)
            ? body.items
                .map(asFixtureRecord)
                .filter(
                  (item): item is Record<string, unknown> => item !== null,
                )
            : [];
          let activeAdminCount = operatorRecords.filter(
            (record) => record.status === "active" && record.role === "admin",
          ).length;
          const outcomes = items.map((item) => {
            const operatorId = String(item.operator_id ?? "");
            const record = operatorRecords.find(
              (operator) => operator.id === operatorId,
            );
            const rejected = (code: string, message: string) => ({
              error_code: code,
              error_message: message,
              operator_id: operatorId,
              status: "rejected",
            });
            if (
              !record ||
              record.status === "deleted" ||
              (status === "active" && record.status !== "disabled")
            ) {
              return rejected(
                "operator_not_found",
                "The operator account is unavailable for this action.",
              );
            }
            if (
              status !== "active" &&
              record.status === "active" &&
              record.role === "admin" &&
              activeAdminCount <= 1
            ) {
              return rejected(
                "last_active_admin_required",
                "At least one active administrator must remain.",
              );
            }
            if (
              status !== "active" &&
              record.status === "active" &&
              record.role === "admin"
            ) {
              activeAdminCount -= 1;
            }
            record.status = status;
            record.disabled_at =
              status === "disabled" ? "2026-01-03T00:10:00Z" : null;
            record.deleted_at =
              status === "deleted" ? "2026-01-03T00:10:00Z" : null;
            if (status !== "active") {
              operatorSessions
                .filter((session) => session.operator_id === operatorId)
                .forEach((session) => {
                  session.revoked = true;
                  session.revoked_at = "2026-01-03T00:15:00Z";
                });
            }
            return {
              operator_id: operatorId,
              result: operatorView(record),
              status: "succeeded",
            };
          });
          return jsonResponse({ outcomes });
        }
        if (pathname === "/api/v1/operators/totp-clears" && method === "POST") {
          const body = asFixtureRecord(await readJsonBody(input, init)) ?? {};
          requests.operatorActions.push({ action: "totp-clear-bulk", body });
          const items = Array.isArray(body.items)
            ? body.items
                .map(asFixtureRecord)
                .filter(
                  (item): item is Record<string, unknown> => item !== null,
                )
            : [];
          const outcomes = items.map((item) => {
            const operatorId = String(item.operator_id ?? "");
            const record = operatorRecords.find(
              (operator) => operator.id === operatorId,
            );
            if (!record || record.status === "deleted") {
              return {
                error_code: "operator_not_found",
                error_message:
                  "The operator account is unavailable for this action.",
                operator_id: operatorId,
                status: "rejected",
              };
            }
            record.totp_enabled = false;
            operatorSessions
              .filter((session) => session.operator_id === operatorId)
              .forEach((session) => {
                session.revoked = true;
                session.revoked_at = "2026-01-03T00:15:00Z";
              });
            return {
              operator_id: operatorId,
              result: operatorView(record),
              status: "succeeded",
            };
          });
          return jsonResponse({ outcomes });
        }
        const operatorMutationMatch = pathname.match(
          /^\/api\/v1\/operators\/([^/]+)(?:\/([^/]+))?$/,
        );
        if (operatorMutationMatch && (method === "PUT" || method === "POST")) {
          const operatorId = decodeURIComponent(operatorMutationMatch[1]);
          const action = operatorMutationMatch[2] ?? "update";
          const body = asFixtureRecord(await readJsonBody(input, init)) ?? {};
          requests.operatorActions.push({
            action,
            body,
            operator_id: operatorId,
          });
          const record = findOperator(operatorId);
          if (method === "PUT") {
            record.role = String(body.role ?? record.role);
            record.scopes = Array.isArray(body.scopes)
              ? body.scopes.map(String)
              : record.scopes;
            record.session_refresh_ttl_secs =
              typeof body.session_refresh_ttl_secs === "number"
                ? body.session_refresh_ttl_secs
                : record.session_refresh_ttl_secs;
          } else if (action === "enable") {
            record.status = "active";
            record.disabled_at = null;
          } else if (action === "disable") {
            record.status = "disabled";
            record.disabled_at = "2026-01-03T00:10:00Z";
          } else if (action === "delete") {
            record.status = "deleted";
            record.deleted_at = "2026-01-03T00:10:00Z";
          } else if (action === "totp-clear") {
            record.totp_enabled = false;
          }
          return jsonResponse(operatorView(record));
        }
        if (pathname === "/api/v1/operator-sessions" && method === "GET") {
          const active =
            new URL(url, window.location.href).searchParams.get("active_only") ===
            "true";
          return jsonResponse(
            definitionPage(
              operatorSessions.filter(
                (row) =>
                  !active ||
                  (!row.revoked && Date.parse(row.refresh_expires_at) > Date.now()),
              ),
              (row) => row.id,
            ),
          );
        }
        if (
          pathname === "/api/v1/operator-sessions/revocations" &&
          method === "POST"
        ) {
          const body = asFixtureRecord(await readJsonBody(input, init)) ?? {};
          requests.operatorActions.push({
            action: "session-revoke-bulk",
            body,
          });
          const items = Array.isArray(body.items)
            ? body.items
                .map(asFixtureRecord)
                .filter(
                  (item): item is Record<string, unknown> => item !== null,
                )
            : [];
          const outcomes = items.map((item) => {
            const sessionId = String(item.session_id ?? "");
            const session = operatorSessions.find(
              (record) => record.id === sessionId,
            );
            if (!session) {
              return {
                error_code: "operator_session_not_found",
                error_message: "The operator session was not found.",
                session_id: sessionId,
                status: "rejected",
              };
            }
            session.revoked = true;
            session.revoked_at = "2026-01-03T00:15:00Z";
            return {
              result: { ...session },
              session_id: sessionId,
              status: "succeeded",
            };
          });
          return jsonResponse({ outcomes });
        }
        const operatorSessionRevokeMatch = pathname.match(
          /^\/api\/v1\/operator-sessions\/([^/]+)\/revoke$/,
        );
        if (operatorSessionRevokeMatch && method === "POST") {
          const sessionId = decodeURIComponent(operatorSessionRevokeMatch[1]);
          const body = asFixtureRecord(await readJsonBody(input, init)) ?? {};
          requests.operatorActions.push({
            action: "session-revoke",
            body,
            session_id: sessionId,
          });
          const session = operatorSessions.find(
            (item) => item.id === sessionId,
          );
          if (!session)
            return jsonResponse({ error: "not found" }, { status: 404 });
          session.revoked = true;
          session.revoked_at = "2026-01-03T00:15:00Z";
          return jsonResponse(session);
        }
        if (pathname === "/api/v1/operator-auth-events" && method === "GET")
          return jsonResponse(
            operatorAuthEventsFixture ?? [
              {
                id: "77777777-aaaa-4bbb-8ccc-000000000001",
                operator_id: "99999999-aaaa-4bbb-8ccc-000000000001",
                username: "console-admin",
                result: "success",
                reason: null,
                remote_ip: "127.0.0.1",
                user_agent: "Playwright",
                session_id: "88888888-aaaa-4bbb-8ccc-000000000001",
                created_at: sessionTime(-2880),
              },
              {
                id: "77777777-aaaa-4bbb-8ccc-000000000002",
                operator_id: "99999999-aaaa-4bbb-8ccc-000000000001",
                username: "console-admin",
                result: "success",
                reason: null,
                remote_ip: "203.0.113.44",
                user_agent: "Mozilla/5.0 Chrome/124.0",
                session_id: "88888888-aaaa-4bbb-8ccc-000000000002",
                created_at: sessionTime(-2820),
              },
              {
                id: "77777777-aaaa-4bbb-8ccc-000000000003",
                operator_id: null,
                username: "unknown-user",
                result: "failure",
                reason: "invalid_credentials",
                remote_ip: "127.0.0.1",
                user_agent: "Playwright",
                session_id: null,
                created_at: sessionTime(-2879),
              },
              {
                id: "77777777-aaaa-4bbb-8ccc-000000000004",
                operator_id: null,
                username: "unknown-user",
                result: "failure",
                reason: "invalid_credentials",
                remote_ip: "127.0.0.1",
                user_agent: "Playwright",
                session_id: null,
                created_at: sessionTime(-2878),
              },
            ],
          );
        if (pathname === "/api/v1/client-key-revocations" && method === "GET")
          return jsonResponse(
            definitionPage(clientKeyRevocationsFixture, (row) => row.id),
          );
        if (pathname === "/api/v1/key-lifecycle/report" && method === "GET")
          return jsonResponse(keyLifecycleReportFixture);
        if (
          pathname.startsWith("/api/v1/clients/") &&
          pathname.endsWith("/key-revocations") &&
          method === "POST"
        ) {
          const body = await readJsonBody(input, init);
          requests.clientKeyRevocations.push(body);
          return jsonResponse({
            post_commit: [
              {
                error: null,
                operation: "gateway_session_disconnect",
                status: "completed",
              },
              {
                error: null,
                operation: "job_terminal_reconciliation",
                status: "completed",
              },
            ],
            revocation: {
              client_id: decodeURIComponent(pathname.split("/")[4] ?? ""),
              created_at: "2026-06-02T10:06:00Z",
              id: "edededed-1111-4111-8111-111111111111",
              public_key_sha256_hex: "d".repeat(64),
              reason: (body as { reason?: string | null }).reason ?? null,
              revoked_by: "99999999-aaaa-4bbb-8ccc-000000000001",
            },
          });
        }
        if (pathname === "/api/v1/agent-identities" && method === "POST") {
          const body = (await readJsonBody(input, init)) as {
            client_id?: string;
            client_public_key_hex?: string;
            display_name?: string | null;
            replace_existing_key?: boolean;
            tags?: string[];
          };
          requests.agentIdentities.push(body);
          return jsonResponse({
            identity: {
              client_id: body.client_id ?? "agent-new-direct-01",
              current_public_key_sha256_hex: "e".repeat(64),
              display_name:
                body.display_name || body.client_id || "agent-new-direct-01",
              status: "offline",
              tags: body.tags ?? [],
            },
            post_commit: [
              ...(body.replace_existing_key
                ? [
                    {
                      error: null,
                      operation: "gateway_session_disconnect",
                      status: "completed",
                    },
                  ]
                : []),
              {
                error: null,
                operation: "job_terminal_reconciliation",
                status: "completed",
              },
            ],
          });
        }
        if (
          pathname === "/api/v1/telemetry/rollups" &&
          method === "GET" &&
          telemetryFailurePathFixture === "rollups"
        ) {
          return jsonResponse({ error: "telemetry_rollups_unavailable" }, 503);
        }
        if (pathname === "/api/v1/telemetry/rollups" && method === "GET")
          return emptyArrayResponse();
        if (
          pathname === "/api/v1/telemetry/network-rates" &&
          method === "GET" &&
          telemetryFailurePathFixture === "network-rates"
        ) {
          return jsonResponse(
            { error: "telemetry_network_rates_unavailable" },
            503,
          );
        }
        if (
          pathname === "/api/v1/telemetry/network-rates" &&
          method === "GET"
        ) {
          return jsonResponse(telemetryNetworkRatesPayload());
        }
        if (
          pathname === "/api/v1/telemetry/tunnels" &&
          method === "GET" &&
          telemetryFailurePathFixture === "tunnels"
        ) {
          return jsonResponse({ error: "telemetry_tunnels_unavailable" }, 503);
        }
        if (pathname === "/api/v1/telemetry/tunnels" && method === "GET")
          return jsonResponse(telemetryTunnelsPayload());
        if (pathname === "/api/v1/configuration-presets" && method === "GET") {
          const behavior = new URL(url, window.location.href).searchParams.get(
            "behavior",
          );
          return jsonResponse(
            behavior
              ? mutableConfigurationPresets.filter(
                  (record) => record.behavior === behavior,
                )
              : mutableConfigurationPresets,
          );
        }
        if (pathname === "/api/v1/configuration-presets" && method === "POST") {
          const body = asFixtureRecord(await readJsonBody(input, init)) ?? {};
          const taken = mutableConfigurationPresets.some(
            (record) =>
              record.behavior === body.behavior && record.name === body.name,
          );
          if (taken) {
            return jsonResponse({ error: "configuration_preset_duplicate" }, 409);
          }
          requests.configurationPresetMutations.push({
            action: "create",
            body,
          });
          const created: ConfigurationPresetRecord = {
            behavior: String(
              body.behavior ?? "host_metrics",
            ) as ConfigurationBehavior,
            created_at: "2026-06-02T10:08:00Z",
            definition: structuredClone(
              body.definition ?? {},
            ) as ConfigurationPresetRecord["definition"],
            description:
              typeof body.description === "string" ? body.description : null,
            effective_vps_count: 0,
            id: "34343434-3434-4434-8434-343434343434",
            is_default: false,
            kind: "custom",
            name: String(body.name ?? "Custom preset"),
            override_vps_count: 0,
            updated_at: "2026-06-02T10:08:00Z",
          };
          mutableConfigurationPresets.push(created);
          return jsonResponse(created);
        }
        const configurationPresetCloneMatch = pathname.match(
          /^\/api\/v1\/configuration-presets\/([^/]+)\/clone$/,
        );
        if (configurationPresetCloneMatch && method === "POST") {
          const presetId = decodeURIComponent(configurationPresetCloneMatch[1]);
          const source = mutableConfigurationPresets.find(
            (record) => record.id === presetId,
          );
          if (!source) {
            return jsonResponse(
              { error: "configuration_preset_not_found" },
              404,
            );
          }
          const body = asFixtureRecord(await readJsonBody(input, init)) ?? {};
          requests.configurationPresetMutations.push({
            action: "clone",
            body,
            preset_id: presetId,
          });
          const cloned: ConfigurationPresetRecord = {
            ...source,
            created_at: "2026-06-02T10:08:00Z",
            definition: structuredClone(source.definition),
            description:
              typeof body.description === "string" ? body.description : null,
            effective_vps_count: 0,
            id: "35353535-3535-4535-8535-353535353535",
            is_default: false,
            kind: "custom",
            name: String(body.name ?? `${source.name} copy`),
            override_vps_count: 0,
            updated_at: "2026-06-02T10:08:00Z",
          };
          mutableConfigurationPresets.push(cloned);
          return jsonResponse(cloned);
        }
        /** What a change of a preset does, by the rules of the control plane. */
        const configurationPresetPreview = async (
          preset: ConfigurationPresetRecord,
          body: Record<string, unknown>,
        ) => {
          const now = asFixtureRecord(preset.definition) ?? {};
          const next = asFixtureRecord(body.definition) ?? {};
          const description =
            typeof body.description === "string"
              ? body.description.trim() || null
              : null;
          const changedKeys = [
            ...new Set([...Object.keys(now), ...Object.keys(next)]),
          ].filter((key) => canonical(now[key]) !== canonical(next[key]));
          // Only a new definition reaches servers, and only by an own choice.
          const affectedClientIds =
            changedKeys.length === 0
              ? []
              : mutableConfigurationSources
                  .filter(
                    (source) =>
                      source.effective_preset_id === preset.id &&
                      source.selection_origin === "explicit_override",
                  )
                  .map((source) => source.client_id)
                  .sort();
          if (description !== preset.description) {
            changedKeys.push("description");
          }
          return {
            affected_client_count: affectedClientIds.length,
            affected_client_ids: affectedClientIds,
            behavior: preset.behavior,
            candidate_definition: next,
            candidate_description: description,
            changed_keys: changedKeys.sort(),
            current_definition: now,
            current_description: preset.description,
            name: preset.name,
            preset_id: preset.id,
            preview_hash: await sha256HexForText(
              canonical([preset, next, description, affectedClientIds]),
            ),
            sections: { fixture: true },
            toml: "[fixture]\npreview = true\n",
          };
        };
        const configurationPresetPreviewMatch = pathname.match(
          /^\/api\/v1\/configuration-presets\/([^/]+)\/preview$/,
        );
        if (configurationPresetPreviewMatch && method === "POST") {
          const preset = mutableConfigurationPresets.find(
            (record) =>
              record.id ===
              decodeURIComponent(configurationPresetPreviewMatch[1]),
          );
          if (!preset) {
            return jsonResponse(
              { error: "configuration_preset_not_found" },
              404,
            );
          }
          if (preset.kind !== "custom") {
            return jsonResponse(
              { error: "configuration_preset_system_immutable" },
              409,
            );
          }
          const body = asFixtureRecord(await readJsonBody(input, init)) ?? {};
          return jsonResponse(await configurationPresetPreview(preset, body));
        }
        const configurationPresetMatch = pathname.match(
          /^\/api\/v1\/configuration-presets\/([^/]+)$/,
        );
        if (configurationPresetMatch && method === "PUT") {
          const presetId = decodeURIComponent(configurationPresetMatch[1]);
          const preset = mutableConfigurationPresets.find(
            (record) => record.id === presetId,
          );
          if (!preset) {
            return jsonResponse(
              { error: "configuration_preset_not_found" },
              404,
            );
          }
          const body = asFixtureRecord(await readJsonBody(input, init)) ?? {};
          requests.configurationPresetMutations.push({
            action: "update",
            body,
            preset_id: presetId,
          });
          const preview = await configurationPresetPreview(preset, body);
          const refusal =
            preset.kind !== "custom"
              ? "configuration_preset_system_immutable"
              : preview.changed_keys.length === 0
                ? "configuration_preset_no_changes"
                : body.preview_hash !== preview.preview_hash
                  ? "configuration_preview_hash_mismatch"
                  : preview.affected_client_ids.length > 0 &&
                      !body.privilege_assertion
                    ? "privilege_assertion_required"
                    : null;
          if (refusal) return jsonResponse({ error: refusal }, 409);
          preset.definition = structuredClone(
            preview.candidate_definition,
          ) as ConfigurationPresetRecord["definition"];
          preset.description = preview.candidate_description;
          preset.updated_at = "2026-06-02T10:09:00Z";
          return jsonResponse({
            preset,
            preview,
            sync: queueRuntimeSync(
              preview.affected_client_ids,
              "configuration_preset_updated",
            ),
          });
        }
        if (configurationPresetMatch && method === "DELETE") {
          const presetId = decodeURIComponent(configurationPresetMatch[1]);
          const used = mutableConfigurationSources.some(
            (source) =>
              source.effective_preset_id === presetId &&
              source.selection_origin === "explicit_override",
          );
          if (used) {
            return jsonResponse({ error: "configuration_preset_in_use" }, 409);
          }
          requests.configurationPresetMutations.push({
            action: "delete",
            preset_id: presetId,
          });
          mutableConfigurationPresets = mutableConfigurationPresets.filter(
            (record) => record.id !== presetId,
          );
          return new Response(null, { status: 204 });
        }
        if (pathname === "/api/v1/configuration-sources" && method === "GET") {
          const search = new URL(url, window.location.href).searchParams;
          const clientId = search.get("client_id");
          const behavior = search.get("behavior");
          return jsonResponse(
            mutableConfigurationSources
              .filter(
                (record) =>
                  (!clientId || record.client_id === clientId) &&
                  (!behavior || record.behavior === behavior),
              )
              .map((record) => {
                const state = runtimeSentClientIds.has(record.client_id)
                  ? runtimeApplyStates.find(
                      (entry) => entry.client_id === record.client_id,
                    )
                  : undefined;
                return state
                  ? {
                      ...record,
                      runtime_sync:
                        state.pending_status === "failed"
                          ? { reason: state.pending_error, state:"failed" }
                          :state.pending_status === "queued"
                          ? { reason: state.pending_reason, state: "queued" }
                          : {
                              reason:
                                "The VPS acknowledged this effective configuration",
                              state: "applied",
                            },
                    }
                  : record;
              }),
          );
        }
        if (pathname === "/api/v1/runtime-config/retry" && method === "POST") {
          const body = asFixtureRecord(await readJsonBody(input, init)) ?? {};
          requests.runtimeConfigRetries.push(body);
          const targets =
            body.targets as import("../../src/types").RuntimeRetryTarget[];
          if (!body.confirmed || !body.privilege_assertion || !targets.length)
            return jsonResponse({ error: "privilege_assertion_required" }, 403);
          const exact = targets.every((target) =>
            runtimeApplyStates.some(
              (current) =>
                current.client_id === target.client_id &&
                current.source_revision === target.revision &&
                current.reconciled_revision === target.revision &&
                current.pending_status === "failed" &&
                current.pending_job_id === target.failed_job_id &&
                current.retry_scope === target.scope,
            ),
          );
          if (!exact)
            return jsonResponse({ error: "runtime_config_retry_stale" }, 409);
          return jsonResponse(
            queueRuntimeSync(
              targets.map((target) => target.client_id),
              "operator_runtime_config_retry",
            ),
          );
        }
        if (
          pathname === "/api/v1/runtime-config/apply-state" &&
          method === "GET"
        ) {
          if (runtimeConfigApplyFailureFixture) {
            return jsonResponse(
              { error: "runtime_config_apply_state_unavailable" },
              503,
            );
          }
          const answer = jsonResponse(runtimeApplyStates);
          confirmRuntimeSync();
          return answer;
        }
        if (
          pathname === "/api/v1/runtime-config/patch-generators" &&
          method === "GET"
        ) {
          return jsonResponse(runtimeConfigPatchGeneratorsFixture);
        }
        if (
          pathname === "/api/v1/runtime-config/patch-generators" &&
          method === "POST"
        ) {
          const body = await readJsonBody(input, init);
          requests.runtimeConfigPatchGenerators.push(body);
          const request = body as {
            category?: string;
            description?: string;
            docs_metadata?: Record<string, unknown>;
            domain?: string;
            field_schema?: Record<string, unknown>;
            id?: string | null;
            name?: string;
            raw_generator_body?: string;
          };
          const known = runtimeConfigPatchGeneratorsFixture.findIndex(
            (record) => record.id === request.id,
          );
          if (runtimeConfigPatchGeneratorsFixture[known]?.built_in) {
            return jsonResponse(
              { error: "runtime_config_patch_generator_builtin_immutable" },
              409,
            );
          }
          // It is filled with its default values and has to be a valid change.
          if (
            !parseRuntimePatch(
              renderPatchGeneratorBodyFixture(
                request.raw_generator_body ?? "",
                {},
                request.field_schema,
              ),
            )
          ) {
            return jsonResponse(
              { error: "runtime_config_patch_generator_mutation_failed" },
              500,
            );
          }
          const saved = {
            actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
            built_in: false,
            category: request.category ?? "Custom",
            created_at: "2026-06-02T10:05:00Z",
            description: request.description ?? "",
            docs_metadata: request.docs_metadata ?? {},
            domain: request.domain ?? "custom",
            field_schema: request.field_schema ?? { type: "object" },
            id: request.id ?? "92929292-2222-4222-8222-929292929292",
            name: request.name ?? "Custom generator",
            raw_generator_body: request.raw_generator_body ?? "",
            updated_at: "2026-06-02T10:05:00Z",
          };
          const stored = runtimeConfigPatchGeneratorsFixture as unknown[];
          if (known >= 0) stored[known] = saved;
          else stored.push(saved);
          return jsonResponse(saved);
        }
        if (
          pathname.startsWith("/api/v1/runtime-config/patch-generators/") &&
          pathname.endsWith("/render") &&
          method === "POST"
        ) {
          const generatorId =
            pathname.split("/").at(-2) ??
            runtimeConfigPatchGeneratorsFixture[0].id;
          const generator =
            runtimeConfigPatchGeneratorsFixture.find(
              (record: { id: string }) => record.id === generatorId,
            ) ?? runtimeConfigPatchGeneratorsFixture[0];
          const body = await readJsonBody(input, init);
          const values = asFixtureRecord(asFixtureRecord(body)?.values) ?? {};
          const toml = renderPatchGeneratorBodyFixture(
            generator.raw_generator_body,
            values,
            generator.field_schema,
          );
          return jsonResponse({
            affected_sections: affectedSectionsForTomlFixture(
              toml,
              generator.domain,
            ),
            docs_metadata: generator.docs_metadata,
            generated_at: "2026-06-02T10:06:00Z",
            name: generator.name,
            patch: {},
            generator_id: generator.id,
            toml,
          });
        }
        if (
          pathname.startsWith("/api/v1/runtime-config/patch-generators/") &&
          method === "DELETE"
        ) {
          const index = runtimeConfigPatchGeneratorsFixture.findIndex(
            (record) => record.id === pathname.split("/").pop(),
          );
          if (index >= 0) runtimeConfigPatchGeneratorsFixture.splice(index, 1);
          return new Response(null, { status: 204 });
        }
        if (
          [
            "/api/v1/configuration-source-overrides/preview",
            "/api/v1/configuration-source-overrides/apply",
          ].includes(pathname) &&
          method === "POST"
        ) {
          const body = asFixtureRecord(await readJsonBody(input, init)) ?? {};
          const directIds = Array.isArray(body.target_client_ids)
            ? body.target_client_ids.map(String)
            : [];
          const selectorExpression =
            typeof body.selector_expression === "string"
              ? body.selector_expression
              : "";
          const selectorIds = selectorExpression
            ? visibleAgents()
                .filter((agent) =>
                  expressionMatchesAgent(agent, selectorExpression),
                )
                .map((agent) => agent.id)
            : [];
          const targetClientIds = [...new Set([...directIds, ...selectorIds])]
            .filter((clientId) =>
              visibleAgents().some((agent) => agent.id === clientId),
            )
            .sort();
          const behavior = String(body.behavior ?? "host_metrics");
          const action = body.action === "reset" ? "reset" : "set";
          const selectedPreset =
            action === "set"
              ? (mutableConfigurationPresets.find(
                  (record) => record.id === body.preset_id,
                ) ?? null)
              : (mutableConfigurationPresets.find(
                  (record) => record.behavior === behavior && record.is_default,
                ) ?? null);
          if (!selectedPreset) {
            return jsonResponse(
              { error: "configuration_preset_not_found" },
              404,
            );
          }
          const targets = targetClientIds.map((clientId) => {
            const before = mutableConfigurationSources.find(
              (record) =>
                record.client_id === clientId && record.behavior === behavior,
            );
            return {
              after_origin:
                action === "set" ? "explicit_override" : "system_default",
              after_preset_id: selectedPreset.id,
              after_preset_name: selectedPreset.name,
              before_origin: before?.selection_origin ?? "system_default",
              before_preset_id:
                before?.effective_preset_id ?? selectedPreset.id,
              before_preset_name:
                before?.effective_preset_name ?? selectedPreset.name,
              client_id: clientId,
            };
          });
          requests.configurationSourceOverrides.push({ body, pathname });
          const preview = {
            action,
            behavior,
            preset: action === "set" ? selectedPreset : null,
            preview_hash: String(body.preview_hash ?? "8".repeat(64)),
            selector_expression:
              typeof body.selector_expression === "string"
                ? body.selector_expression.trim()
                : "",
            target_count: targets.length,
            targets,
          };
          if (pathname.endsWith("/preview")) {
            return jsonResponse(preview);
          }
          if (configurationSourceApplyFailureFixture) {
            return jsonResponse(
              { error: "configuration_preview_hash_mismatch" },
              409,
            );
          }
          const changedIds = targets
            .filter(
              (target) =>
                target.before_preset_id !== target.after_preset_id ||
                target.before_origin !== target.after_origin,
            )
            .map((target) => target.client_id);
          const targetIds = new Set(changedIds);
          const sending =
            !changedIds.length && action === "set"
              ? targetClientIds
              : changedIds;
          mutableConfigurationSources = mutableConfigurationSources.map(
            (record) =>
              record.behavior === behavior && targetIds.has(record.client_id)
                ? {
                    ...record,
                    effective_preset_id: selectedPreset.id,
                    effective_preset_kind: selectedPreset.kind,
                    effective_preset_name: selectedPreset.name,
                    override_updated_at:
                      action === "set" ? "2026-06-02T10:10:00Z" : null,
                    selection_origin:
                      action === "set" ? "explicit_override" : "system_default",
                  }
                : record,
          );
          return jsonResponse({
            ...preview,
            sync: configurationSourceSyncFailureFixture
              ? [
                  {
                    client_id: sending[0],
                    error: "Runtime apply queue unavailable",
                    job_id: null,
                    status: "queue_failed",
                  },
                  ...queueRuntimeSync(
                    sending.slice(1),
                    "Preset changed",
                  ),
                ]
              : queueRuntimeSync(sending, "Preset changed"),
          });
        }
        const runtimeWorkspaceMatch = pathname.match(
          /^\/api\/v1\/runtime-config\/clients\/([^/]+)\/workspace$/,
        );
        if (runtimeWorkspaceMatch && method === "GET") {
          const clientId = decodeURIComponent(runtimeWorkspaceMatch[1]);
          if (runtimeWorkspaceRefreshFailures.delete(clientId)) {
            return jsonResponse(
              { error: "runtime_config_workspace_refresh_unavailable" },
              503,
            );
          }
          return jsonResponse(runtimeWorkspaceFixture(clientId));
        }
        const runtimeOverrideMatch = pathname.match(
          /^\/api\/v1\/runtime-config\/clients\/([^/]+)\/override\/(preview|apply)$/,
        );
        if (runtimeOverrideMatch && method === "POST") {
          const clientId = decodeURIComponent(runtimeOverrideMatch[1]);
          const action = runtimeOverrideMatch[2];
          const body = (await readJsonBody(input, init)) as {
            candidate?: {
              toml?: string;
              type?: string;
              value?: Record<string, unknown>;
            };
            reason?: string | null;
          };
          requests.runtimeConfigPatches.push({ ...body, body, pathname });
          if (action === "apply") {
            const gate = nextRuntimeConfigApplyGate;
            nextRuntimeConfigApplyGate = null;
            if (gate) await gate;
          }
          const beforeWorkspace = runtimeWorkspaceFixture(clientId);
          const candidate = body.candidate ?? { type: "structured", value: {} };
          const candidateOverride =
            candidate.type === "reset"
              ? {}
              : candidate.type === "toml"
                ? parseRuntimeToml(candidate.toml ?? "")
                : structuredClone(candidate.value ?? {});
          if (!candidateOverride) {
            return jsonResponse(
              { error: "runtime_config_override_toml_invalid" },
              400,
            );
          }
          const schemaByPath = new Map(
            runtimeSchemaFor(clientId).map((field) => [field.path, field]),
          );
          for (const { path } of runtimeLeaves(candidateOverride)) {
            const field = schemaByPath.get(path);
            if (field?.editable) continue;
            return jsonResponse(
              {
                error: field
                  ? "runtime_config_override_field_locked"
                  : "runtime_config_override_field_unknown",
              },
              400,
            );
          }
          const deletesOverride = Object.keys(candidateOverride).length === 0;
          const canonicalOverrideToml = deletesOverride
            ? null
            : `${runtimeToml(candidateOverride)}\n`;
          const desired = mergeRuntimeFixture(
            runtimeInheritedFor(clientId),
            candidateOverride,
          );
          const changes = runtimeFixtureChanges(
            beforeWorkspace.desired,
            desired,
          );
          const preview = {
            candidate_override: candidateOverride,
            canonical_toml: canonicalOverrideToml,
            changes,
            client_id: clientId,
            desired,
            desired_hash: beforeWorkspace.desired_hash,
            desired_toml: `${runtimeToml(desired)}\n`,
            override_revision: beforeWorkspace.override_revision,
            preview_hash: "e".repeat(64),
            provenance: beforeWorkspace.provenance,
            storage_only:
              changes.length === 0 &&
              canonicalOverrideToml !==
                (beforeWorkspace.saved_override.exists
                  ? beforeWorkspace.saved_override.toml
                  : null),
            recovery_sync_required: false,
          };
          if (action === "preview") return jsonResponse(preview);
          const apply = body as {
            confirmed?: boolean;
            expected_override_revision?: string;
          };
          if (apply.confirmed !== true) {
            return jsonResponse(
              { error: "runtime_config_override_confirmation_required" },
              409,
            );
          }
          if (
            apply.expected_override_revision !== preview.override_revision
          ) {
            return jsonResponse(
              { error: "runtime_config_override_review_stale" },
              409,
            );
          }
          // What the control plane writes when nobody left a note.
          const reason = body.reason ?? "operator_runtime_config_override";
          runtimeOverrideReasonByClient.set(clientId, reason);
          if (deletesOverride) {
            runtimeOverridesByClient.delete(clientId);
          } else {
            runtimeOverridesByClient.set(clientId, candidateOverride);
          }
          runtimeOverrideRevisionByClient.set(
            clientId,
            String(Number(beforeWorkspace.override_revision) + 1),
          );
          if (runtimeConfigWorkspaceRefreshFailureAfterApplyFixture) {
            runtimeWorkspaceRefreshFailures.add(clientId);
          }
          return jsonResponse({
            override_record: deletesOverride
              ? null
              : {
                  client_id: clientId,
                  reason,
                  toml: canonicalOverrideToml,
                  updated_at: "2026-06-02T10:10:00Z",
                  updated_by: "fixture-admin",
                },
            preview,
            sync: preview.storage_only
              ? []
              : queueRuntimeSync([clientId], reason),
          });
        }
        if (
          pathname === "/api/v1/network-adapter-definitions" &&
          method === "GET"
        ) {
          const kind = new URL(url, window.location.href).searchParams.get(
            "adapter_kind",
          );
          return jsonResponse(
            mutableNetworkAdapterDefinitions
              .filter((record) => !kind || record.adapter_kind === kind)
              .map((record) => ({
                ...record,
                port_forward_rule_count: mutablePortForwardRules.filter((rule) =>
                  rule.adapter_definition_id === record.id &&
                  (!rule.deleted_at || (!rule.removal_confirmed_at && !rule.forgotten_at))
                ).length,
              })),
          );
        }
        if (
          pathname === "/api/v1/network-adapter-definitions" &&
          method === "POST"
        ) {
          const body = asFixtureRecord(await readJsonBody(input, init)) ?? {};
          requests.networkAdapterMutations.push({ action: "create", body });
          const created: NetworkAdapterDefinitionRecord = {
            adapter_kind: String(
              body.adapter_kind ?? "runtime_tunnel",
            ) as NetworkAdapterDefinitionRecord["adapter_kind"],
            created_at: "2026-06-02T10:08:00Z",
            definition: structuredClone(
              body.definition ?? {},
            ) as NetworkAdapterDefinitionRecord["definition"],
            description:
              typeof body.description === "string" ? body.description : null,
            id: "36363636-3636-4636-8636-363636363636",
            name: String(body.name ?? "Custom adapter"),
            updated_at: "2026-06-02T10:08:00Z",
          };
          mutableNetworkAdapterDefinitions.push(created);
          return jsonResponse(created);
        }
        const networkAdapterReviewMatch = pathname.match(
          /^\/api\/v1\/network-adapter-definitions\/([^/]+)\/preview$/,
        );
        if (networkAdapterReviewMatch && method === "POST") {
          const definitionId = decodeURIComponent(networkAdapterReviewMatch[1]);
          const body = asFixtureRecord(await readJsonBody(input, init)) ?? {};
          const definition = mutableNetworkAdapterDefinitions.find((record) => record.id === definitionId);
          if (!definition) return jsonResponse({ error: "network_adapter_not_found" }, 404);
          if (body.adapter_kind === "port_forward") {
            const candidate = asFixtureRecord(body.definition);
            if (candidate?.contract_version !== 2 || Object.keys(candidate).some((key) =>
              !["contract_version", "apply_command", "remove_command", "status_command"].includes(key)
            )) {
              return jsonResponse({ error: "network_adapter_definition_invalid" }, 400);
            }
          }
          const affected = adapterAffectedResources(definition);
          const preview: NetworkAdapterPreviewResponse = {
            current_updated_at:definition.updated_at,
            review_hash: (++networkAdapterReviewSequence).toString(16).padStart(64, "0"),
            change_kind: JSON.stringify(body.definition) !== JSON.stringify(definition.definition)
              ? "commands" : body.name !== definition.name || body.description !== definition.description
                ? "metadata" : "unchanged",
            affected_resources: affected,
            target_client_ids: [...new Set(affected.filter((resource) => resource.enabled || resource.cleanup_pending)
              .flatMap((resource) => resource.client_ids))].sort(),
          };
          networkAdapterReviews.set(preview.review_hash, {
            definition_id: definitionId,
            updated_at: definition.updated_at,
            candidate: body,
            preview,
          });
          requests.networkAdapterMutations.push({ action: "preview", body, definition_id: definitionId });
          return jsonResponse(preview);
        }
        const networkAdapterMetadataMatch = pathname.match(
          /^\/api\/v1\/network-adapter-definitions\/([^/]+)\/metadata$/,
        );
        if (networkAdapterMetadataMatch && method === "PATCH") {
          const definitionId = decodeURIComponent(networkAdapterMetadataMatch[1]);
          const body = asFixtureRecord(await readJsonBody(input, init)) ?? {};
          const definition = mutableNetworkAdapterDefinitions.find((record) => record.id === definitionId);
          if (!definition) return jsonResponse({ error: "network_adapter_not_found" }, 404);
          if (body.expected_updated_at !== definition.updated_at) {
            return jsonResponse({ error: "review_stale" }, 409);
          }
          if (Object.keys(body).some((key) => !["expected_updated_at", "name", "description"].includes(key))) {
            return jsonResponse({ error: "metadata_payload_contains_commands" }, 400);
          }
          requests.networkAdapterMutations.push({ action: "metadata", body, definition_id: definitionId });
          Object.assign(definition, {
            name: String(body.name),
            description: body.description ?? null,
            updated_at: new Date(Date.parse(definition.updated_at) + 1000).toISOString(),
          });
          return jsonResponse(definition);
        }
        const networkAdapterMatch = pathname.match(
          /^\/api\/v1\/network-adapter-definitions\/([^/]+)$/,
        );
        if (networkAdapterMatch && method === "GET") {
          const definition = mutableNetworkAdapterDefinitions.find(
            (item) => item.id === decodeURIComponent(networkAdapterMatch[1]),
          );
          if (!definition)
            return jsonResponse({ error: "network_adapter_not_found" }, 404);
          const affected = adapterAffectedResources(definition);
          return jsonResponse({
            definition,
            affected_resources: affected,
            target_client_ids: [
              ...new Set(
                affected
                  .filter(
                    (resource) => resource.enabled || resource.cleanup_pending,
                  )
                  .flatMap((resource) => resource.client_ids),
              ),
            ].sort(),
          });
        }
        if (networkAdapterMatch && method === "PUT") {
          const definitionId = decodeURIComponent(networkAdapterMatch[1]);
          const body = asFixtureRecord(await readJsonBody(input, init)) ?? {};
          const definition = mutableNetworkAdapterDefinitions.find(
            (record) => record.id === definitionId,
          );
          if (!definition) {
            return jsonResponse({ error: "network_adapter_not_found" }, 404);
          }
          const review = networkAdapterReviews.get(String(body.review_hash));
          const { review_hash: _reviewHash, privilege_assertion: assertion, ...candidate } = body;
          if (!review || review.definition_id !== definitionId ||
              review.updated_at !== definition.updated_at ||
              JSON.stringify(review.candidate) !== JSON.stringify(candidate)) {
            return jsonResponse({ error: "review_stale" }, 409);
          }
          if (review.preview.change_kind === "commands" && !assertion) {
            return jsonResponse({ error: "privilege_assertion_required" }, 403);
          }
          requests.networkAdapterMutations.push({
            action: "update",
            body,
            definition_id: definitionId,
          });
          Object.assign(definition, {
            adapter_kind: String(
              body.adapter_kind ?? definition.adapter_kind,
            ) as NetworkAdapterDefinitionRecord["adapter_kind"],
            definition: structuredClone(
              body.definition ?? definition.definition,
            ),
            description:
              typeof body.description === "string" ? body.description : null,
            name: String(body.name ?? definition.name),
            updated_at: new Date(Date.parse(definition.updated_at) + 1000).toISOString(),
          });
          return jsonResponse({
            definition,
            sync: definition.adapter_kind === "routing_cost" ? [] : queueRuntimeSync(review.preview.target_client_ids,"network_adapter_definition_updated"),
          });
        }
        if (networkAdapterMatch && method === "DELETE") {
          const definitionId = decodeURIComponent(networkAdapterMatch[1]);
          const definition = mutableNetworkAdapterDefinitions.find((record) => record.id === definitionId);
          if (definition && adapterAffectedResources(definition).length) {
            return jsonResponse({ error: "network_adapter_referenced" }, 409);
          }
          requests.networkAdapterMutations.push({
            action: "delete",
            definition_id: definitionId,
          });
          mutableNetworkAdapterDefinitions =
            mutableNetworkAdapterDefinitions.filter(
              (record) => record.id !== definitionId,
            );
          return new Response(null, { status: 204 });
        }
        if (["/api/v1/job-approvals/search", "/api/v1/job-approvals/counts"].includes(pathname) && method === "POST") {
          const request = await readJsonBody(input,init) as {
            client_ids?: string[]; limit?: number; offset?: number; q?: string;
          };
          const state = (row:Record<string,unknown>) =>
            row.status === "approved" && !row.job_recorded ? "awaiting_dispatch" : row.status;
          const available = currentJobApprovals.filter((row) =>
            !request.client_ids || (row.target_client_ids as string[]).some(id=>request.client_ids?.includes(id)));
          if (pathname.endsWith("/counts")) return jsonResponse({
            total: available.length,
            pending:available.filter((row)=>row.status==="pending").length,
            awaiting_dispatch:available.filter((row)=>state(row)==="awaiting_dispatch").length,
          });
          // The database tests exercise field parsing, sort and history boundaries.
          const q = request.q?.trim() ?? "";
          const condition = q.match(/state = (\w+)/)?.[1];
          const id = q.match(/^id = ([0-9a-f-]+)/)?.[1];
          const rows = available.filter((row) => {
            if (id) return id === row.id;
            if (condition) return state(row)===condition;
            if (q.includes("state in")) return ["pending","awaiting_dispatch"].includes(String(state(row)));
            return JSON.stringify(row).toLowerCase().includes(q.toLowerCase());
          });
          const start=request.offset??0;
          return jsonResponse({rows:rows.slice(start,start+(request.limit??50)),total:rows.length,fields:[]});
        }
        if (pathname === "/api/v1/job-approvals" && method === "GET") {
          return jsonResponse(currentJobApprovals);
        }
        if (pathname === "/api/v1/job-rollouts" && method === "GET") {
          return jsonResponse(mutableJobRollouts);
        }
        const jobRolloutActionMatch = pathname.match(
          /^\/api\/v1\/job-rollouts\/([^/]+)\/(pause|resume)$/,
        );
        if (jobRolloutActionMatch && method === "POST") {
          const jobId = decodeURIComponent(jobRolloutActionMatch[1]);
          const action = jobRolloutActionMatch[2] as "pause" | "resume";
          const body = (await readJsonBody(input, init)) as {
            confirmed?: boolean;
            reason?: string | null;
          } | null;
          requests.jobRolloutActions.push({ action, body, job_id: jobId });
          const rollout = mutableJobRollouts.find(
            (record) => record.job_id === jobId,
          );
          if (!rollout) {
            return jsonResponse({ error: "job_rollout_not_found" }, 404);
          }
          if (rollout.status === "completed" || rollout.status === "aborted") {
            return jsonResponse({ error: "job_rollout_terminal" }, 409);
          }
          if (action === "resume" && !body?.confirmed) {
            return jsonResponse(
              { error: "job_rollout_resume_requires_confirmation" },
              409,
            );
          }
          if (action === "resume" && (rollout.status !== "paused" ||
            (body as { review_hash?: string })?.review_hash !== rollout.review_hash)) {
            return jsonResponse({ error: "job_rollout_review_stale" }, 409);
          }
          rollout.review_hash = action === "pause" ? crypto.randomUUID() : null;
          rollout.status = action === "pause" ? "paused" : "running";
          rollout.pause_reason =
            action === "pause" ? (body?.reason ?? "operator_requested") : null;
          rollout.next_batch_at = "2026-06-02T10:02:00Z";
          rollout.updated_at = "2026-06-02T10:02:00Z";
          persistJobRollouts();
          return jsonResponse(rollout);
        }
        const jobRolloutMatch = pathname.match(
          /^\/api\/v1\/job-rollouts\/([^/]+)$/,
        );
        if (jobRolloutMatch && method === "GET") {
          const jobId = decodeURIComponent(jobRolloutMatch[1]);
          const rollout = mutableJobRollouts.find(
            (record) => record.job_id === jobId,
          );
          return rollout
            ? jsonResponse(rollout)
            : jsonResponse({ error: "job_rollout_not_found" }, 404);
        }
        if (pathname === "/api/v1/job-approvals" && method === "POST") {
          const body = (await readJsonBody(input, init)) as {
            approval_id?: string;
            job?: Record<string, unknown>;
            reason?: string | null;
            risk?: string | null;
          } | null;
          requests.jobApprovals.push(body);
          const job = body?.job ?? {};
          const targetClientIds = Array.isArray(job.target_client_ids)
            ? (job.target_client_ids as string[])
            : [];
          const approval = {
            id: body?.approval_id ?? "abababab-3333-4444-8555-666666666666",
            status: "pending",
            job_id: job.job_id ?? "abababab-4444-4555-8666-777777777777",
            command_type:
              commandTypeForOperation(
                job.operation as Record<string, unknown> | undefined,
              ) ??
              job.command ??
              "shell_argv",
            selector_expression: job.selector_expression ?? "",
            target_client_ids: targetClientIds,
            target_count: targetClientIds.length,
            privileged: job.privileged ?? true,
            destructive: job.destructive ?? false,
            force_unprivileged: job.force_unprivileged ?? false,
            max_timeout_secs: job.max_timeout_secs ?? 30,
            payload_hash: "e".repeat(64),
            request_fingerprint: "f".repeat(64),
            requester_id: "99999999-aaaa-4bbb-8ccc-000000000001",
            requester_username: "console-admin",
            requester_role: "admin",
            requested_at: "2026-06-02T10:13:00Z",
            request_reason: body?.reason ?? null,
            risk:
              body?.risk ?? (job.destructive ? "destructive" : "privileged"),
            decision_by: null,
            decision_username: null,
            decision_reason: null,
            decided_at: null,
          };
          currentJobApprovals.unshift(approval);
          return jsonResponse(approval, 201);
        }
        if (
          /^\/api\/v1\/job-approvals\/[^/]+\/request$/.test(pathname) &&
          method === "GET"
        ) {
          return jsonResponse({
            operation: {
              argv: ["systemctl", "restart", "app"],
              pty: false,
              type: "shell",
            },
          });
        }
        const jobApprovalDecisionMatch = pathname.match(
          /^\/api\/v1\/job-approvals\/([^/]+)\/(approve|reject)$/,
        );
        if (jobApprovalDecisionMatch && method === "POST") {
          const approvalId = decodeURIComponent(jobApprovalDecisionMatch[1]);
          const decision = jobApprovalDecisionMatch[2];
          const approval = currentJobApprovals.find(
            (record) => record.id === approvalId,
          );
          if (!approval) {
            return jsonResponse({ error: "job_approval_not_found" }, 404);
          }
          const body = (await readJsonBody(input, init)) as {
            reason?: string | null;
          } | null;
          requests.jobApprovalDecisions.push({
            approval_id: approvalId,
            decision,
            body,
          });
          if (decision === "reject" && !String(body?.reason ?? "").trim()) {
            return jsonResponse(
              { error: "job_approval_rejection_reason_required" },
              400,
            );
          }
          approval.status = decision === "approve" ? "approved" : "rejected";
          approval.decision_by = "99999999-aaaa-4bbb-8ccc-000000000001";
          approval.decision_username = "console-admin";
          approval.decision_reason = body?.reason ?? null;
          approval.decided_at = "2026-06-02T10:14:00Z";
          if (decision === "reject") {
            return approvalDecisionResponse(approval, null);
          }
          approval.job_recorded = true;
          const jobId = String(approval.job_id);
          const targetClientIds = Array.isArray(approval.target_client_ids)
            ? (approval.target_client_ids as string[])
            : [];
          const jobRecord = {
            actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
            command_type: approval.command_type,
            completed_at: null,
            created_at: "2026-06-02T10:14:00Z",
            id: jobId,
            max_timeout_secs: approval.max_timeout_secs,
            payload_hash: approval.payload_hash,
            privileged: approval.privileged,
            source_schedule_id: null,
            status: "running",
            target_count: targetClientIds.length,
          };
          (jobsFixture as Array<Record<string, unknown>>).unshift(jobRecord);
          createdJobTargets.set(
            jobId,
            targetClientIds.map((clientId) => ({
              client_id: clientId,
              completed_at: null,
              exit_code: null,
              message: "queued from approval",
              started_at: null,
              status: "queued",
            })),
          );
          return approvalDecisionResponse(approval, {
            job_id: jobId,
            max_job_timeout_secs: 3600,
            max_timeout_secs: approval.max_timeout_secs,
            status: "running",
            target_count: targetClientIds.length,
            target_counts: queuedTargetCounts(targetClientIds.length),
          });
        }
        if (pathname === "/api/v1/jobs/search/fields" && method === "GET") {
          return jsonResponse([
            ["type","text"],["status","status"],["target","target"],["created_at","timestamp"],["duration","duration"],["rollout","rollout"],
          ].map(([name,kind]) => ({
            name,kind,scope:"job",aliases:[],description:"Search stored " + name,
            operators: ["=","!=","in","not in"],examples:[],
            values: name === "type" ? jobsFixture.map((job) => job.command_type)
              : name === "status" ? ["queued","running","completed","failed","rejected"]
              : name === "rollout" ? ["none","running","paused","completed","aborted"] : [],
          })));
        }
        if (pathname === "/api/v1/jobs/search/values" && method === "GET") {
          return jsonResponse([]);
        }
        if ((pathname === "/api/v1/job-artifacts/search" || pathname === "/api/v1/terminal-sessions/search") && method === "POST") {
          // These fixtures exercise navigation and response presentation. The
          // complete typed filter and access checks run against PostgreSQL.
          const request=await readJsonBody(input,init) as {q:string;limit:number;offset:number;client_ids?:string[]};
          const may=(scope:string)=>currentOperatorRecord.scopes.includes("*")||currentOperatorRecord.scopes.includes(scope);
          const within=(id:string)=>!request.client_ids||request.client_ids.includes(id);
          const rows:Array<Record<string,unknown>>=[];
          if(pathname.includes("/terminal-sessions/")){
            for(const session of terminalSessionsFixture){
              if(!within(session.client_id))continue;
              const events=auditLogsFixture.filter(log=>log.metadata?.job_id===session.job_id ||
                (log.metadata?.job_id==null && log.metadata?.client_id===session.client_id && log.metadata?.terminal_session_id===session.session_id));
              const opening=events.find(event=>event.action==="job.dispatch_requested");
              rows.push({session,events:events.length,actor:opening?.metadata?.operator_username??null,opening_id:opening?.id??null});
            }
          }else{
            if(may("backups:read"))for(const file of artifactsFixture){
              if(!within(file.client_id))continue;
              rows.push({...file,kind:"Backup",name:dashboardAgents().find(agent=>agent.id===file.client_id)?.display_name??file.client_id,
                 backup_id:backupsFixture.find(backup=>backup.artifact_id===file.id)?.id??null,state:file.status});
            }
            if(may("jobs:read")) for(const file of fileTransferSourceArtifactsFixture){
              rows.push({...file,kind:"Saved file",state:file.status});
            }
            if(may("config:read")) for(const build of agentUpdateReleasesFixture){
              const name=build.name+" "+build.version+" · "+build.channel;
              rows.push({id:build.id,kind:"Agent",name,state:build.status,sha256_hex:build.artifact_sha256_hex,
                url_hash:build.artifact_url_sha256_hex,size_bytes:build.size_bytes,created_at:build.created_at});
            }
          }
          const type=request.q.match(/type\s*=\s*"([^"]+)"/i);
          const text=request.q.replace(/type\s*=\s*"[^"]+"/i,"").replace(/[()&"]/g,"").trim().toLowerCase();
          const found=rows.filter(row=>(!type||row.kind===type[1])&&(!text||JSON.stringify(row).toLowerCase().includes(text)));
          return jsonResponse({rows:found.slice(request.offset,request.offset+request.limit),total:found.length,fields:[]});
        }
        const auditForJob=pathname.match(/^\/api\/v1\/jobs\/([^/]+)\/audit$/);
        if(auditForJob && method==="GET"){
          const session=terminalSessionsFixture.find(item=>item.job_id===auditForJob[1]);
          return jsonResponse(auditLogsFixture.filter(log=>log.metadata?.job_id===auditForJob[1] ||
            (session && log.metadata?.job_id==null && log.metadata?.client_id===session.client_id && log.metadata?.terminal_session_id===session.session_id)));
        }
        const historical=pathname.match(/^\/api\/v1\/(backups|agent-update-releases|file-transfer-sources)\/([0-9a-f-]{36})$/);
        if(historical && method==="GET"){
          const [,kind,id]=historical;
          const backup=backupsFixture.find(row=>row.id===id);
          const record=kind==="backups"?(backup?{backup,artifact:artifactsFixture.find(file=>file.id===backup.artifact_id)??null}:null):
            kind==="agent-update-releases"?agentUpdateReleasesFixture.find(row=>row.id===id):fileTransferSourceArtifactsFixture.find(row=>row.id===id);
          return record?jsonResponse(record):jsonResponse({error:"record_not_found"},404);
        }
        if (pathname === "/api/v1/backups/restores/search" && method === "POST") {
          // Restore workflows install the richer executing-server fixture.
          return jsonResponse({ fields: [], rows: [], total: 0 });
        }
        if (pathname === "/api/v1/jobs/search" && method === "POST") {
          // Presentation fixture only. Typed predicates, target correlation and
          // database cursors are verified against PostgreSQL in repository tests.
          const request = await readJsonBody(input, init) as {
            q?: string; limit?: number; cursor?: string | null;
            target_client_ids?: string[];
            sort?: Array<{id:string;desc:boolean}>;
          };
          const source = (window as typeof window & {
            __vpsmanJobHistorySearchRows?: typeof jobsFixture;
          }).__vpsmanJobHistorySearchRows ?? jobsFixture;
          const filtered = source.filter((job) =>
            (!request.target_client_ids || jobTargetsFor(job.id).some(target=>request.target_client_ids?.includes(target.client_id)))
            && jobMatchesSearch(job, request.q ?? ""));
          const sort = request.sort?.length ? request.sort : [{id:"age",desc:true}];
          const keys = (job: (typeof source)[number]): Array<string | number> => sort.map((key) => {
            if (key.id === "operation") return job.command_type;
            if (key.id === "targets") return job.target_count;
            if (key.id === "result") return job.status;
            if (key.id === "startedBy") return job.actor_id ?? "worker";
            if (key.id === "duration") return job.completed_at ? Math.max(0,Date.parse(job.completed_at)-Date.parse(job.created_at)) : -1;
            return Date.parse(job.created_at);
          }).concat([job.id]);
          const compare = (left:Array<string|number>,right:Array<string|number>) => {
            for (let index=0;index<left.length;index+=1) {
              const a=left[index], b=right[index];
              const order=a<b ? -1 : a>b ? 1 : 0;
              if (order) return order * ((sort[index]?.desc ?? sort[0].desc) ? -1 : 1);
            }
            return 0;
          };
          filtered.sort((a,b) => compare(keys(a),keys(b)));
          const after = request.cursor ? JSON.parse(atob(request.cursor)) as Array<string|number> : null;
          const remaining = after ? filtered.filter((job) => compare(keys(job),after)>0) : filtered;
          const rows=remaining.slice(0,request.limit ?? 12);
          return jsonResponse({
            rows: rows.map((job) => ({
              preview_target_client_ids: jobTargetsFor(job.id)
                .map((target) => target.client_id)
                .sort()
                .slice(0, 2),
              ...job,
            })),
            total: filtered.length,
            as_of: new Date().toISOString(),
            rollouts: mutableJobRollouts
              .filter((entry) => rows.some((row) => row.id === entry.job_id))
              .map(({ job_id, status, current_batch, total_batches, canary_client_ids }) => ({
                job_id, status, current_batch, total_batches, canary_count: canary_client_ids.length,
              })),
            next_cursor:remaining.length>rows.length ? btoa(JSON.stringify(keys(rows[rows.length-1]))) : null,
          });
        }
        if (pathname === "/api/v1/jobs" && method === "GET") {
          return jsonResponse(jobsFixture);
        }
        if (pathname === "/api/v1/command-templates" && method === "GET") {
          return jsonResponse(commandTemplatesFixture.slice(0,200));
        }
        if (pathname === "/api/v1/command-templates/search" && method === "POST") {
          const { q = "", offset = 0, limit, name, scope_kind, scope_value } =
            await readJsonBody(input, init) as {
              q?: string; offset?: number; limit: number; name?: string; scope_kind?: string; scope_value?: string;
            };
          const matches = commandTemplatesFixture.filter((item) =>
            (!name || item.name === name) && (!scope_kind || item.scope_kind === scope_kind) &&
            (!scope_value || item.scope_value === scope_value) &&
            q.toLowerCase().split(/\s+/).every(word => JSON.stringify(item).toLowerCase().includes(word)));
          return jsonResponse(matches.slice(offset, offset + limit));
        }
        if (pathname === "/api/v1/command-templates" && method === "POST") {
          const body = await readJsonBody(input, init);
          requests.commandTemplates.push(body);
          const request = body as {
            review?: { rename?: { id: string };replace?: {id:string} };
            display_group?: string | null;
            defaults?: Record<string, unknown> | null;
            name?: string;
            operation?: Record<string, unknown>;
            scope_kind?: string;
            scope_value?: string | null;
          };
          return jsonResponse({
            actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
            built_in: false,
            command_type:
              commandTypeForOperation(request.operation) ?? "shell_argv",
            created_at: "2026-06-02T10:04:00Z",
            defaults: request.defaults ?? {},
            display_group: request.display_group ?? "shell",
            id: request.review?.rename?.id ?? request.review?.replace?.id ?? "47474747-5656-4789-8abc-defdefdefdef",
            name: request.name ?? "saved-template",
            operation: request.operation ?? {
              argv: ["uptime"],
              pty: false,
              type: "shell",
            },
            scope_kind: request.scope_kind ?? "global",
            scope_value: request.scope_value ?? null,
            updated_at: "2026-06-02T10:04:00Z",
          });
        }
        const commandTemplateMatch = pathname.match(
          /^\/api\/v1\/command-templates\/([^/]+)$/,
        );
        if (commandTemplateMatch && method === "DELETE") {
          const templateId = decodeURIComponent(commandTemplateMatch[1]);
          const template = commandTemplatesFixture.find(
            (record: { id: string }) => record.id === templateId,
          );
          if (!template) {
            return jsonResponse({ error: "command_template_not_found" }, 404);
          }
          if ((template as { built_in?: boolean }).built_in) {
            return jsonResponse(
              { error: "command_template_builtin_immutable" },
              409,
            );
          }
          return jsonResponse(template);
        }
        if (pathname === "/api/v1/agent-update-releases" && method === "GET") {
          return jsonResponse(agentUpdateReleasesFixture);
        }
        if (pathname === "/api/v1/process-supervisor/inventory" && method === "POST") {
          const { client_ids } = (await readJsonBody(input, init)) as {
            client_ids: string[];
          };
          return jsonResponse({
            processes: processSupervisorInventoryFixture.filter((row) =>
              client_ids.includes(row.client_id),
            ),
            checked: {},
          });
        }
        const hostProcessMatch = pathname.match(
          /^\/api\/v1\/host-processes\/([^/]+)$/,
        );
        if (hostProcessMatch && method === "GET") {
          return jsonResponse({
            ...hostProcessInventoryFixture,
            client_id: decodeURIComponent(hostProcessMatch[1]),
          });
        }
        const hostServiceMatch = pathname.match(
          /^\/api\/v1\/host-services\/([^/]+)$/,
        );
        if (hostServiceMatch && method === "GET") {
          return jsonResponse({
            ...hostServiceInventoryFixture,
            client_id: decodeURIComponent(hostServiceMatch[1]),
          });
        }
        const hostStorageMatch = pathname.match(
          /^\/api\/v1\/host-storage\/([^/]+)$/,
        );
        if (hostStorageMatch && method === "GET") {
          return jsonResponse({
            ...hostStorageInventoryFixture,
            client_id: decodeURIComponent(hostStorageMatch[1]),
          });
        }
        if (pathname === "/api/v1/os-updates" && method === "GET") {
          return jsonResponse(
            mutableHostPackageUpdatePlans.filter(
              (plan) => !deletedAgentIds.has(plan.client_id),
            ),
          );
        }
        const hostPackageUpdateMatch = pathname.match(
          /^\/api\/v1\/os-updates\/([^/]+)$/,
        );
        if (hostPackageUpdateMatch && method === "GET") {
          const clientId = decodeURIComponent(hostPackageUpdateMatch[1]);
          const plan = mutableHostPackageUpdatePlans.find(
            (item) => item.client_id === clientId,
          );
          return plan
            ? jsonResponse(plan)
            : jsonResponse({ error: "agent_not_found" }, 404);
        }
        if (
          (pathname === "/api/v1/file-transfers" ||
            pathname === "/api/v1/terminal-sessions") &&
          method === "GET"
        ) {
          const params = new URL(url, window.location.href).searchParams;
          const client = params.get("client_id");
          const session = params.get("session_id");
          const digest = params.get("upload_sha256_hex");
          const limit = Math.min(200, Number(params.get("limit") ?? 100));
          const records = pathname.endsWith("terminal-sessions")
            ? terminalSessionsFixture
            : fileTransfersFixture.filter(
                (file) =>
                  !digest ||
                  (file.direction === "upload" &&
                    file.status === "completed" &&
                    file.sha256_hex?.toLowerCase() === digest.toLowerCase()),
              );
          return jsonResponse(
            records
              .filter(
                (row) =>
                  (!client || row.client_id === client) &&
                  (!session || row.session_id === session),
              )
              .slice(0, limit),
          );
        }
        if (
          (pathname === "/api/v1/file-transfers/search" ||
            pathname === "/api/v1/terminal-sessions/history") &&
          method === "POST"
        ) {
          const body = (await readJsonBody(input, init)) as {
            q: string;
            client_ids?: string[];
            offset: number;
            limit: number;
          };
          const within = (id: string) =>
            !body.client_ids || body.client_ids.includes(id);
          const past = body.q.includes("not in");
          const items = pathname.endsWith("/history")
            ? terminalSessionsFixture.filter(
                (row) =>
                  within(row.client_id) &&
                  (past !== ["open", "opening"].includes(row.state) ||
                    body.q.includes(row.session_id)),
              )
            : fileTransfersFixture.filter(
                (row) =>
                  within(row.client_id) &&
                  !row.path.startsWith("/tmp/vpsman-restore-") &&
                  JSON.stringify(row).toLowerCase().includes(body.q.toLowerCase()),
              );
          return jsonResponse({
            rows: items.slice(body.offset, body.offset + body.limit),
            total: items.length,
            fields: [],
          });
        }
        if (pathname === "/api/v1/file-transfer-sources" && method === "GET") {
          const params = new URL(url, window.location.href).searchParams;
          const after = params.get("after_id") ?? "";
          const limit = Number(params.get("limit") ?? 100);
          const files = fileTransferSourceArtifactsFixture.filter(
            (record) => record.id > after,
          );
          if (params.get("sort") === "id")
            files.sort((left, right) => left.id.localeCompare(right.id));
          return jsonResponse(files.slice(0, limit));
        }
        if (pathname === "/api/v1/file-transfer-sources" && method === "POST") {
          const body = await readJsonBody(input, init);
          requests.fileTransferSourceUploads.push(body);
          const request = body as {
            name?: string;
            sha256_hex?: string;
            size_bytes?: number;
          };
          return jsonResponse({
            id: "73737373-2222-4333-8444-555555555555",
            name: request.name ?? "source.bin",
            object_key: `file-transfer-sources/73737373-2222-4333-8444-555555555555-${request.sha256_hex}.bin`,
            sha256_hex: request.sha256_hex,
            size_bytes: request.size_bytes,
            status: "active",
            created_by: "99999999-aaaa-4bbb-8ccc-000000000001",
            created_at: "2026-05-31T10:12:00Z",
            download_path:
              "/api/v1/file-transfer-sources/73737373-2222-4333-8444-555555555555/artifact",
          });
        }
        if (
          pathname ===
            "/api/v1/file-transfer-sources/62626262-2222-4333-8444-555555555555/artifact" &&
          method === "GET"
        ) {
          return Promise.resolve(
            new Response("stored source artifact", {
              headers: { "Content-Type": "application/octet-stream" },
            }),
          );
        }
        const handoffMatch = pathname.match(
          /^\/api\/v1\/file-transfers\/([^/]+)\/([^/]+)\/handoff$/,
        );
        if (handoffMatch && method === "POST") {
          const clientId = decodeURIComponent(handoffMatch[1]);
          const sessionId = decodeURIComponent(handoffMatch[2]);
          const transfer = fileTransfersFixture.find(
            (record: { client_id: string; session_id: string }) =>
              record.client_id === clientId && record.session_id === sessionId,
          );
          if (!transfer) {
            return jsonResponse({ error: "unknown file transfer" }, 404);
          }
          requests.fileTransferHandoffs.push({
            body: await readJsonBody(input, init),
            client_id: clientId,
            session_id: sessionId,
          });
          const artifactBody = artifactBodyForTransfer(clientId, sessionId);
          const artifactSha256Hex = await sha256HexForText(artifactBody);
          const sizeBytes = new TextEncoder().encode(artifactBody).byteLength;
          const chunkSize = transfer.chunk_size_bytes ?? 65536;
          const handoff = {
            client_id: clientId,
            session_id: sessionId,
            object_key: `file-transfers/${Array.from(
              new TextEncoder().encode(clientId),
              (byte) => byte.toString(16).padStart(2, "0"),
            ).join("")}/${sessionId}/${artifactSha256Hex}.bin`,
            sha256_hex: artifactSha256Hex,
            size_bytes: sizeBytes,
            chunk_count: Math.max(1, Math.ceil(sizeBytes / chunkSize)),
            source: "job_outputs",
            download_path: `/api/v1/file-transfers/${encodeURIComponent(clientId)}/${encodeURIComponent(
              sessionId,
            )}/handoff/artifact`,
          };
          Object.assign(transfer, {
            handoff_evidence_status: "artifact_available",
            handoff_object_key: handoff.object_key,
            handoff_download_path: handoff.download_path,
            handoff_unavailable_reason: null,
          });
          return jsonResponse(handoff);
        }
        const handoffArtifactMatch = pathname.match(
          /^\/api\/v1\/file-transfers\/([^/]+)\/([^/]+)\/handoff\/artifact$/,
        );
        if (handoffArtifactMatch && method === "GET") {
          const clientId = decodeURIComponent(handoffArtifactMatch[1]);
          const sessionId = decodeURIComponent(handoffArtifactMatch[2]);
          const transfer = fileTransfersFixture.find(
            (record: { client_id: string; session_id: string }) =>
              record.client_id === clientId && record.session_id === sessionId,
          );
          if (!transfer) {
            return jsonResponse({ error: "unknown transfer artifact" }, 404);
          }
          const artifactBody = artifactBodyForTransfer(clientId, sessionId);
          return Promise.resolve(
            new Response(artifactBody, {
              headers: {
                "Content-Length": String(
                  new TextEncoder().encode(artifactBody).byteLength,
                ),
                "Content-Type": "application/octet-stream",
                "x-vpsman-artifact-sha256":
                  await sha256HexForText(artifactBody),
              },
            }),
          );
        }
        if (
          pathname ===
            "/api/v1/terminal-sessions/agent-sfo-01/61616161-2222-4333-8444-555555555555/replay" &&
          method === "GET"
        ) {
          return jsonResponse({
            session_id: "61616161-2222-4333-8444-555555555555",
            client_id: "agent-sfo-01",
            from_seq: Number(
              new URL(url, window.location.href).searchParams.get("from_seq") ??
                "1",
            ),
            available_first_seq: 1,
            next_seq: 4,
            chunk_count: 3,
            byte_count: 40,
            truncated: false,
            source: "terminal_output_chunks",
            chunks: [
              {
                terminal_seq: 1,
                job_id: "61616161-aaaa-4bbb-8ccc-dddddddddddd",
                data_base64: btoa("durable replay line 1\n"),
                size_bytes: 22,
                sha256_hex: "8".repeat(64),
                created_at: "2026-05-31T10:12:00Z",
              },
              {
                terminal_seq: 2,
                job_id: "61616161-aaaa-4bbb-8ccc-dddddddddddd",
                data_base64: btoa(`prompt$ ${String.fromCharCode(0xe2)}`),
                size_bytes: 9,
                sha256_hex: "9".repeat(64),
                created_at: "2026-05-31T10:12:00Z",
              },
              {
                terminal_seq: 3,
                job_id: "61616161-aaaa-4bbb-8ccc-dddddddddddd",
                data_base64: btoa(`${String.fromCharCode(0x82, 0xac)} ready\n`),
                size_bytes: 9,
                sha256_hex: "a".repeat(64),
                created_at: "2026-05-31T10:12:01Z",
              },
            ],
          });
        }
        if (pathname === "/api/v1/network/observations" && method === "GET") {
          const params = new URL(url, window.location.href).searchParams;
          const plans = params.get("plan_ids")?.split(",");
          const source = params.get("source");
          const kind = params.get("kind");
          const client = params.get("client_id");
          const health = params.get("health");
          const end = Number(params.get("end_unix") ?? Math.floor(Date.now() / 1000));
          const range = params.get("window") ?? "1d";
          const seconds: Record<string, number> = {
            m: 60,
            h: 3600,
            d: 86400,
            y: 365 * 86400,
          };
          const start =
            range === "custom"
              ? Number(params.get("start_unix"))
              : range === "all"
                ? 0
                : end - parseInt(range, 10) * seconds[range.slice(-1)];
          const rows = observed.filter((row) => {
            const at = Date.parse(row.observed_at) / 1000;
            return (
              at >= start &&
              at <= end &&
              (!plans || plans.includes(row.plan_id)) &&
              (!source || source === row.source) &&
              (!kind || kind === row.kind) &&
              (!health || health === (row.healthy ? "healthy" : "unhealthy")) &&
              (!client || client === row.client_id || client === row.peer_client_id)
            );
          });
          return jsonResponse(
            params.get("format") === "compact"
              ? {
                  fields: networkObservationFieldsFixture,
                  rows: rows.map((row) =>
                    networkObservationFieldsFixture.map((field) => row[field]),
                  ),
                }
              : rows,
          );
        }
        if (
          pathname === "/api/v1/network/observation-trends" &&
          method === "GET"
        ) {
          return jsonResponse(networkTrendsFixture);
        }
        if (
          pathname === "/api/v1/network/ospf-recommendations" &&
          method === "GET"
        ) {
          return jsonResponse(ospfRecommendationsFixture);
        }
        if (
          pathname === "/api/v1/network/ospf-update-plans" &&
          method === "GET"
        ) {
          return jsonResponse(ospfUpdatePlansFixture);
        }
        if (pathname === "/api/v1/network/topology-graph" && method === "GET") {
          return jsonResponse(visibleTopologyGraph());
        }
        if (
          /^\/api\/v1\/jobs\/[^/]+\/(?:download|outputs\/archive)$/.test(
            pathname,
          ) &&
          method === "GET"
        ) {
          return tarResponse("job archive");
        }
        const targetStatusDownloadMatch = pathname.match(
          /^\/api\/v1\/jobs\/([^/]+)\/targets\/download$/,
        );
        if (targetStatusDownloadMatch && method === "GET") {
          return tarResponse("target status archive");
        }
        const targetMatch = pathname.match(
          /^\/api\/v1\/jobs\/([^/]+)\/targets$/,
        );
        if (pathname === "/api/v1/job-targets/statuses" && method === "POST") {
          const body = (await readJsonBody(input, init)) as {
            items?: Array<{ client_id?: string; job_id?: string }>;
          };
          requests.jobTargetStatusReads.push(body);
          const exactTargets = (body.items ?? []).map((item) =>
            jobTargetsFor(String(item.job_id ?? "")).find(
              (target) => target.client_id === item.client_id,
            ),
          );
          if (exactTargets.some((target) => !target)) {
            return jsonResponse({ error: "job_target_not_found" }, 404);
          }
          return jsonResponse(exactTargets);
        }
        if (targetMatch && method === "GET") {
          if (jobTargetDelayMsFixture > 0) {
            await new Promise((resolve) =>
              window.setTimeout(resolve, jobTargetDelayMsFixture),
            );
          }
          return jsonResponse(jobTargetsFor(targetMatch[1]));
        }
        const comparisonMatch = pathname.match(
          /^\/api\/v1\/jobs\/([^/]+)\/output-comparison$/,
        );
        if (comparisonMatch && method === "GET") {
          const params = new URL(url, window.location.href).searchParams;
          const mode =
            params.get("mode") ??
            currentOperatorPreferences.bulk_output_compare_mode;
          requests.jobOutputComparisons.push({
            job_id: comparisonMatch[1],
            mode,
          });
          return jsonResponse(
            await outputComparisonFor(comparisonMatch[1], mode),
          );
        }
        const requestMatch = pathname.match(
          /^\/api\/v1\/jobs\/([^/]+)\/request$/,
        );
        if (requestMatch && method === "GET") {
          return jsonResponse(
            createdJobRequests.get(requestMatch[1]) ??
              (jobRequestsFixture as Record<string, unknown>)[
                requestMatch[1]
              ] ?? { operation: null },
          );
        }
        const outputMatch = pathname.match(
          /^\/api\/v1\/jobs\/([^/]+)\/outputs$/,
        );
        if (outputMatch && method === "GET") {
          const params = new URL(url, window.location.href).searchParams;
          const clientId = params.get("client_id");
          const stream = params.get("stream");
          const items = (
            createdJobOutputs.get(outputMatch[1]) ??
            (
              jobOutputsFixture as Record<
                string,
                Array<{ client_id: string; stream: string }>
              >
            )[outputMatch[1]] ??
            []
          ).filter(
            (item) =>
              (clientId === null || item.client_id === clientId) &&
              (stream === null || item.stream === stream),
          );
          return jsonResponse({
            items,
            limit: 1000,
            next_cursor: null,
            has_more: false,
          });
        }
        const outputStreamMatch = pathname.match(
          /^\/api\/v1\/jobs\/([^/]+)\/outputs\/([^/]+)\/download$/,
        );
        if (outputStreamMatch && method === "GET") {
          const jobId = outputStreamMatch[1];
          const clientId = decodeURIComponent(outputStreamMatch[2]);
          const stream =
            new URL(url, window.location.href).searchParams.get("stream") ??
            "combined";
          const items =
            createdJobOutputs.get(jobId) ??
            (jobOutputsFixture as Record<string, FixtureJobOutput[]>)[jobId] ??
            [];
          const payload = items
            .filter(
              (item) =>
                item.client_id === clientId &&
                (stream === "combined" || item.stream === stream),
            )
            .sort((left, right) => (left.seq ?? 0) - (right.seq ?? 0))
            .map((item) => (item.data_base64 ? atob(item.data_base64) : ""))
            .join("");
          return Promise.resolve(
            new Response(payload, {
              headers: { "Content-Type": "application/octet-stream" },
              status: 200,
            }),
          );
        }
        const jobCancelMatch = pathname.match(
          /^\/api\/v1\/jobs\/([^/]+)\/cancel$/,
        );
        if (jobCancelMatch && method === "POST") {
          const jobId = decodeURIComponent(jobCancelMatch[1]);
          const body = await readJsonBody(input, init);
          const rollout = mutableJobRollouts.find(
            (record) => record.job_id === jobId,
          );
          if (!rollout) {
            return jsonResponse({ error: "job_not_found" }, 404);
          }
          const activeTargets = rollout.targets.filter((target) =>
            ["dispatching", "running"].includes(target.status),
          );
          const queuedTargets = rollout.targets.filter(
            (target) => target.status === "queued",
          );
          for (const target of queuedTargets) {
            target.status = "canceled";
            target.message = "operator_aborted_rollout";
          }
          rollout.status = "aborted";
          rollout.pause_reason = "operator_aborted_rollout";
          rollout.completed_at = "2026-06-02T10:03:00Z";
          rollout.updated_at = "2026-06-02T10:03:00Z";
          const canceledJob = (
            jobsFixture as Array<Record<string, unknown>>
          ).find((job) => job.id === jobId);
          if (canceledJob) {
            canceledJob.status = "canceled";
            canceledJob.completed_at = "2026-06-02T10:03:00Z";
          }
          persistJobRollouts();
          requests.jobRolloutActions.push({
            action: "abort",
            body,
            job_id: jobId,
          });
          return jsonResponse({
            cancel_acks: activeTargets.map((target) => ({
              accepted: true,
              acked: true,
              applied: true,
              client_id: target.client_id,
              message: "cancellation applied",
            })),
            job_id: jobId,
            pending_canceled: queuedTargets.length,
            requested_targets: activeTargets.length + queuedTargets.length,
            status: "canceled",
          });
        }
        const jobMatch = pathname.match(/^\/api\/v1\/jobs\/([^/]+)$/);
        if (jobMatch && method === "GET") {
          // The job behind an open terminal runs for as long as the terminal.
          const terminal = terminalSessionsFixture.find(
            (session: { job_id: string }) => session.job_id === jobMatch[1],
          );
          return jsonResponse(
            (jobsFixture as Array<{ id: string }>).find(
              (job) => job.id === jobMatch[1],
            ) ??
              (terminal
                ? {
                    actor_id:
                      (terminal as { opened_by?: string }).opened_by ??
                      "99999999-aaaa-4bbb-8ccc-000000000001",
                    command_type: "terminal_open",
                    id: jobMatch[1],
                    status: terminal.state === "open" ? "running" : "completed",
                    target_count: 1,
                  }
                : {
                    id: jobMatch[1],
                    status: "completed",
                  }),
          );
        }
        if (pathname === "/api/v1/tags/order" && method === "GET") {
          const response = structuredClone(currentTagOrderState);
          const gate = nextTagOrderGetGate;
          nextTagOrderGetGate = null;
          await gate;
          requests.tagOrderReads.push(response);
          return jsonResponse(response);
        }
        if (pathname === "/api/v1/tags/order" && method === "PUT") {
          if (tagOrderUpdateDelayMsFixture > 0) {
            await new Promise((resolve) =>
              window.setTimeout(resolve, tagOrderUpdateDelayMsFixture),
            );
          }
          const body = await readJsonBody(input, init);
          const bodyRecord =
            body && typeof body === "object" && !Array.isArray(body)
              ? (body as Record<string, unknown>)
              : null;
          const allowedKeys = new Set([
            "namespace_natural_sort_enabled",
            "ordered_tags",
          ]);
          if (
            !bodyRecord ||
            Object.keys(bodyRecord).some((key) => !allowedKeys.has(key)) ||
            Object.keys(bodyRecord).length !== allowedKeys.size ||
            typeof bodyRecord.namespace_natural_sort_enabled !== "boolean" ||
            !Array.isArray(bodyRecord.ordered_tags) ||
            bodyRecord.ordered_tags.some((name) => typeof name !== "string") ||
            new Set(bodyRecord.ordered_tags).size !==
              bodyRecord.ordered_tags.length ||
            bodyRecord.ordered_tags.some(
              (name) =>
                typeof name === "string" &&
                !currentTagOrderState.tags.some((tag) => tag.name === name),
            )
          ) {
            return jsonResponse({ error: "invalid_tag_order_request" }, 400);
          }
          requests.tagOrderUpdates.push(body);
          if (tagOrderUpdateFailureFixture) {
            return jsonResponse({ error: "tag_order_update_failed" }, 503);
          }
          const request = bodyRecord as {
            namespace_natural_sort_enabled: boolean;
            ordered_tags: string[];
          };
          const tagByName = new Map(
            currentTagOrderState.tags.map((tag) => [tag.name, tag]),
          );
          currentTagOrderState = {
            namespace_natural_sort_enabled:
              request.namespace_natural_sort_enabled,
            tags: request.ordered_tags.flatMap((name, displayOrder) => {
              const tag = tagByName.get(name);
              return tag ? [{ ...tag, display_order: displayOrder }] : [];
            }),
          };
          return jsonResponse(currentTagOrderState);
        }
        if (pathname === "/api/v1/tags") {
          return jsonResponse(tagsFixture);
        }
        const tagDeleteMatch = pathname.match(/^\/api\/v1\/tags\/([^/]+)$/);
        if (tagDeleteMatch && method === "DELETE") {
          const body = await readJsonBody(input, init);
          const tagName = decodeURIComponent(tagDeleteMatch[1]);
          requests.tagDeletes.push({ body, tag: tagName });
          const confirmed = Boolean(
            (body as { confirmed?: boolean } | null)?.confirmed,
          );
          const matchedTag = tagsFixture.find((tag) => tag.name === tagName);
          const affected =
            matchedTag?.clients ??
            visibleAgents().filter((agent) => agent.tags.includes(tagName));
          return jsonResponse({
            action: "delete",
            affected,
            changed_count: confirmed ? affected.length : 0,
            confirmation_required: !confirmed,
            preview_hash:
              (body as { preview_hash?: string | null } | null)?.preview_hash ??
              "6".repeat(64),
            schedule_impacts: bulkTagScheduleImpactsFixture,
            skipped_count: 0,
            tag: tagName,
            target_count: affected.length,
          });
        }
        if (pathname === "/api/v1/tags/bulk" && method === "POST") {
          if (bulkTagMutationDelayMsFixture > 0) {
            await new Promise((resolve) =>
              window.setTimeout(resolve, bulkTagMutationDelayMsFixture),
            );
          }
          const body = await readJsonBody(input, init);
          requests.bulkTagMutations.push(body);
          const request = body as {
            action?: "add" | "remove";
            confirmed?: boolean;
            preview_hash?: string | null;
            tag?: string;
            target_client_ids?: string[];
          };
          const previewHash = "7".repeat(64);
          if (request.confirmed && request.preview_hash !== previewHash) {
            return jsonResponse(
              { error: "tag_mutation_preview_hash_required" },
              409,
            );
          }
          const targetIds = Array.isArray(request.target_client_ids)
            ? request.target_client_ids
            : [];
          const affected = visibleAgents().filter((agent) =>
            targetIds.includes(agent.id),
          );
          const changedCount = affected.filter((agent) =>
            request.action === "remove"
              ? agent.tags.includes(request.tag ?? "")
              : !agent.tags.includes(request.tag ?? ""),
          ).length;
          return jsonResponse({
            action: request.action ?? "add",
            affected,
            changed_count: changedCount,
            confirmation_required: !request.confirmed,
            preview_hash: previewHash,
            schedule_impacts: bulkTagScheduleImpactsFixture,
            skipped_count: affected.length - changedCount,
            tag: request.tag ?? "",
            target_count: affected.length,
          });
        }
        if (
          method === "POST" &&
          (pathname === "/api/v1/backups/search" ||
            pathname === "/api/v1/backups/coverage")
        ) {
          // SQL filtering, permissions and origin joins have a PostgreSQL
          // contract test. Here exercise the browser's page and scope requests.
          const {
            client_ids,
            limit = 50,
            offset = 0,
            sort,
            q = "",
          } = (await readJsonBody(input, init)) as {
            client_ids?: string[];
            q?: string;
            limit?: number;
            offset?: number;
            sort?: Array<{ id: string; desc: boolean }>;
          };
          const files = new Map(artifactsFixture.map((file) => [file.id, file]));
          const linked = new Set<string>();
          const pairs = backupsFixture.map((backup) => {
            const file = files.get(backup.artifact_id ?? "");
            const artifact = file?.client_id === backup.client_id ? file : null;
            if (artifact) linked.add(artifact.id);
            const target_status =
              backup.source_job_id && backup.status === "requested_metadata_only"
                ? (jobsFixture.find((job) => job.id === backup.source_job_id)?.status ??
                  null)
                : null;
            return { backup, artifact, target_status };
          });
          const inventory = [
            ...pairs,
            ...artifactsFixture
              .filter((file) => !linked.has(file.id))
              .map((artifact) => ({ backup: null, artifact, target_status: null })),
          ]
            .map((pair) => {
              const { backup, artifact, target_status: status } = pair;
              const state = !backup
                ? "file_only"
                : backup.status === "artifact_metadata_recorded"
                  ? artifact?.content_available && artifact.status === "active"
                    ? "ready"
                    : "file_missing"
                  : backup.status === "execution_failed"
                    ? "failed"
                    : backup.status === "execution_canceled"
                      ? "stopped"
                      : backup.artifact_pruned_at
                        ? "cleaned_up"
                        : status === "queued" || status === "running"
                          ? "running"
                          : status === "canceled" || status === "skipped"
                            ? "stopped"
                            : status && status !== "completed"
                              ? "failed"
                              : "no_file";
              const server = backup?.client_id ?? artifact!.client_id;
              const name = visibleAgents().find(
                (agent) => agent.id === server,
              )?.display_name;
              const origin = backup?.source_schedule_id
                ? (backupPoliciesFixture.find(
                    (plan) => plan.schedule_id === backup.source_schedule_id,
                  )?.name ?? "Scheduled")
                : "By hand";
              const contents = [
                ...(backup?.paths ?? []),
                backup?.include_config ? "Agent settings" : "",
              ].join(" ");
              const made = Date.parse(
                backup?.artifact_output_at ??
                  backup?.created_at ??
                  artifact!.created_at,
              );
              const text = [
                name,
                server,
                origin,
                contents,
                state,
                backup?.id,
                backup?.source_job_id,
                backup?.source_schedule_id,
                backup?.note,
                artifact?.id,
                artifact?.object_key,
                artifact?.sha256_hex,
              ]
                .join(" ")
                .toLowerCase();
              return {
                pair,
                text,
                state,
                server,
                origin,
                contents,
                made,
                size: artifact?.size_bytes ?? 0,
              };
            })
            .filter((row) => !client_ids || client_ids.includes(row.server));
          if (pathname.endsWith("/coverage")) {
            return jsonResponse(
              (client_ids ?? []).flatMap((id) => {
                const own = inventory.filter(
                  (row) => row.server === id && row.pair.backup,
                );
                const latest = own.sort(
                  (a, b) =>
                    Date.parse(b.pair.backup!.created_at) -
                    Date.parse(a.pair.backup!.created_at),
                )[0];
                const usable = own
                  .filter((row) => row.state === "ready")
                  .sort((a, b) => b.made - a.made)[0];
                return [...new Set([latest, usable])].flatMap((row) =>
                  row ? [row.pair] : [],
                );
              }),
            );
          }
          const question = q.match(/state\s*(?:=\s*(\w+)|in\s*\[([^\]]+)\])/);
          const states = (question?.[1] ?? question?.[2])?.split(/,\s*/);
          const term = q
            .replace(question?.[0] ?? "", "")
            .replace(/\s*&&\s*\(\s*\)\s*$/, "")
            .trim()
            .replace(/^\(|\)$/g, "")
            .trim()
            .replace(/^"|"$/g, "")
            .toLowerCase();
          const found = inventory.filter(
            (row) =>
              (!states || states.includes(row.state)) &&
              (!term || row.text.includes(term)),
          );
          const order = sort?.[0];
          const key =
            order?.id === "server" ||
            order?.id === "state" ||
            order?.id === "size" ||
            order?.id === "origin" ||
            order?.id === "contents"
              ? order.id
              : "made";
          found.sort(
            (a, b) =>
              (order?.desc === false ? 1 : -1) *
              (a[key] === b[key] ? 0 : a[key] < b[key] ? -1 : 1),
          );
          return jsonResponse({
            fields: [],
            total: found.length,
            rows: found.slice(offset, offset + limit).map((row) => row.pair),
            summary: found.length
              ? {
                  total: inventory.length,
                  failed: inventory.filter((row) => row.state === "failed").length,
                  stopped: inventory.filter((row) => row.state === "stopped").length,
                  missing: inventory.filter(
                    (row) => row.state === "no_file" || row.state === "file_missing",
                  ).length,
                  stored_bytes: inventory.reduce(
                    (total, row) =>
                      total + (row.pair.artifact?.content_available ? row.size : 0),
                    0,
                  ),
                }
              : null,
          });
        }
        if (pathname === "/api/v1/backups" && method === "GET") {
          return jsonResponse(backupsFixture);
        }
        function definitionPage<T>(records: T[], id: (item: T) => string) {
          const params = new URL(url, window.location.href).searchParams;
          const after = params.get("after_id");
          const offset = Number(params.get("offset") ?? 0);
          const limit = Number(params.get("limit") ?? 100);
          const ordered =
            (params.get("sort") === "id" || params.get("active_only")==="true")
              ? records
                  .filter((row) => !after || id(row) > after)
                  .sort((a, b) => id(a).localeCompare(id(b)))
              : records;
          return ordered.slice(offset, offset + limit);
        }
        if (pathname === "/api/v1/schedules" && method === "GET") {
          return jsonResponse(definitionPage(
            currentSchedules.filter((schedule) => !schedule.deleted_at),
            (schedule) => String(schedule.id),
          ));
        }
        if (
          pathname === "/api/v1/schedules/preview-event-template" &&
          method === "POST"
        ) {
          const body = (await readJsonBody(input, init)) as {
            event_argv_template?: string[] | null;
            event_expression?: string;
          };
          requests.scheduleEventPreviews.push(body);
          const templateArgv = body.event_argv_template ?? ["/bin/true"];
          const expression = body.event_expression?.toLowerCase() ?? "";
          const eventKinds = [
            ...(expression.includes("alert.triggered")
              ? ["alert.triggered"]
              : []),
            ...(expression.includes("alert.resolved")
              ? ["alert.resolved"]
              : []),
          ];
          const previews = await Promise.all(eventKinds.map(async (eventKind) => {
            const contextValues: Record<string, string> = {
              "alert.category": "traffic",
              "alert.id": "fixture-alert-episode-01",
              "alert.resolution_reason": "condition_recovered",
              "alert.severity": "warning",
              "alert.title": "Traffic policy threshold reached",
              "alert.trigger_generation": "3",
              "event.id": `alert-event-fixture-${eventKind.split(".")[1]}-01`,
              "event.kind": eventKind,
              "policy.name": "Edge traffic policy",
              "policy_rule.name": "80% quota sustained",
            };
            const renderedArgv = templateArgv.map((value) =>
              value.replace(/\{([a-z0-9_.]+)\}/gi, (_match, path: string) =>
                Object.prototype.hasOwnProperty.call(contextValues, path)
                  ? contextValues[path]
                  : `{${path}}`,
              ),
            );
            return {
              context: {
                alert_category: "traffic",
                alert_severity: "warning",
                alert_title: "Traffic policy threshold reached",
                event_kind: eventKind,
                policy_name: "Edge traffic policy",
                policy_rule_name: "80% quota sustained",
              },
              elements: templateArgv.map((template, index) => ({
                error_code: null,
                error_message: null,
                index,
                rendered: renderedArgv[index],
                template,
              })),
              rendered_argv: renderedArgv,
              rendered_hash: await sha256HexForText(JSON.stringify({
                type: "shell", argv: renderedArgv, pty: false,
              })),
            };
          }));
          return jsonResponse({
            previews,
            template_argv: templateArgv,
            template_hash: await sha256HexForText(JSON.stringify(templateArgv)),
            uses_default_noop: body.event_argv_template == null,
          });
        }
        if (pathname === "/api/v1/schedules" && method === "POST") {
          const body = await readJsonBody(input, init);
          requests.schedules.push(body);
          const request = body as {
            catch_up_limit?: number | null;
            catch_up_policy?: string | null;
            cron_expr?: string | null;
            enabled?: boolean;
            event_argv_template?: string[] | null;
            event_expression?: string | null;
            max_failures?: number;
            name?: string;
            operation?: Record<string, unknown> | null;
            retry_delay_secs?: number | null;
            run_on?: "triggered_only" | "all_at_once";
            selector_expression?: string;
            target_client_ids?: string[];
            timezone?: string | null;
            trigger_kind?: "cron" | "event";
          };
          const triggerKind = request.trigger_kind ?? "cron";
          if (triggerKind === "event" && !await verifyEventSchedulePrivilege(body as Record<string, unknown>, null)) {
            return jsonResponse({ error: "privilege_verification_failed" }, 403);
          }
          const cronExpr =
            triggerKind === "cron" ? (request.cron_expr ?? "0 * * * *") : null;
          const schedule = normalizeScheduleRecord({
            trigger_kind: triggerKind,
            run_on: request.run_on,
            catch_up_limit:
              triggerKind === "cron" ? (request.catch_up_limit ?? 1) : null,
            catch_up_policy:
              triggerKind === "cron"
                ? (request.catch_up_policy ?? "run_once")
                : null,
            command_type:
              triggerKind === "event"
                ? "shell"
                : commandTypeForOperation(request.operation) ?? "shell_argv",
            created_at: "2026-06-02T10:04:00Z",
            cron_expr: cronExpr,
            event_argv_template: request.event_argv_template ?? null,
            event_expression: request.event_expression ?? null,
            deferred_until: null,
            deleted_at: null,
            enabled: request.enabled ?? true,
            failure_count: 0,
            id: "52525252-6161-4717-8abc-defdefdefdef",
            last_error: null,
            last_run_at: null,
            max_failures: request.max_failures ?? -1,
            max_timeout_secs: (body as Record<string, unknown>).max_timeout_secs ?? null,
            name: request.name ?? "scheduled-job",
            next_run_at: triggerKind === "cron" ? "2026-06-02T11:04:00Z" : null,
            next_runs:
              triggerKind === "cron"
                ? [
                    "2026-06-02T11:04:00Z",
                    "2026-06-02T12:04:00Z",
                    "2026-06-02T13:04:00Z",
                    "2026-06-02T14:04:00Z",
                    "2026-06-02T15:04:00Z",
                  ]
                : [],
            operation:
              triggerKind === "event"
                ? null
                : (request.operation ?? {
                    argv: ["uptime"],
                    pty: false,
                    type: "shell",
                  }),
            operation_payload_hash: triggerKind === "event"
              ? await sha256HexForText(JSON.stringify(request.event_argv_template ?? ["/bin/true"]))
              : undefined,
            retry_delay_secs:
              triggerKind === "cron" ? (request.retry_delay_secs ?? 300) : null,
            selector_expression: request.selector_expression ?? "id:*",
            target_client_ids:
              request.target_client_ids ??
              scheduleTargetIdsFromSelector(
                request.selector_expression ?? "id:*",
              ),
            timezone:
              triggerKind === "cron" ? (request.timezone ?? "UTC") : null,
            updated_at: "2026-06-02T10:04:00Z",
          });
          currentSchedules.push(schedule);
          return jsonResponse(schedule);
        }
        if (
          pathname === "/api/v1/schedules/update-targets" &&
          method === "POST"
        ) {
          const body = await readJsonBody(input, init);
          requests.scheduleActions.push({ body, method, path: pathname });
          const items =
            (
              body as {
                items?: Array<{
                  expected_definition_revision: number;
                  schedule_id: string;
                }>;
              }
            ).items ?? [];
          const outcomes = items.map((item) => {
            const schedule = findSchedule(item.schedule_id);
            if (!schedule) {
              return {
                error_code: "schedule_not_found",
                schedule_id: item.schedule_id,
                status: "rejected",
              };
            }
            if (
              Number(schedule.definition_revision) !==
              item.expected_definition_revision
            ) {
              return {
                error_code: "schedule_snapshot_stale",
                schedule_id: item.schedule_id,
                status: "rejected",
              };
            }
            schedule.target_client_ids = scheduleTargetIdsFromSelector(
              schedule.selector_expression,
            );
            schedule.definition_revision =
              Number(schedule.definition_revision) + 1;
            if (schedule.trigger_kind === "event") {
              schedule.event_armed_at = "2026-06-02T10:06:30Z";
            }
            schedule.updated_at = "2026-06-02T10:06:30Z";
            return {
              schedule,
              schedule_id: item.schedule_id,
              status: "updated",
            };
          });
          return jsonResponse({ outcomes });
        }
        const scheduleMatch = pathname.match(/^\/api\/v1\/schedules\/([^/]+)$/);
        if (scheduleMatch && method === "PUT") {
          const body = await readJsonBody(input, init);
          requests.scheduleActions.push({ body, method, path: pathname });
          const schedule = findSchedule(scheduleMatch[1]);
          if (!schedule) {
            return jsonResponse({ error: "schedule_not_found" }, 404);
          }
          const request = body as {
            catch_up_limit?: number | null;
            catch_up_policy?: string | null;
            cron_expr?: string | null;
            enabled?: boolean;
            event_argv_template?: string[] | null;
            event_expression?: string | null;
            max_failures?: number;
            name?: string;
            operation?: Record<string, unknown> | null;
            retry_delay_secs?: number | null;
            run_on?: "triggered_only" | "all_at_once";
            selector_expression?: string;
            target_client_ids?: string[];
            timezone?: string | null;
            trigger_kind?: "cron" | "event";
          };
          const triggerKind = request.trigger_kind ?? schedule.trigger_kind;
          if (triggerKind === "event" && !await verifyEventSchedulePrivilege(body as Record<string, unknown>, scheduleMatch[1])) {
            return jsonResponse({ error: "privilege_verification_failed" }, 403);
          }
          const runOn =
            request.run_on ??
            (triggerKind === schedule.trigger_kind
              ? schedule.run_on
              : triggerKind === "event"
                ? "triggered_only"
                : "all_at_once");
          Object.assign(schedule, {
            trigger_kind: triggerKind,
            run_on: runOn,
            definition_revision: Number(schedule.definition_revision) + 1,
            catch_up_limit:
              triggerKind === "event"
                ? null
                : "catch_up_limit" in request
                  ? request.catch_up_limit
                  : schedule.catch_up_limit,
            catch_up_policy:
              triggerKind === "event"
                ? null
                : "catch_up_policy" in request
                  ? request.catch_up_policy
                  : schedule.catch_up_policy,
            command_type:
              triggerKind === "event"
                ? "shell"
                : (commandTypeForOperation(request.operation) ??
                  schedule.command_type),
            cron_expr:
              triggerKind === "event"
                ? null
                : "cron_expr" in request
                  ? request.cron_expr
                  : schedule.cron_expr,
            event_argv_template:
              triggerKind === "event"
                ? "event_argv_template" in request
                  ? request.event_argv_template
                  : schedule.event_argv_template
                : null,
            event_expression:
              triggerKind === "event"
                ? "event_expression" in request
                  ? request.event_expression
                  : schedule.event_expression
                : null,
            event_armed_at:
              triggerKind === "event" ? "2026-06-02T10:05:00Z" : null,
            enabled: request.enabled ?? schedule.enabled,
            max_failures: request.max_failures ?? schedule.max_failures,
            max_timeout_secs: (body as Record<string, unknown>).max_timeout_secs ?? null,
            name: request.name ?? schedule.name,
            operation:
              triggerKind === "event"
                ? null
                : "operation" in request
                  ? request.operation
                  : schedule.operation,
            operation_payload_hash: triggerKind === "event"
              ? await sha256HexForText(JSON.stringify(request.event_argv_template ?? ["/bin/true"]))
              : undefined,
            retry_delay_secs:
              triggerKind === "event"
                ? null
                : "retry_delay_secs" in request
                  ? request.retry_delay_secs
                  : schedule.retry_delay_secs,
            selector_expression:
              request.selector_expression ?? schedule.selector_expression,
            target_client_ids:
              request.target_client_ids ?? schedule.target_client_ids,
            timezone:
              triggerKind === "event"
                ? null
                : "timezone" in request
                  ? request.timezone
                  : schedule.timezone,
            updated_at: "2026-06-02T10:05:00Z",
          });
          return jsonResponse(schedule);
        }
        if (scheduleMatch && method === "DELETE") {
          const body = await readJsonBody(input, init);
          requests.scheduleActions.push({ body, method, path: pathname });
          const schedule = findSchedule(scheduleMatch[1]);
          if (!schedule) {
            return jsonResponse({ error: "schedule_not_found" }, 404);
          }
          schedule.deleted_at = "2026-06-02T10:08:00Z";
          schedule.enabled = false;
          schedule.definition_revision =
            Number(schedule.definition_revision) + 1;
          schedule.updated_at = "2026-06-02T10:08:00Z";
          return jsonResponse(schedule);
        }
        const scheduleTargetsMatch = pathname.match(
          /^\/api\/v1\/schedules\/([^/]+)\/targets$/,
        );
        if (scheduleTargetsMatch && method === "POST") {
          const body = await readJsonBody(input, init);
          requests.scheduleActions.push({ body, method, path: pathname });
          const schedule = findSchedule(scheduleTargetsMatch[1]);
          if (!schedule) {
            return jsonResponse({ error: "schedule_not_found" }, 404);
          }
          schedule.target_client_ids = scheduleTargetIdsFromSelector(
            schedule.selector_expression,
          );
          schedule.definition_revision =
            Number(schedule.definition_revision) + 1;
          if (schedule.trigger_kind === "event") {
            schedule.event_armed_at = "2026-06-02T10:06:30Z";
          }
          schedule.updated_at = "2026-06-02T10:06:30Z";
          return jsonResponse(schedule);
        }
        const scheduleActionMatch = pathname.match(
          /^\/api\/v1\/schedules\/([^/]+)\/(enable|disable|defer|apply-now)$/,
        );
        if (scheduleActionMatch && method === "POST") {
          const body = await readJsonBody(input, init);
          const [, encodedScheduleId, action] = scheduleActionMatch;
          requests.scheduleActions.push({ body, method, path: pathname });
          const schedule = findSchedule(encodedScheduleId);
          if (!schedule) {
            return jsonResponse({ error: "schedule_not_found" }, 404);
          }
          if (action === "enable") {
            schedule.enabled = true;
            schedule.definition_revision =
              Number(schedule.definition_revision) + 1;
            if (schedule.trigger_kind === "event") {
              schedule.event_armed_at = "2026-06-02T10:06:00Z";
            }
            schedule.updated_at = "2026-06-02T10:06:00Z";
            return jsonResponse(schedule);
          }
          if (action === "disable") {
            schedule.enabled = false;
            schedule.definition_revision =
              Number(schedule.definition_revision) + 1;
            schedule.updated_at = "2026-06-02T10:06:00Z";
            return jsonResponse(schedule);
          }
          if (action === "defer") {
            schedule.deferred_until =
              (body as { deferred_until?: string } | null)?.deferred_until ??
              "2026-06-03T12:00:00Z";
            schedule.definition_revision =
              Number(schedule.definition_revision) + 1;
            if (schedule.trigger_kind === "event") {
              schedule.event_armed_at = "2026-06-02T10:07:00Z";
            }
            schedule.updated_at = "2026-06-02T10:07:00Z";
            return jsonResponse(schedule);
          }
          {
            const fixedTargetIds = Array.isArray(schedule.target_client_ids)
              ? schedule.target_client_ids
              : scheduleTargetIdsFromSelector(schedule.selector_expression);
            const selectedTargets = visibleAgents().filter((agent) =>
              fixedTargetIds.includes(agent.id),
            );
            return jsonResponse({
              target_count: fixedTargetIds.length,
              target_counts: queuedTargetCounts(fixedTargetIds.length),
              job_id: "abababab-2323-4545-8989-cdcdcdcdcdcd",
              schedule_id: schedule.id,
              status: selectedTargets.length === 0 ? "skipped" : "running",
            });
          }
        }
        if (pathname === "/api/v1/backup-policies" && method === "GET") {
          return jsonResponse(definitionPage(backupPoliciesFixture, (plan) => plan.schedule_id));
        }
        const backupPolicyUpdateMatch = pathname.match(
          /^\/api\/v1\/backup-policies\/([^/]+)$/,
        );
        if (
          (pathname === "/api/v1/backup-policies" && method === "POST") ||
          (backupPolicyUpdateMatch && method === "PUT")
        ) {
          const body = await readJsonBody(input, init);
          if (backupPolicyUpdateMatch) {
            requests.backupPolicyUpdates.push({
              body,
              schedule_id: decodeURIComponent(backupPolicyUpdateMatch[1]),
            });
          } else {
            requests.backupPolicies.push(body);
          }
          const request = body as {
            catch_up_limit?: number;
            catch_up_policy?: string;
            cron_expr?: string;
            enabled?: boolean;
            follow_symlinks?: boolean;
            include_config?: boolean;
            keep_last?: number | null;
            max_failures?: number;
            name?: string;
            paths?: string[];
            retry_delay_secs?: number;
            retention_days?: number | null;
            rotation_generation?: string | null;
            selector_expression?: string;
            target_client_ids?: string[];
            timezone?: string;
          };
          const updatedPolicy = {
            catch_up_limit: request.catch_up_limit ?? 1,
            catch_up_policy: request.catch_up_policy ?? "skip_missed",
            created_at: "2026-06-02T10:11:00Z",
            cron_expr: request.cron_expr ?? "0 3 * * *",
            enabled: request.enabled ?? true,
            failure_count: 0,
            follow_symlinks: request.follow_symlinks ?? false,
            include_config: request.include_config ?? true,
            keep_last: request.keep_last ?? 7,
            cadence_error: null,
            last_error: null,
            last_run_at: null,
            max_failures: request.max_failures ?? -1,
            name: request.name ?? "backup-policy",
            next_run_at: "2026-06-03T03:00:00Z",
            next_runs: ["2026-06-03T03:00:00Z"],
            paths: request.paths ?? [],
            retry_delay_secs: request.retry_delay_secs ?? 300,
            retention_days: request.retention_days ?? 30,
            rotation_generation: request.rotation_generation ?? null,
            schedule_id:
              backupPolicyUpdateMatch?.[1] ??
              "62626262-6161-4717-8abc-defdefdefdef",
            selector_expression: request.selector_expression ?? "id:*",
            target_client_ids: request.target_client_ids ?? [],
            timezone: request.timezone ?? "UTC",
            updated_at: "2026-06-02T10:11:00Z",
          } as BackupPolicyRecord;
          if (backupPolicyUpdateMatch) {
            const updatedIndex = backupPoliciesFixture.findIndex(
              (policy) => policy.schedule_id === updatedPolicy.schedule_id,
            );
            if (updatedIndex >= 0) {
              backupPoliciesFixture.splice(updatedIndex, 1, updatedPolicy);
            } else {
              backupPoliciesFixture.push(updatedPolicy);
            }
          }
          return jsonResponse(updatedPolicy);
        }
        if (pathname === "/api/v1/backup-policies/prune" && method === "POST") {
          const body = await readJsonBody(input, init);
          requests.backupPolicyPrunes.push(body);
          const request = body as {
            confirmed?: boolean;
            dry_run?: boolean;
            metadata_only?: boolean | null;
            preview_hash?: string | null;
            schedule_id?: string | null;
          } | null;
          const dryRun = Boolean(request?.dry_run);
          const metadataOnly = request?.metadata_only ?? false;
          return jsonResponse({
            dry_run: dryRun,
            metadata_only_requested: request?.metadata_only ?? null,
            preview_hash:
              request?.preview_hash ??
              "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            policies: [
              {
                cutoff_unix: 1780000000,
                enabled: true,
                keep_last: 7,
                matched_rows: 3,
                metadata_only: metadataOnly,
                name: "nightly-system",
                object_delete_attempted: !dryRun && !metadataOnly,
                object_delete_errors: [],
                object_keys: metadataOnly ? [] : ["backups/agent-sfo-01/a.tar"],
                pruned_rows: dryRun ? 0 : 3,
                retention_days: 30,
                schedule_id:
                  request?.schedule_id ??
                  "62626262-6161-4717-8abc-defdefdefdef",
                status: "ok",
              },
            ],
          });
        }
        if (pathname === "/api/v1/backup-artifacts" && method === "GET") {
          return jsonResponse(artifactsFixture);
        }
        const backupArtifactHandoffMatch = pathname.match(
          /^\/api\/v1\/backups\/([^/]+)\/artifact-handoff$/,
        );
        if (backupArtifactHandoffMatch && method === "POST") {
          const body = (await readJsonBody(input, init)) as {
            job_id?: string | null;
          };
          requests.backupArtifactHandoffs.push(body);
          const backup = backupsFixture.find(
            (row) => row.id === backupArtifactHandoffMatch[1],
          );
          const artifact = {
            client_id: backup?.client_id ?? "agent-sfo-01",
            created_at: new Date().toISOString(),
            id: "dddddddd-eeee-4fff-8000-111111111111",
            object_key: `backups/agent-sfo-01/${backupArtifactHandoffMatch[1]}.tar`,
            sha256_hex: "1".repeat(64),
            size_bytes: 321,
            status: "active",
            content_available: true,
          };
          if (backup) {
            artifactsFixture.push(artifact);
            Object.assign(backup, {
              status: "artifact_metadata_recorded",
              artifact_id: artifact.id,
              artifact_output_job_id: body.job_id ?? backup.source_job_id,
              artifact_output_at: backup.created_at,
              artifact_pruned_at: null,
            });
          }
          return jsonResponse({
            artifact,
            source: "retained_job_outputs",
            source_chunk_count: 2,
            source_job_id: body.job_id ?? "99999999-2222-4333-8444-555555555555",
          });
        }
        if (pathname === "/api/v1/restore-plans" && method === "GET") {
          return jsonResponse(definitionPage(restorePlansFixture,(row)=>row.id));
        }
        if (pathname === "/api/v1/migration-links" && method === "GET") {
          return jsonResponse(definitionPage(migrationLinksFixture,(row)=>row.id));
        }
        if (
          pathname === "/api/v1/network/resolve-hostname" &&
          method === "POST"
        ) {
          const body = asFixtureRecord(await readJsonBody(input, init)) ?? {};
          return jsonResponse({
            candidates: body.mode === "custom_adapter" && body.hostname === "localhost" ? [
              { address: "127.0.0.1", family: "ipv4" },
              { address: "::1", family: "ipv6" },
            ] : [
              { address: "10.20.0.21", family: "ipv4" },
              { address: "2001:db8:20::21", family: "ipv6" },
            ],
            hostname: String(body.hostname ?? "app.internal"),
          });
        }
        if (pathname === "/api/v1/port-forward-rules" && method === "GET") {
          return jsonResponse(
            mutablePortForwardRules.filter(
              (rule) => !(rule.deleted_at && rule.removal_confirmed_at),
            ),
          );
        }
        if (pathname === "/api/v1/port-forward-rules" && method === "POST") {
          const body = asFixtureRecord(await readJsonBody(input, init)) ?? {};
          requests.portForwardRules.push({ action: "create", body });
          const enabled = body.enabled !== false;
          const rule = {
            ...body,
            mode: body.mode ?? "dnat",
            address_family: body.mode === "custom_adapter" ? null : body.mode === "redirect" ? body.address_family ?? "ipv4" : String(body.target_ip).includes(":") ? "ipv6" : "ipv4",
            adapter_definition_name: mutableNetworkAdapterDefinitions.find((definition) => definition.id === body.adapter_definition_id)?.name ?? null,
            agent_desired_hash: null,
            created_at: "2026-06-02T10:10:00Z",
            deleted_at: null,
            desired_hash: enabled ? "f".repeat(64) : null,
            desired_status: enabled ? "enabled" : "disabled",
            enabled,
            forgotten_at: null,
            forwarding_enabled: null,
            id: `4f000000-0000-4000-8000-${String(mutablePortForwardRules.length + 10).padStart(12, "0")}`,
            nat_matches: body.mode === "custom_adapter" ? null : 0,
            nft_version: null,
            observed_hash: null,
            removal_confirmed_at: null,
            revision: 1,
            runtime_error: null,
            runtime_error_code: null,
            runtime_observed_unix: null,
            runtime_status: enabled ? "pending" : "disabled",
            updated_at: "2026-06-02T10:10:00Z",
          };
          mutablePortForwardRules = [rule, ...mutablePortForwardRules];
          return jsonResponse(
            {
              rule,
              sync: {
                error: null,
                job_id: enabled ? "4f100000-0000-4000-8000-000000000001" : null,
                status: enabled ? "queued" : "saved_disabled",
              },
            },
            201,
          );
        }
        if (
          pathname === "/api/v1/port-forward-rules/bulk" &&
          method === "POST"
        ) {
          const body = asFixtureRecord(await readJsonBody(input, init)) ?? {};
          requests.portForwardRules.push({ action: "bulk", body });
          const action = String(body.action ?? "reapply");
          const selected = new Set(
            Array.isArray(body.items)
              ? body.items.map((item) =>
                  String(asFixtureRecord(item)?.id ?? ""),
                )
              : [],
          );
          const affectedClients = new Set<string>();
          const immediateRetiredClients = new Set<string>();
          mutablePortForwardRules = mutablePortForwardRules.flatMap((rule) => {
            if (!selected.has(rule.id)) return [rule];
            const retireImmediately =
              action === "delete" &&
              !rule.enabled &&
              rule.revision === 1 &&
              !rule.deleted_at;
            if (retireImmediately) {
              immediateRetiredClients.add(rule.client_id);
            } else {
              affectedClients.add(rule.client_id);
            }
            if (action === "reapply") return [rule];
            const next = {
              ...rule,
              desired_status:
                action === "delete"
                  ? "removal_pending"
                  : action === "enable"
                    ? "enabled"
                    : "disabled",
              enabled: action === "enable",
              revision: rule.revision + 1,
              runtime_status:
                action === "delete" ? "removal_pending" : "pending",
              updated_at: "2026-06-02T10:11:00Z",
              ...(action === "delete"
                ? {
                    deleted_at: "2026-06-02T10:11:00Z",
                    removal_confirmed_at: retireImmediately
                      ? "2026-06-02T10:11:00Z"
                      : null,
                  }
                : {}),
            };
            return [next];
          });
          return jsonResponse({
            rules: mutablePortForwardRules.filter((rule) =>
              selected.has(rule.id),
            ),
            sync: [
              ...[...affectedClients].map((clientId, index) => ({
                client_id: clientId,
                sync: {
                  error: null,
                  job_id: `4f100000-0000-4000-8000-${String(index + 20).padStart(12, "0")}`,
                  status: "queued",
                },
              })),
              ...[...immediateRetiredClients]
                .filter((clientId) => !affectedClients.has(clientId))
                .map((clientId) => ({
                  client_id: clientId,
                  sync: {
                    error: null,
                    job_id: null,
                    status: "retired_disabled_draft",
                  },
                })),
            ],
          });
        }
        const portForwardRuleMatch = pathname.match(
          /^\/api\/v1\/port-forward-rules\/([^/]+)(?:\/([^/]+))?$/,
        );
        if (portForwardRuleMatch && (method === "PUT" || method === "POST")) {
          const ruleId = decodeURIComponent(portForwardRuleMatch[1]);
          const operation = portForwardRuleMatch[2] ?? "update";
          const body = asFixtureRecord(await readJsonBody(input, init)) ?? {};
          requests.portForwardRules.push({
            action: operation,
            body,
            rule_id: ruleId,
          });
          const index = mutablePortForwardRules.findIndex(
            (rule) => rule.id === ruleId,
          );
          if (index < 0)
            return jsonResponse({ code: "port_forward_rule_not_found" }, 404);
          const current = mutablePortForwardRules[index];
          if (Number(body.expected_revision) !== current.revision) {
            return jsonResponse(
              { code: "port_forward_rule_snapshot_stale" },
              409,
            );
          }
          const retireImmediately =
            operation === "delete" &&
            !current.enabled &&
            current.revision === 1 &&
            !current.deleted_at;
          const enabled =
            operation === "enable"
              ? true
              : operation === "disable" || operation === "delete"
                ? false
                : Boolean(body.enabled ?? current.enabled);
          const next = {
            ...current,
            ...(operation === "update" ? body : {}),
            desired_status:
              operation === "delete"
                ? "removal_pending"
                : enabled
                  ? "enabled"
                  : "disabled",
            enabled,
            revision:
              operation === "reapply" ? current.revision : current.revision + 1,
            runtime_status:
              operation === "delete"
                ? "removal_pending"
                : operation === "reapply"
                  ? current.runtime_status
                  : "pending",
            updated_at: "2026-06-02T10:12:00Z",
            ...(operation === "delete"
              ? {
                  deleted_at: "2026-06-02T10:12:00Z",
                  removal_confirmed_at: retireImmediately
                    ? "2026-06-02T10:12:00Z"
                    : null,
                }
              : {}),
            ...(operation === "forget"
              ? { forgotten_at: "2026-06-02T10:12:00Z" }
              : {}),
          };
          if (operation === "forget") {
            mutablePortForwardRules.splice(index, 1);
          } else {
            mutablePortForwardRules[index] = next;
          }
          return jsonResponse({
            rule: next,
            sync: {
              error: null,
              job_id:
                operation === "forget" || retireImmediately
                  ? null
                  : "4f100000-0000-4000-8000-000000000002",
              status:
                operation === "forget"
                  ? "forgotten_without_host_cleanup"
                  : retireImmediately
                    ? "retired_disabled_draft"
                    : "queued",
            },
          });
        }
        if (pathname === "/api/v1/tunnel-plans" && method === "GET") {
          return jsonResponse(visibleTunnelPlans());
        }
        if (
          pathname === "/api/v1/tunnel-plans/evidence/clear" &&
          method === "POST"
        ) {
          const body = (await readJsonBody(input, init)) as {
            confirmed?: boolean;
            targets?: Array<{
              expected_revision?: number;
              plan_id?: string;
            }>;
          };
          requests.tunnelPlanEvidenceClears.push(body);
          const targets = body.targets ?? [];
          const results = targets.map((target, index) => {
            const plan = tunnelPlansFixture.find(
              (record) => record.id === target.plan_id,
            );
            return {
              cleared_observation_count: index + 2,
              name: plan?.name ?? "Unknown plan",
              plan_id: target.plan_id,
              reviewed_revision: target.expected_revision,
            };
          });
          return jsonResponse({
            cleared_observation_count: results.reduce(
              (count, result) => count + result.cleared_observation_count,
              0,
            ),
            plan_count: targets.length,
            results,
          });
        }
        const tunnelPlanUpdateMatch = pathname.match(
          /^\/api\/v1\/tunnel-plans\/([^/]+)$/,
        );
        if (tunnelPlanUpdateMatch && method === "PUT") {
          const planId = decodeURIComponent(tunnelPlanUpdateMatch[1]);
          const body = (await readJsonBody(input, init)) as Record<
            string,
            unknown
          >;
          requests.tunnelPlans.push(body);
          const plan = tunnelPlansFixture.find(
            (record) => record.id === planId,
          );
          if (!plan) {
            return jsonResponse(
              { error: "tunnel_plan_not_found", status: 404 },
              404,
            );
          }
          if (body.expected_revision !== plan.revision) {
            return jsonResponse(
              { error: "tunnel_plan_snapshot_stale", status: 409 },
              409,
            );
          }
          const {
            confirmed: _confirmed,
            enabled,
            expected_revision: _expectedRevision,
            ...planInput
          } = body;
          const mutablePlan = plan as unknown as Record<string, unknown>;
          mutablePlan.enabled = enabled ?? false;
          mutablePlan.connection_assessment = "automatic";
          mutablePlan.connection_assessment_note = null;
          mutablePlan.connection_assessed_at = null;
          mutablePlan.connection_assessed_by = null;
          mutablePlan.input = planInput;
          mutablePlan.kind = planInput.kind;
          mutablePlan.left_client_id = planInput.left_client_id;
          mutablePlan.name = planInput.name;
          mutablePlan.plan = {
            ...planInput,
            conflicts: [],
            left_tunnel_address:
              (planInput.ipv4_tunnel as { left?: string } | undefined)?.left ??
              (planInput.ipv6_tunnel as { left?: string } | undefined)?.left,
            recommended_ospf_cost: plan.recommended_ospf_cost,
            right_tunnel_address:
              (planInput.ipv4_tunnel as { right?: string } | undefined)
                ?.right ??
              (planInput.ipv6_tunnel as { right?: string } | undefined)?.right,
            tunnel_prefix_len:
              (planInput.ipv4_tunnel as { prefix_len?: number } | undefined)
                ?.prefix_len ??
              (planInput.ipv6_tunnel as { prefix_len?: number } | undefined)
                ?.prefix_len,
          };
          mutablePlan.revision = plan.revision + 1;
          mutablePlan.right_client_id = planInput.right_client_id;
          mutablePlan.updated_at = "2026-06-02T10:08:00Z";
          const sync = setRuntimeTunnelConfig(
            mutablePlan,
            mutablePlan.enabled === true,
          );
          return jsonResponse({ plan: mutablePlan, sync });
        }
        if (
          pathname === "/api/v1/tunnel-plans/lifecycle" &&
          method === "POST"
        ) {
          const body = (await readJsonBody(input, init)) as {
            enabled?: boolean;
            reapply?: boolean;
            items?: Array<{
              expected_revision?: number;
              plan_id?: string;
            }>;
          };
          const enabled = body.enabled === true;
          const items = body.items ?? [];
          requests.tunnelPlanEnabledMutations.push({ enabled, items, ...(body.reapply ? { reapply: true } : {}) });
          const syncByClient = new Map<string, unknown>();
          const outcomes = items.map((item) => {
            const plan = tunnelPlansFixture.find(
              (record) => record.id === item.plan_id,
            );
            if (!plan) {
              return {
                error_code: "tunnel_plan_not_found",
                plan_id: item.plan_id,
                status: "rejected",
              };
            }
            if (item.expected_revision !== plan.revision) {
              return {
                error_code: "tunnel_plan_snapshot_stale",
                plan_id: item.plan_id,
                revision: plan.revision,
                status: "rejected",
              };
            }
            if (plan.enabled === enabled) {
              if (body.reapply) for (const dispatch of setRuntimeTunnelConfig(
                plan as unknown as Record<string, unknown>,
                enabled,
              )) {
                syncByClient.set(dispatch.client_id, dispatch);
              }
              return {
                plan_id: plan.id,
                revision: plan.revision,
                status: "unchanged",
              };
            }
            plan.enabled = enabled;
            plan.revision += 1;
            plan.connection_assessment = "automatic";
            plan.connection_assessment_note = null;
            plan.connection_assessed_at = null;
            plan.connection_assessed_by = null;
            plan.updated_at = "2026-06-02T10:08:00Z";
            for (const dispatch of setRuntimeTunnelConfig(
              plan as unknown as Record<string, unknown>,
              enabled,
            )) {
              syncByClient.set(dispatch.client_id, dispatch);
            }
            return {
              plan_id: plan.id,
              revision: plan.revision,
              status: "updated",
            };
          });
          return jsonResponse({
            outcomes,
            sync: [...syncByClient.values()],
          });
        }
        const tunnelPlanEnabledMatch = pathname.match(
          /^\/api\/v1\/tunnel-plans\/([^/]+)\/(enable|disable)$/,
        );
        if (tunnelPlanEnabledMatch && method === "POST") {
          const planId = decodeURIComponent(tunnelPlanEnabledMatch[1]);
          const enabled = tunnelPlanEnabledMatch[2] === "enable";
          const body = (await readJsonBody(input, init)) as {
            expected_revision?: number;
          };
          requests.tunnelPlanEnabledMutations.push({
            enabled,
            plan_id: planId,
          });
          const plan = tunnelPlansFixture.find(
            (record) => record.id === planId,
          );
          if (plan) {
            if (body.expected_revision !== plan.revision) {
              return jsonResponse(
                { error: "tunnel_plan_snapshot_stale", status: 409 },
                409,
              );
            }
            plan.enabled = enabled;
            plan.revision += 1;
            plan.connection_assessment = "automatic";
            plan.connection_assessment_note = null;
            plan.connection_assessed_at = null;
            plan.connection_assessed_by = null;
            plan.updated_at = "2026-06-02T10:08:00Z";
            const sync = setRuntimeTunnelConfig(
              plan as unknown as Record<string, unknown>,
              enabled,
            );
            return jsonResponse({ plan, sync });
          }
          return jsonResponse({ code: "tunnel_plan_not_found" }, 400);
        }
        const tunnelPlanAssessmentMatch = pathname.match(
          /^\/api\/v1\/tunnel-plans\/([^/]+)\/connection-assessment$/,
        );
        if (tunnelPlanAssessmentMatch && method === "PUT") {
          const planId = decodeURIComponent(tunnelPlanAssessmentMatch[1]);
          const body = (await readJsonBody(input, init)) as {
            assessment?: "automatic" | "connected" | "disconnected";
            expected_revision?: number;
            note?: string | null;
          };
          requests.tunnelPlanConnectionAssessments.push({
            body,
            plan_id: planId,
          });
          const plan = tunnelPlansFixture.find(
            (record) => record.id === planId,
          );
          if (!plan) {
            return jsonResponse({ code: "tunnel_plan_not_found" }, 404);
          }
          if (body.expected_revision !== plan.revision) {
            return jsonResponse({ code: "tunnel_plan_snapshot_stale" }, 409);
          }
          plan.revision += 1;
          plan.connection_assessment = body.assessment ?? "automatic";
          plan.connection_assessment_note =
            body.assessment === "automatic" ? null : (body.note ?? null);
          plan.connection_assessed_at =
            body.assessment === "automatic" ? null : "2026-06-02T10:10:00Z";
          plan.connection_assessed_by =
            body.assessment === "automatic" ? null : currentOperatorRecord.id;
          return jsonResponse(plan);
        }
        const tunnelPlanDeleteMatch = pathname.match(
          /^\/api\/v1\/tunnel-plans\/([^/]+)\/delete$/,
        );
        if (tunnelPlanDeleteMatch && method === "POST") {
          const planId = decodeURIComponent(tunnelPlanDeleteMatch[1]);
          const body = (await readJsonBody(input, init)) as {
            expected_revision?: number;
          };
          requests.tunnelPlanDeletes.push({
            expected_revision: body.expected_revision,
            plan_id: planId,
          });
          const plan = tunnelPlansFixture.find(
            (record) =>
              record.id === planId && !deletedTunnelPlanIds.has(record.id),
          );
          if (!plan) {
            return jsonResponse({ code: "tunnel_plan_not_found" }, 404);
          }
          if (body.expected_revision !== plan.revision) {
            return jsonResponse({ code: "tunnel_plan_snapshot_stale" }, 409);
          }
          const sync = runtimeTunnelDispatch(
            plan.left_client_id,
            plan.right_client_id,
          );
          plan.revision += 1;
          plan.enabled = false;
          plan.left_runtime_config = runtimeTunnelConfig(
            plan.left_client_id,
            false,
          );
          plan.right_runtime_config = runtimeTunnelConfig(
            plan.right_client_id,
            false,
          );
          plan.left_runtime_config.status = "queued";
          plan.right_runtime_config.status = "queued";
          plan.left_runtime_config.job_id = sync[0].job_id;
          plan.right_runtime_config.job_id = sync[1].job_id;
          plan.deleted_at = "2026-06-02T10:09:00Z";
          plan.deleted_by = "99999999-aaaa-4bbb-8ccc-000000000001";
          plan.deleted_reason = "operator_retired";
          plan.updated_at = "2026-06-02T10:09:00Z";
          deletedTunnelPlanIds.add(plan.id);
          return jsonResponse({ plan, sync });
        }
        const tunnelPlanOspfCostMatch = pathname.match(
          /^\/api\/v1\/tunnel-plans\/([^/]+)\/ospf-cost$/,
        );
        const tunnelPlanOspfStatusMatch = pathname.match(
          /^\/api\/v1\/tunnel-plans\/([^/]+)\/ospf-status$/,
        );
        if (tunnelPlanOspfStatusMatch && method === "POST") {
          const planId = decodeURIComponent(tunnelPlanOspfStatusMatch[1]);
          requests.tunnelPlanOspfStatusChecks.push({ plan_id: planId });
          const plan = tunnelPlansFixture.find(
            (record) => record.id === planId,
          );
          if (plan) {
            plan.ospf_status = "pending";
            plan.left_ospf_status = "pending";
            plan.right_ospf_status = "pending";
            plan.left_ospf_job_id = "11111111-aaaa-4bbb-8ccc-111111111111";
            plan.right_ospf_job_id = "22222222-aaaa-4bbb-8ccc-222222222222";
            plan.updated_at = "2026-06-02T10:08:00Z";
            const updatePlan = ospfUpdatePlansFixture.find(
              (record) => record.plan_id === planId,
            );
            if (updatePlan) {
              updatePlan.left_ospf_status = "pending";
              updatePlan.right_ospf_status = "pending";
              updatePlan.status = "in_progress";
            }
            return jsonResponse({
              plan,
              jobs: [],
              dispatch: runtimeTunnelDispatch(
                plan.left_client_id,
                plan.right_client_id,
              ).map((outcome, index) => ({
                ...outcome,
                endpoint_side: index === 0 ? "left" : "right",
              })),
            });
          }
          return jsonResponse({ code: "tunnel_plan_not_found" }, 400);
        }
        if (tunnelPlanOspfCostMatch && method === "POST") {
          const planId = decodeURIComponent(tunnelPlanOspfCostMatch[1]);
          const body = await readJsonBody(input, init);
          requests.tunnelPlanOspfCostUpdates.push({ body, plan_id: planId });
          const plan = tunnelPlansFixture.find(
            (record) => record.id === planId,
          );
          if (plan) {
            const desired = body as { left_desired_ospf_cost: number; right_desired_ospf_cost: number };
            const mutablePlan = plan as unknown as Record<string, unknown>;
            mutablePlan.left_desired_ospf_cost = desired.left_desired_ospf_cost;
            mutablePlan.right_desired_ospf_cost = desired.right_desired_ospf_cost;
            plan.desired_ospf_cost = desired.left_desired_ospf_cost === desired.right_desired_ospf_cost
              ? desired.left_desired_ospf_cost : null;
            plan.ospf_status = "pending";
            plan.left_ospf_status = "pending";
            plan.right_ospf_status = "pending";
            plan.left_ospf_job_id = "33333333-aaaa-4bbb-8ccc-333333333333";
            plan.right_ospf_job_id = "44444444-aaaa-4bbb-8ccc-444444444444";
            plan.updated_at = "2026-06-02T10:08:00Z";
            const updatePlan = ospfUpdatePlansFixture.find(
              (record) => record.plan_id === planId,
            );
            if (updatePlan) {
              updatePlan.left_ospf_status = "pending";
              updatePlan.right_ospf_status = "pending";
              updatePlan.status = "in_progress";
            }
            return jsonResponse({
              plan,
              jobs: [],
              dispatch: runtimeTunnelDispatch(
                plan.left_client_id,
                plan.right_client_id,
              ).map((outcome, index) => ({
                ...outcome,
                endpoint_side: index === 0 ? "left" : "right",
              })),
            });
          }
          return jsonResponse({ code: "tunnel_plan_not_found" }, 400);
        }
        if (pathname === "/api/v1/tunnel-plans/allocate" && method === "POST") {
          const body = (await readJsonBody(input, init)) as {
            include_ipv4?: boolean;
            include_ipv6?: boolean;
          };
          requests.tunnelPlanAllocations.push(body);
          return jsonResponse({
            ipv4_tunnel:
              body.include_ipv4 === false
                ? null
                : {
                    left: "10.255.50.0",
                    right: "10.255.50.1",
                    prefix_len: 31,
                  },
            ipv6_tunnel: body.include_ipv6
              ? {
                  left: "fd00:255:50::0",
                  right: "fd00:255:50::1",
                  prefix_len: 127,
                }
              : null,
            latency_primary_family:
              body.include_ipv4 === false && body.include_ipv6
                ? "ipv6"
                : "ipv4",
            conflicts: [],
          });
        }
        if (pathname === "/api/v1/tunnel-plans/preview" && method === "POST") {
          const body = (await readJsonBody(input, init)) as Record<
            string,
            unknown
          >;
          return jsonResponse({
            endpoints: (["left", "right"] as const).map((side) => ({
              artifacts: [],
              client_id: body[`${side}_client_id`],
              commands: [
                {
                  argv: [
                    "{runtime_ip_argv}",
                    "tunnel",
                    "add",
                    String(body.interface_name),
                    "mode",
                    String(body.kind),
                    "remote",
                    String(body[`${side}_remote_underlay`]),
                  ],
                  label: "Create interface when absent",
                  phase: "start",
                },
                {
                  argv: [
                    "{runtime_ip_argv}",
                    "link",
                    "set",
                    "dev",
                    String(body.interface_name),
                    "mtu",
                    String(body[`${side}_mtu`]),
                  ],
                  label: "Set interface MTU",
                  phase: "configure",
                },
              ],
              side,
            })),
          });
        }
        if (pathname === "/api/v1/tunnel-plans" && method === "POST") {
          const body = (await readJsonBody(input, init)) as Record<
            string,
            unknown
          >;
          requests.tunnelPlans.push(body);
          const enabled = (body.enabled as boolean | undefined) ?? false;
          const plan = {
            ...tunnelPlansFixture[0],
            desired_ospf_cost: null,
            enabled,
            id: "bbbbbbbb-aaaa-4bbb-8ccc-eeeeeeeeeeee",
            revision: 1,
            input: body,
            kind:
              (body.kind as string | undefined) ?? tunnelPlansFixture[0].kind,
            left_client_id:
              (body.left_client_id as string | undefined) ??
              tunnelPlansFixture[0].left_client_id,
            left_current_ospf_cost: null,
            left_ospf_job_id: null,
            left_ospf_status: body.ospf ? "needs_status" : "disabled",
            name:
              (body.name as string | undefined) ?? tunnelPlansFixture[0].name,
            ospf_status: body.ospf ? "needs_status" : "disabled",
            plan: {
              ...body,
              conflicts: [],
              left_tunnel_address:
                (body.ipv4_tunnel as { left?: string } | undefined)?.left ??
                "10.255.50.0",
              recommended_ospf_cost: null,
              right_tunnel_address:
                (body.ipv4_tunnel as { right?: string } | undefined)?.right ??
                "10.255.50.1",
              tunnel_prefix_len:
                (body.ipv4_tunnel as { prefix_len?: number } | undefined)
                  ?.prefix_len ?? 31,
            },
            recommended_ospf_cost: null,
            right_client_id:
              (body.right_client_id as string | undefined) ??
              tunnelPlansFixture[0].right_client_id,
            right_current_ospf_cost: null,
            right_ospf_job_id: null,
            right_ospf_status: body.ospf ? "needs_status" : "disabled",
            updated_at: "2026-06-02T10:08:00Z",
          };
          const sync = enabled
            ? setRuntimeTunnelConfig(
                plan as unknown as Record<string, unknown>,
                true,
              )
            : [];
          if (!enabled) {
            setRuntimeTunnelConfig(
              plan as unknown as Record<string, unknown>,
              false,
            );
          }
          return jsonResponse({ plan, sync });
        }
        if (pathname === "/api/v1/restore-plans" && method === "POST") {
          const body = await readJsonBody(input, init);
          requests.restorePlans.push(body);
          return jsonResponse({
            actor_id: null,
            created_at: "2026-05-31T10:02:00Z",
            destination_root: body.destination_root,
            id: "cccccccc-dddd-4eee-8fff-000000000000",
            include_config: false,
            note: null,
            paths: ["/etc/hostname"],
            payload_hash: "c".repeat(64),
            command_scope: "client:agent-fra-02",
            source_backup_request_id: backupsFixture[0].id,
            source_client_id: "agent-sfo-01",
            status: "planned_metadata_only",
            target_client_id: "agent-fra-02",
          });
        }
        if (pathname === "/api/v1/migration-links" && method === "POST") {
          const body = await readJsonBody(input, init);
          requests.migrationLinks.push(body);
          return jsonResponse({
            actor_id: null,
            created_at: "2026-05-31T10:03:00Z",
            destination_root: body.destination_root ?? "/restore",
            id: "dddddddd-eeee-4fff-8aaa-000000000000",
            include_config: false,
            note: null,
            paths: ["/etc/hostname"],
            restore_plan_id: "cccccccc-dddd-4eee-8fff-000000000000",
            source_backup_request_id: backupsFixture[0].id,
            source_client_id: "agent-sfo-01",
            status: "linked_metadata_only",
            target_client_id: "agent-fra-02",
          });
        }
        if (pathname === "/api/v1/audit") {
          return jsonResponse(auditLogsFixture);
        }
        if (pathname.startsWith("/api/v1/audit/")) {
          const auditId = decodeURIComponent(
            pathname.slice("/api/v1/audit/".length),
          );
          const audit =
            (auditDetailFixture?.id === auditId ? auditDetailFixture : null) ??
            auditLogsFixture.find(
              (record: { id: string }) => record.id === auditId,
            );
          return audit
            ? jsonResponse(audit)
            : jsonResponse(
                {
                  error: "audit_event_not_found",
                  message: "Audit event not found",
                  recovery: "Return to the audit event list.",
                  status: 404,
                },
                404,
              );
        }
        if (
          pathname === "/api/v1/history/retention-policies" &&
          method === "GET"
        ) {
          return jsonResponse(historyRetentionPoliciesFixture);
        }
        if (
          pathname === "/api/v1/history/retention-policies" &&
          method === "POST"
        ) {
          const body = await readJsonBody(input, init);
          requests.historyRetentionPolicies.push(body);
          return jsonResponse({
            ...historyRetentionPoliciesFixture.find(policy=>policy.domain===(body as {domain:string}).domain),
            ...(body as Record<string, unknown>),
            built_in_default: false,
            updated_at: "2026-06-02T10:05:00Z",
            updated_by: "99999999-aaaa-4bbb-8ccc-000000000001",
          });
        }
        if (
          pathname === "/api/v1/history/retention-prune" &&
          method === "POST"
        ) {
          const body = await readJsonBody(input, init);
          requests.historyRetentionPrunes.push(body);
          const request = body as {
            domain?: string | null;
            dry_run?: boolean;
            metadata_only?: boolean | null;
          } | null;
          const domains = historyRetentionPoliciesFixture.filter(
            (policy: { domain: string }) =>
              !request?.domain || policy.domain === request.domain,
          );
          return jsonResponse({
            dry_run: Boolean(request?.dry_run),
            preview_hash:"b".repeat(64),
            metadata_only_requested: request?.metadata_only ?? null,
            domains: domains.map(
              (policy: {
                domain: string;
                enabled: boolean;
                retention_days: number;
                metadata_only: boolean;
              }) => ({
                cutoff_unix: 1780000000,
                domain: policy.domain,
                enabled: policy.enabled,
                matched_rows: 0,
                metadata_only: request?.metadata_only ?? policy.metadata_only,
                object_delete_attempted: false,
                object_delete_errors: [],
                object_keys: [],
                pruned_rows: 0,
                retention_days: policy.retention_days,
                status: request?.dry_run ? "dry_run" : "pruned",
              }),
            ),
          });
        }
        if (pathname === "/api/v1/history/export" && method === "GET") {
          const requestedDomains =
            new URL(url, window.location.href).searchParams.get("domains") ??
            historyRetentionPoliciesFixture
              .map((policy: { domain: string }) => policy.domain)
              .join(",");
          const domains = requestedDomains
            .split(",")
            .map((entry) => entry.trim())
            .filter((entry) => entry.length > 0);
          const filters=new URL(url,window.location.href).searchParams;
          const client=filters.get("client_id");
          const all:Record<string,unknown>={
              audit_logs: auditLogsFixture,
              backup_artifacts: artifactsFixture.filter(item=>!client||item.client_id===client),
              client_status_history: [],
              gateway_sessions: [],
              job_outputs: [],
              network_observations: [],
              system_metric_rollups: [],
              telemetry_network_rates: [],
              telemetry_rollups: [],
              topology_history: { graph: {}, trends: [] },
              traffic_counter_samples:{exact:[],rollups:[]},
              telemetry_ping_rollups:[],
            };
          return jsonResponse({
            data:Object.fromEntries(domains.map(domain=>[domain,all[domain]])),
            client_id:client,job_id:filters.get("job_id"),
            domains,
            generated_at: "2026-06-02T10:06:00Z",
            limit: Number(
              new URL(url, window.location.href).searchParams.get("limit") ??
                "25",
            ),
          });
        }
        if (pathname === "/api/v1/bulk/resolve" && method === "POST") {
          const body = await readJsonBody(input, init);
          requests.bulkResolve.push(body);
          const gate = nextBulkResolveGate;
          nextBulkResolveGate = null;
          if (gate) {
            await gate;
          }
          if (bulkResolveDelayMsFixture > 0) {
            await new Promise((resolve) =>
              window.setTimeout(resolve, bulkResolveDelayMsFixture),
            );
          }
          if (bulkResolveFailureFixture) {
            return jsonResponse(
              {
                error: "target_resolver_unavailable",
                message: "Target inventory could not be read",
                status: 503,
              },
              503,
            );
          }
          const targets = resolveBulkTargets(body);
          return jsonResponse({
            target_count: targets.length,
            targets,
          });
        }
        if (pathname === "/api/v1/bulk/resolve-many" && method === "POST") {
          const body = (await readJsonBody(input, init)) as {
            items?: Array<{ selector_expression?: string }>;
          } | null;
          requests.bulkResolve.push(body);
          const gate = nextBulkResolveGate;
          nextBulkResolveGate = null;
          if (gate) {
            await gate;
          }
          if (bulkResolveDelayMsFixture > 0) {
            await new Promise((resolve) =>
              window.setTimeout(resolve, bulkResolveDelayMsFixture),
            );
          }
          if (bulkResolveFailureFixture) {
            return jsonResponse(
              {
                error: "target_resolver_unavailable",
                message: "Target inventory could not be read",
                status: 503,
              },
              503,
            );
          }
          return jsonResponse({
            outcomes: (body?.items ?? []).map((item) => {
              const selectorExpression = item.selector_expression?.trim() ?? "";
              const targets = resolveBulkTargets({
                selector_expression: selectorExpression,
              });
              return {
                selector_expression: selectorExpression,
                target_client_ids: targets.map((target) => target.id),
                target_count: targets.length,
              };
            }),
          });
        }
        if (
          (pathname === "/api/v1/runtime-config/overrides/bulk/preview" ||
            pathname === "/api/v1/runtime-config/overrides/bulk/apply") &&
          method === "POST"
        ) {
          const body = (await readJsonBody(input, init)) as {
            patch?: string;
            reason?: string | null;
            selector_expression?: string;
            target_client_ids?: string[];
          };
          requests.runtimeConfigPatches.push({ ...body, body, pathname });
          const targetIds = body.target_client_ids?.length
            ? body.target_client_ids
            : resolveBulkTargets(body).map((agent) => agent.id);
          const targets = visibleAgents().filter((agent) =>
            targetIds.includes(agent.id),
          );
          const noOpClientIds = new Set(runtimeConfigBulkNoOpClientIdsFixture);
          const storageOnlyClientIds = new Set(
            runtimeConfigBulkStorageOnlyClientIdsFixture,
          );
          const previewStateDrifted =
            runtimeConfigBulkPreviewStateDriftFixture &&
            pathname.endsWith("/preview") &&
            Boolean(body.target_client_ids?.length);
          const operations = parseRuntimePatch(body.patch ?? "");
          if (!operations) {
            return jsonResponse(
              { error: "runtime_config_bulk_patch_invalid" },
              400,
            );
          }
          for (const { operation, path } of operations) {
            const inside = runtimeFieldSchemaFixture.filter((field) =>
              operation === "delete_table"
                ? field.path.startsWith(`${path}.`)
                : field.path === path,
            );
            if (inside.length === 0 || !inside.some((field) => field.editable)) {
              return jsonResponse(
                {
                  error:
                    inside.length === 0
                      ? "runtime_config_bulk_patch_path_unknown"
                      : "runtime_config_bulk_patch_field_forbidden",
                },
                400,
              );
            }
          }
          const candidates = targets.map((agent) => {
            const saved = runtimeOverridesByClient.get(agent.id) ?? {};
            const next = structuredClone(saved);
            for (const { operation, path, value } of operations) {
              if (operation === "set") {
                setRuntimePath(next, path.split("."), value);
              } else deleteRuntimePath(next, path.split("."));
            }
            const locked = new Set(
              runtimeSchemaFor(agent.id)
                .filter((field) => !field.editable)
                .map((field) => field.path),
            );
            const inherited = runtimeInheritedFor(agent.id);
            const noOp =
              noOpClientIds.has(agent.id) ||
              runtimeFixtureChanges(saved, next).length === 0;
            const changes =
              noOp || storageOnlyClientIds.has(agent.id)
                ? []
                : runtimeFixtureChanges(
                    mergeRuntimeFixture(inherited, saved),
                    mergeRuntimeFixture(inherited, next),
                  );
            return {
              changes,
              clientId: agent.id,
              next,
              noOp,
              refused: runtimeLeaves(next).some(({ path }) => locked.has(path)),
              storageOnly: !noOp && changes.length === 0,
            };
          });
          // One server that cannot take the change stops it for all, and the
          // answer does not say which one it was.
          if (candidates.some((candidate) => candidate.refused)) {
            return jsonResponse(
              { error: "runtime_config_bulk_patch_field_forbidden" },
              400,
            );
          }
          const written = candidates.filter((candidate) => !candidate.noOp);
          const preview = {
            changed_target_count: written.length,
            operations,
            preview_hash: (previewStateDrifted ? "e" : "f").repeat(64),
            selector_expression: body.selector_expression ?? "",
            target_client_ids: targetIds,
            targets: candidates.map((candidate) => ({
              candidate_override_hash: "a".repeat(64),
              changes: candidate.changes,
              client_id: candidate.clientId,
              desired_hash: (previewStateDrifted ? "c" : "d").repeat(64),
              no_op: candidate.noOp,
              override_revision:
                runtimeOverrideRevisionByClient.get(candidate.clientId) ?? "0",
              storage_only: candidate.storageOnly,
            })),
          };
          if (pathname.endsWith("/preview")) return jsonResponse(preview);
          const bulkReason =
            body.reason ?? "operator_bulk_runtime_config_override";
          for (const { clientId, next } of written) {
            runtimeOverrideReasonByClient.set(clientId, bulkReason);
            if (Object.keys(next).length === 0) {
              runtimeOverridesByClient.delete(clientId);
            } else runtimeOverridesByClient.set(clientId, next);
            runtimeOverrideRevisionByClient.set(
              clientId,
              String(
                Number(runtimeOverrideRevisionByClient.get(clientId) ?? "0") + 1,
              ),
            );
          }
          return jsonResponse({
            overrides: written
              .filter(({ next }) => Object.keys(next).length > 0)
              .map(({ clientId, next }) => ({
                client_id: clientId,
                reason: bulkReason,
                toml: `${runtimeToml(next)}\n`,
                updated_at: "2026-06-02T10:08:00Z",
                updated_by: "99999999-aaaa-4bbb-8ccc-000000000001",
              })),
            preview,
            sync: queueRuntimeSync(
              written
                .filter((candidate) => !candidate.storageOnly)
                .map((candidate) => candidate.clientId),
              bulkReason,
            ),
            sync_job_ids: [],
          });
        }
        if (pathname === "/api/v1/jobs" && method === "POST") {
          const body = await readJsonBody(input, init);
          requests.jobs.push(body);
          const targets = resolveBulkTargets(body);
          const commandType =
            (body as { command?: string } | null)?.command ?? "job";
          if (commandType === "network_speed_test") {
            networkSpeedDispatchCount += 1;
            if (
              networkSpeedSecondDispatchFailureFixture &&
              networkSpeedDispatchCount >= 2
            ) {
              return jsonResponse(
                {
                  error: "network_speed_test_dispatch_failed",
                  message:
                    "The reverse-direction speed-test job could not be queued; completed forward evidence remains valid.",
                  recovery:
                    "Inspect the accepted phase, then retry only the failed direction.",
                  status: 500,
                },
                500,
              );
            }
          }
          const rolloutPolicy = (
            body as {
              rollout?: {
                batch_delay_secs: number;
                batch_size: number;
                canary_client_ids: string[];
                max_failures: number;
                pause_after_canary: boolean;
              } | null;
            } | null
          )?.rollout;
          const targetRecords = targets.map((agent) => ({
            client_id: agent.id,
            completed_at: "2026-05-31T10:09:00Z",
            exit_code:
              agent.status === "stale"
                ? 2
                : agent.status === "offline"
                  ? null
                  : 0,
            message: (agent.status === "stale"
              ? `stale: agent rejected ${commandType} command_version 3`
              : agent.status === "offline"
                ? "agent offline"
                : "completed") as string | null,
            started_at:
              agent.status === "offline" ? null : "2026-05-31T10:08:55Z",
            status:
              agent.status === "stale"
                ? "failed"
                : agent.status === "offline"
                  ? "control_timeout"
                  : "completed",
          }));
          const requestedJobId = (body as { job_id?: unknown } | null)?.job_id;
          const jobId =
            (commandType === "network_speed_test" || commandType === "package_update_batch") &&
            typeof requestedJobId === "string" &&
            requestedJobId.length > 0
              ? requestedJobId
              : "11111111-2222-4333-8444-555555555555";
          createdJobRequests.set(jobId, {
            operation: (body as { operation?: unknown }).operation ?? null,
          });
          if (commandType === "terminal_open") {
            const { operation } = body as {
              operation: {
                argv: string[];
                cols: number;
                cwd: string | null;
                flow_window_bytes: number;
                idle_timeout_secs: number;
                rows: number;
                session_id: string;
              };
            };
            const now = new Date().toISOString();
            for (const agent of targets) {
              if (["offline", "stale"].includes(agent.status)) continue;
              terminalSessionsFixture.unshift({
                ...terminalSessionsFixture[0],
                argv: operation.argv,
                client_id: agent.id,
                close_reason: null,
                cols: operation.cols,
                cwd: operation.cwd as string,
                flow_window_bytes: operation.flow_window_bytes,
                idle_timeout_secs: operation.idle_timeout_secs,
                job_id: String(requestedJobId),
                last_event: "terminal_open",
                last_input_seq: 0,
                last_status: "opened",
                observed_at: now,
                opened_at: now,
                output_first_seq: 1,
                output_next_seq: 4,
                rows: operation.rows,
                session_id: operation.session_id,
                state: "open",
              });
            }
          }
          if (commandType === "storage_inventory") {
            const operation = (
              body as {
                operation?: { include_pseudo_mounts?: boolean };
              }
            ).operation;
            hostStorageInventoryFixture.include_pseudo_mounts = Boolean(
              operation?.include_pseudo_mounts,
            );
            hostStorageInventoryFixture.source_job_id = jobId;
            hostStorageInventoryFixture.observed_at = "2026-06-02T10:06:00Z";
            hostStorageInventoryFixture.last_attempt = {
              completed_at: "2026-06-02T10:06:00Z",
              job_id: jobId,
              message: "completed",
              status: "completed",
            };
            persistHostStorage();
          }
          if (rolloutPolicy) {
            const canaryIds = new Set(rolloutPolicy.canary_client_ids);
            for (const target of targetRecords) {
              const isCanary = canaryIds.has(target.client_id);
              target.completed_at = isCanary ? "2026-05-31T10:09:00Z" : null;
              target.exit_code = isCanary ? 0 : null;
              target.message = isCanary ? "completed" : null;
              target.started_at = isCanary ? "2026-05-31T10:08:55Z" : null;
              target.status = isCanary ? "completed" : "queued";
            }
            const batchByClient = new Map<string, number>();
            for (const canaryId of rolloutPolicy.canary_client_ids) {
              batchByClient.set(canaryId, 0);
            }
            const remaining = targets
              .map((agent) => agent.id)
              .filter((clientId) => !canaryIds.has(clientId))
              .sort();
            const batchSize = Math.max(1, rolloutPolicy.batch_size);
            for (let index = 0; index < remaining.length; index += 1) {
              batchByClient.set(
                remaining[index],
                Math.floor(index / batchSize) + 1,
              );
            }
            const totalBatches =
              Math.max(0, ...Array.from(batchByClient.values())) + 1;
            const currentBatch = totalBatches > 1 ? 1 : 0;
            const nextRollout: JobRolloutRecord = {
              ...rolloutPolicy,
              canary_client_ids: [...rolloutPolicy.canary_client_ids],
              completed_at: null,
              created_at: "2026-05-31T10:08:55Z",
              current_batch: currentBatch,
              review_hash: rolloutPolicy.pause_after_canary ? "canary-pause" : null,
              failure_baseline: 0,
              job_id: jobId,
              next_batch_at: "2026-05-31T10:09:00Z",
              pause_reason:
                rolloutPolicy.pause_after_canary && totalBatches > 1
                  ? "canary_review"
                  : null,
              status:
                rolloutPolicy.pause_after_canary && totalBatches > 1
                  ? "paused"
                  : "running",
              targets: targetRecords.map((target) => ({
                batch_index: batchByClient.get(target.client_id) ?? 0,
                client_id: target.client_id,
                message: target.message,
                status: target.status,
              })),
              total_batches: totalBatches,
              updated_at: "2026-05-31T10:09:00Z",
            };
            mutableJobRollouts = [
              nextRollout,
              ...mutableJobRollouts.filter(
                (rollout) => rollout.job_id !== jobId,
              ),
            ];
            persistJobRollouts();
            const createdJob = {
              actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
              command_type: commandType,
              completed_at: null,
              created_at: "2026-05-31T10:08:55Z",
              id: jobId,
              max_timeout_secs:
                (body as { max_timeout_secs?: number } | null)
                  ?.max_timeout_secs ?? 30,
              payload_hash: "1".repeat(64),
              privileged: true,
              source_schedule_id: null,
              status: "running",
              target_count: targets.length,
            };
            const existingIndex = (
              jobsFixture as Array<{ id: string }>
            ).findIndex((job) => job.id === jobId);
            if (existingIndex >= 0) {
              jobsFixture.splice(existingIndex, 1, createdJob);
            } else {
              jobsFixture.unshift(createdJob);
            }
            window.sessionStorage.setItem(
              createdRolloutJobStorageKey,
              JSON.stringify(createdJob),
            );
          }
          if (
            !(jobsFixture as Array<{ id: string }>).some(
              (job) => job.id === jobId,
            )
          ) {
            jobsFixture.unshift({
              actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
              command_type: commandType,
              completed_at: null,
              created_at: "2026-05-31T10:08:55Z",
              id: jobId,
              max_timeout_secs:
                (body as { max_timeout_secs?: number } | null)
                  ?.max_timeout_secs ?? 30,
              payload_hash: "1".repeat(64),
              privileged: Boolean(
                (body as { privileged?: boolean } | null)?.privileged,
              ),
              source_schedule_id: null,
              status: "running",
              target_count: targets.length,
            });
          }
          createdJobTargets.set(jobId, targetRecords);
          if (commandType === "package_update_plan") {
            const operation = (
              body as {
                operation?: { refresh_metadata?: boolean };
              }
            ).operation;
            for (const target of targetRecords) {
              if (target.status !== "completed") continue;
              const plan = mutableHostPackageUpdatePlans.find(
                (item) => item.client_id === target.client_id,
              );
              if (!plan) continue;
              plan.last_attempt = {
                completed_at: "2026-06-02T10:09:00Z",
                job_id: jobId,
                message: "completed",
                status: "completed",
              };
              plan.install_since_check = null;
              plan.metadata_refresh_requested = Boolean(
                operation?.refresh_metadata,
              );
              plan.metadata_refreshed = Boolean(operation?.refresh_metadata);
              plan.observed_at = "2026-06-02T10:09:00Z";
              plan.source_job_id = jobId;
            }
          }
          if (commandType === "package_update_apply" || commandType === "package_update_batch") {
            const submitted = (
              body as {
                operation?: { plan_hash?: string; provider?: string; plans?: Array<{client_id:string; plan_hash:string;provider:string}> };
              }
            ).operation;
            const outputs: FixtureJobOutput[] = [];
            for (const [index, target] of targetRecords.entries()) {
              if (target.status !== "completed") continue;
              const plan = mutableHostPackageUpdatePlans.find(
                (item) => item.client_id === target.client_id,
              );
              const operation = commandType === "package_update_batch" ?
                submitted?.plans?.find(p=>p.client_id===target.client_id):submitted;
              if(!operation || operation.plan_hash!==plan?.plan_hash || operation.provider!==plan?.capability?.provider){
                target.status="failed";
                target.exit_code=1;
                target.message="package_update_confirmation_stale";
                continue;
              }
              const appliedPackageCount = plan?.packages.length ?? 0;
              if (plan) {
                plan.packages = [];
                plan.plan_hash = "c".repeat(64);
                plan.observed_at = "2026-06-02T10:10:00Z";
                plan.reboot_required_before = true;
              }
              outputs.push({
                client_id: target.client_id,
                created_at: "2026-06-02T10:10:00Z",
                data_base64: btoa(
                  JSON.stringify({
                    accepted_plan_hash: operation?.plan_hash ?? "",
                    applied_package_count: appliedPackageCount,
                    completed: true,
                    provider: operation?.provider ?? "apt",
                    reboot_required_after: true,
                    remaining_packages: [],
                    type: "package_update_apply",
                  }),
                ),
                done: true,
                exit_code: 0,
                job_id: jobId,
                seq: index,
                stream: "stdout",
              });
            }
            createdJobOutputs.set(jobId, outputs);
          }
          if (commandType === "config_read") {
            createdJobOutputs.set(
              jobId,
              targetRecords.map((target, index) => ({
                client_id: target.client_id,
                created_at: "2026-05-31T10:09:00Z",
                data_base64: btoa(
                  JSON.stringify({
                    runtime_config: mergeRuntimeFixture(
                      runtimeInheritedFor(target.client_id),
                      runtimeOverridesByClient.get(target.client_id) ?? {},
                    ),
                    scope: "effective_runtime_config",
                    status: "read",
                    type: "config_read",
                  }),
                ),
                done: true,
                exit_code: 0,
                job_id: jobId,
                seq: index,
                stream: "status",
              })),
            );
          }
          if (commandType === "network_interfaces") {
            createdJobOutputs.set(
              jobId,
              targetRecords.map((target, index) => ({
                client_id: target.client_id,
                created_at: "2026-05-31T10:09:00Z",
                data_base64: btoa(
                  JSON.stringify({
                    address_source: { error: null, status: "ok" },
                    client_id: target.client_id,
                    counter_source: { error: null, status: "ok" },
                    interface_count: 2,
                    interfaces: [
                      {
                        addresses: [
                          {
                            address: "198.51.100.10",
                            family: "ipv4",
                            prefix_len: 24,
                          },
                          {
                            address: "2001:db8::10",
                            family: "ipv6",
                            prefix_len: 64,
                          },
                        ],
                        flags: ["up", "running"],
                        mac: "02:00:5e:10:00:01",
                        mtu: 1500,
                        name: "eth0",
                        operstate: "up",
                        rx_bytes: 11_200_000_000_000,
                        tx_bytes: 2_400_000_000_000,
                      },
                      {
                        addresses: [],
                        flags: [],
                        mac: "02:00:5e:10:00:02",
                        mtu: 1500,
                        name: "eth1",
                        operstate: "down",
                        rx_bytes: 0,
                        tx_bytes: 0,
                      },
                    ],
                    observed_unix: Math.floor(Date.now() / 1000),
                    sysfs_source: { error: null, status: "ok" },
                    type: "network_interfaces",
                  }),
                ),
                done: true,
                exit_code: 0,
                job_id: jobId,
                seq: index,
                stream: "status",
              })),
            );
          }
          if (commandType === "network_speed_test") {
            const operation = (
              body as {
                operation?: {
                  duration_secs?: number;
                  max_bytes?: number;
                  plan?: {
                    bandwidth_mbps?: number;
                    interface_name?: string;
                    left_client_id?: string;
                    left_tunnel_address?: string;
                    name?: string;
                    right_client_id?: string;
                    right_tunnel_address?: string;
                  };
                  port?: number;
                  rate_limit_kbps?: number;
                  server_side?: "left" | "right";
                };
              }
            ).operation;
            const plan = operation?.plan;
            const serverSide = operation?.server_side ?? "right";
            const leftClientId =
              plan?.left_client_id ?? targets[0]?.id ?? "left";
            const rightClientId =
              plan?.right_client_id ?? targets[1]?.id ?? "right";
            const senderClientId =
              serverSide === "right" ? leftClientId : rightClientId;
            const receiverClientId =
              serverSide === "right" ? rightClientId : leftClientId;
            const durationSecs = Math.max(1, operation?.duration_secs ?? 10);
            const configuredMbps =
              (operation?.rate_limit_kbps ?? 0) > 0
                ? (operation?.rate_limit_kbps ?? 0) / 1000
                : Math.max(1, (plan?.bandwidth_mbps ?? 100) * 0.82);
            const maxBytes = operation?.max_bytes ?? 0;
            let totalBytes = 0;
            const throughputIntervals: Array<{
              bytes: number;
              end_ms: number;
              start_ms: number;
              throughput_mbps: number;
            }> = [];
            for (
              let index = 0;
              index < Math.min(30, durationSecs);
              index += 1
            ) {
              const throughputMbps =
                configuredMbps *
                (index % 3 === 1 ? 0.94 : index % 3 === 2 ? 1.03 : 1);
              const availableBytes = Math.max(
                0,
                maxBytes > 0 ? maxBytes - totalBytes : Number.MAX_SAFE_INTEGER,
              );
              const bytes = Math.min(
                availableBytes,
                Math.max(1, Math.round((throughputMbps * 1_000_000) / 8)),
              );
              if (bytes <= 0) break;
              totalBytes += bytes;
              throughputIntervals.push({
                bytes,
                end_ms: (index + 1) * 1000,
                start_ms: index * 1000,
                throughput_mbps: (bytes * 8) / 1_000_000,
              });
            }
            const measuredDurationSecs = Math.max(
              1,
              throughputIntervals.length,
            );
            const throughputAverage =
              (totalBytes * 8) / measuredDurationSecs / 1_000_000;
            const intervalRates = throughputIntervals.map(
              (interval) => interval.throughput_mbps,
            );
            createdJobOutputs.set(
              jobId,
              [receiverClientId, senderClientId].map((clientId, index) => ({
                client_id: clientId,
                created_at: "2026-06-02T10:10:00Z",
                data_base64: btoa(
                  JSON.stringify({
                    bytes: totalBytes,
                    client_id: clientId,
                    direction:
                      serverSide === "right"
                        ? "left_to_right"
                        : "right_to_left",
                    duration_secs: durationSecs,
                    elapsed_ms: measuredDurationSecs * 1000,
                    interface: plan?.interface_name ?? "tunnel",
                    peer_client_id:
                      clientId === receiverClientId
                        ? senderClientId
                        : receiverClientId,
                    plan: plan?.name ?? "selected plan",
                    port: operation?.port ?? 5201,
                    rate_limit_kbps: operation?.rate_limit_kbps ?? 0,
                    receiver_client_id: receiverClientId,
                    role: index === 0 ? "server" : "client",
                    sender_client_id: senderClientId,
                    server_address:
                      serverSide === "right"
                        ? plan?.right_tunnel_address
                        : plan?.left_tunnel_address,
                    server_side: serverSide,
                    success: true,
                    throughput_intervals: throughputIntervals,
                    throughput_max_mbps: Math.max(...intervalRates),
                    throughput_min_mbps: Math.min(...intervalRates),
                    throughput_mbps: throughputAverage,
                    type: "network_speed_test",
                  }),
                ),
                done: true,
                exit_code: 0,
                job_id: jobId,
                seq: index,
                stream: "status",
              })),
            );
          }
          if (commandType === "service_logs") {
            const operation = (
              body as {
                operation?: { provider?: string; service?: string };
              }
            ).operation;
            createdJobOutputs.set(
              jobId,
              targetRecords.flatMap((target, index) => [
                {
                  client_id: target.client_id,
                  created_at: "2026-05-31T10:09:00Z",
                  data_base64: btoa(
                    JSON.stringify({
                      lines: [
                        "Jun 02 10:03:58 host sshd[812]: Server listening on 0.0.0.0 port 22.",
                        "Jun 02 10:04:01 host sshd[812]: Accepted publickey for operator.",
                      ],
                      provider: operation?.provider ?? "systemd",
                      service: operation?.service ?? "sshd.service",
                      truncated: false,
                      type: "service_logs",
                    }),
                  ),
                  done: true,
                  exit_code: 0,
                  job_id: jobId,
                  seq: index,
                  stream: "stdout",
                },
              ]),
            );
          }
          return jsonResponse({
            target_count: targets.length,
            target_counts: targetCountsFromStatuses(
              targetRecords.map((target) => target.status),
            ),
            job_id: jobId,
            status: "running",
          });
        }
        return originalFetch(input, init);
      };

      const testWebSockets: TestWebSocket[] = [];

      class TestWebSocket extends EventTarget {
        static CONNECTING = 0;
        static OPEN = 1;
        static CLOSING = 2;
        static CLOSED = 3;

        readyState = TestWebSocket.CONNECTING;
        url: string;

        constructor(url: string) {
          super();
          this.url = url;
          testWebSockets.push(this);
          window.setTimeout(() => {
            if (this.readyState !== TestWebSocket.CONNECTING) {
              return;
            }
            this.readyState = TestWebSocket.OPEN;
            this.dispatchEvent(new Event("open"));
          }, 0);
        }

        close() {
          this.readyState = TestWebSocket.CLOSED;
          this.dispatchEvent(new CloseEvent("close"));
        }

        send(data: string) {
          const url = new URL(this.url, window.location.href);
          const match = url.pathname.match(
            /^\/ws\/terminal\/([^/]+)\/([^/]+)$/,
          );
          if (!match) {
            return;
          }
          const frame = JSON.parse(data) as Record<string, unknown>;
          const clientId = decodeURIComponent(match[1]);
          const sessionId = decodeURIComponent(match[2]);
          const session = terminalSessionsFixture.find(
            (candidate: { client_id: string; session_id: string }) =>
              candidate.client_id === clientId &&
              candidate.session_id === sessionId,
          );
          const dispatch = (message: Record<string, unknown>) =>
            this.dispatchEvent(
              new MessageEvent("message", { data: JSON.stringify(message) }),
            );
          if (frame.type === "auth") {
            if (!session) {
              dispatch({
                type: "error",
                message: "terminal_session_not_found",
                recoverable: false,
              });
              return;
            }
            const fromSeq = Number(frame.from_seq ?? 1);
            dispatch({
              type: "ready",
              from_seq: fromSeq,
              available_first_seq: 1,
              next_seq: session.output_next_seq,
              replay_truncated: false,
              session: { ...session },
            });
            const chunks = [
              {
                data_base64: btoa("durable replay line 1\n"),
                terminal_seq: 1,
              },
              {
                data_base64: btoa(`prompt$ ${String.fromCharCode(0xe2)}`),
                terminal_seq: 2,
              },
              {
                data_base64: btoa(`${String.fromCharCode(0x82, 0xac)} ready\n`),
                terminal_seq: 3,
              },
            ];
            for (const chunk of chunks) {
              if (chunk.terminal_seq >= fromSeq) {
                dispatch({ type: "output", ...chunk });
              }
            }
            dispatch({ type: "session_state", session: { ...session } });
            return;
          }
          if (
            !session ||
            typeof frame.request_id !== "string" ||
            !["input", "resize", "close"].includes(String(frame.type))
          ) {
            return;
          }
          requests.terminalControls.push(frame);
          const terminalTestWindow = window as typeof window & {
            /** Carried out, but nobody is told. */
            __vpsmanLoseNextTerminalAnswer?: string | null;
            __vpsmanRejectNextTerminalControl?: string | null;
          };
          if (
            terminalTestWindow.__vpsmanRejectNextTerminalControl === frame.type
          ) {
            terminalTestWindow.__vpsmanRejectNextTerminalControl = null;
            dispatch({
              type: "error",
              message: `terminal_${String(frame.type)}_rejected_for_test`,
              recoverable: true,
              request_id: frame.request_id,
            });
            return;
          }
          const ack: Record<string, unknown> = {
            request_id: frame.request_id,
            session_id: sessionId,
            action: frame.type,
            accepted: true,
            status: "accepted",
            message: `terminal_${String(frame.type)}_accepted`,
          };
          if (frame.type === "input") {
            session.last_input_seq += 1;
            ack.input_seq = session.last_input_seq;
            ack.written_bytes = atob(String(frame.data_base64 ?? "")).length;
          } else if (frame.type === "resize") {
            session.cols = Number(frame.cols);
            session.rows = Number(frame.rows);
            ack.cols = session.cols;
            ack.rows = session.rows;
          } else {
            session.state = "closed";
            session.last_status = "closed";
            session.last_event = "terminal_close";
            session.close_reason = String(frame.reason ?? "operator");
            ack.status = "closed";
          }
          const dispatchAck = () => {
            if (terminalTestWindow.__vpsmanLoseNextTerminalAnswer === frame.type) {
              terminalTestWindow.__vpsmanLoseNextTerminalAnswer = null;
              dispatch({
                type: "error",
                code: "terminal_control_timeout",
                message: "The VPS did not confirm in time.",
                recoverable: true,
                request_id: frame.request_id,
              });
              return;
            }
            requests.terminalControlAcks.push(ack);
            dispatch({ type: "control_ack", ack });
            if (frame.type === "close") {
              dispatch({ type: "session_state", session: { ...session } });
            }
          };
          if (frame.type === "input" && terminalInputAcksHeld) {
            heldTerminalInputAcks.push(dispatchAck);
          } else {
            dispatchAck();
          }
        }
      }

      Object.defineProperty(window, "WebSocket", {
        configurable: true,
        value: TestWebSocket,
      });
      Object.defineProperty(window, "__vpsmanTestWebSockets", {
        configurable: true,
        value: testWebSockets,
      });
    },
    {
      agentListOverrideFixture:
        options.runtimeConfigBulkAgentCount === undefined
          ? (options.agentListOverride ?? null)
          : Array.from(
              { length: options.runtimeConfigBulkAgentCount },
              (_, index) => ({
                ...agents[0],
                display_name: `runtime-scale-${String(index + 1).padStart(3, "0")}`,
                id: `runtime-scale-${String(index + 1).padStart(3, "0")}`,
              }),
            ),
      agentDeleteDelayMsFixture: options.agentDeleteDelayMs ?? 0,
      agentDeleteFailedClientIdsFixture:
        options.agentDeleteFailedClientIds ?? [],
      agentDeleteRequestFailureClientIdsFixture:
        options.agentDeleteRequestFailureClientIds ?? [],
      agentDeleteRequestFailureFixture:
        options.agentDeleteRequestFailure ?? false,
      agentDeleteSyncJobIdsFixture: options.agentDeleteSyncJobIds ?? [
        "d1000000-0000-4000-8000-000000000001",
      ],
      // Mirror the API's online condition. A connection without its first
      // heartbeat is tested separately and never supplies a live ranking.
      agentsFixture: agents.map((agent) => ({
        ...agent,
        last_seen_at: agent.status === "online" ? "2026-06-05T20:35:00Z" : null,
      })),
      agentUpdateReleasesFixture: agentUpdateReleases,
      auditDetailFixture: options.auditDetailOverride ?? null,
      auditLogsFixture: options.auditLogsOverride ?? auditLogs,
      backupPoliciesFixture: options.backupPoliciesOverride ?? [],
      bulkTagMutationDelayMsFixture: options.bulkTagMutationDelayMs ?? 0,
      bulkTagScheduleImpactsFixture: options.bulkTagScheduleImpacts ?? [],
      bulkResolveDelayMsFixture: options.bulkResolveDelayMs ?? 0,
      artifactsFixture:
        options.backupArtifactsOverride ??
        (options.recordPagesSaturated
          ? [
              ...backupArtifacts,
              ...Array.from(
                { length: 1_000 - backupArtifacts.length },
                (_, index) => ({
                  ...backupArtifacts[0],
                  client_id: "agent-fra-02",
                  id: `b0000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
                  object_key: `backups/agent-fra-02/filler-${index}.tar`,
                }),
              ),
            ]
          : backupArtifacts),
      backupsFixture: options.backupsOverride
        ? options.backupsOverride
        : options.alertDomainDuplicateCoverage
        ? [
            {
              ...backupRequests[0],
              artifact_id: null,
              id: "fixture-backup-01",
              status: "execution_failed",
            },
          ]
        : options.recordPagesSaturated
          ? [
              ...backupRequests,
              ...Array.from(
                { length: 1_000 - backupRequests.length },
                (_, index) => ({
                  ...backupRequests[0],
                  client_id: "agent-fra-02",
                  id: `a0000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
                }),
              ),
            ]
          : backupRequests,
      bulkResolveFailureFixture: options.bulkResolveFailure ?? false,
      configurationSourceApplyFailureFixture:
        options.configurationSourceApplyFailure ?? false,
      configurationSourceSyncFailureFixture:
        options.configurationSourceSyncFailure ?? false,
      dashboardOverviewFixture: dashboardOverview,
      dashboardLatestSampleAtOverrideFixture:
        options.dashboardLatestSampleAtOverride ?? null,
      dashboardCountsTruncatedFixture:
        options.dashboardCountsTruncated ?? false,
      dashboardSummaryOverrideFixture: options.dashboardSummaryOverride ?? null,
      systemDashboardFixture: systemDashboard,
      configurationPresetsFixture: configurationPresets,
      configurationSourcesFixture: configurationSources,
      networkAdapterDefinitionsFixture: options.networkAdapterDefinitionsOverride ?? networkAdapterDefinitions,
      runtimeConfigApplyStatesFixture: runtimeConfigApplyStates,
      failNextApplication: options.failNextApplication ?? {},
      runtimeConfigDefaultsFixture: runtimeConfigDefaults,
      runtimeFieldSchemaFixture: runtimeFieldSchema(),
      runtimeTunnelForcedFieldsFixture: runtimeTunnelForcedFields,
      runtimeConfigApplyFailureFixture:
        options.runtimeConfigApplyFailure ?? false,
      runtimeConfigBulkPreviewStateDriftFixture:
        options.runtimeConfigBulkPreviewStateDrift ?? false,
      runtimeConfigBulkNoOpClientIdsFixture:
        options.runtimeConfigBulkNoOpClientIds ?? [],
      runtimeConfigBulkStorageOnlyClientIdsFixture:
        options.runtimeConfigBulkStorageOnlyClientIds ?? [],
      runtimeConfigShadowedOverrideClientIdsFixture:
        options.runtimeConfigShadowedOverrideClientIds ?? [],
      runtimeConfigWorkspaceRefreshFailureAfterApplyFixture:
        options.runtimeConfigWorkspaceRefreshFailureAfterApply ?? false,
      runtimeConfigPatchGeneratorsFixture: runtimeConfigPatchGenerators,
      jobCommandTypeByOperationTypeFixture: JOB_COMMAND_TYPE_BY_OPERATION_TYPE,
      commandTemplatesFixture: options.commandTemplatesOverride ?? commandTemplates,
      clientKeyRevocationsFixture: options.clientKeyRevocationsOverride ?? clientKeyRevocations,
      keyLifecycleReportFixture: keyLifecycleReport,
      fleetAlertNotificationChannelsFixture:
        options.fleetAlertNotificationChannelsOverride ??
        fleetAlertNotificationChannels,
      requireRegisteredUpdates: options.requireRegisteredUpdates,
      fleetSnapshotAfterDeleteDelayMsFixture:
        options.fleetSnapshotAfterDeleteDelayMs ?? 0,
      holdInitialFleetSnapshotsFixture:
        options.holdInitialFleetSnapshots ?? false,
      holdInitialHomeSnapshotFixture: options.holdInitialHomeSnapshot ?? false,
      homeSnapshotSourceFailureFixture:
        options.homeSnapshotSourceFailure ?? null,
      fleetAlertNotificationsFixture: options.alertEvidenceSaturated
        ? Array.from({ length: 200 }, (_, index) => ({
            ...fleetAlertNotifications[0],
            id: `fdfdfdfd-aaaa-4aaa-8aaa-${String(index).padStart(12, "0")}`,
          }))
        : options.realisticAlerts
          ? realisticNotifications
          : fleetAlertNotifications,
      fleetAlertNotificationsTruncatedFixture:
        options.alertEvidenceSaturated === true,
      fleetAlertPoliciesFixture: options.realisticAlerts
        ? realisticRules
        : fleetAlertPolicies,
      fleetAlertHistoryFixture: options.fleetAlertHistorySaturated
        ? Array.from({ length: 403 }, (_, index) => ({
            ...fleetAlertHistory[fleetAlertHistory.length - 1],
            client_id:index===402 ? "agent-nyc-03" : "agent-fra-02",
            title:"Simultaneous alert "+index,
            id: `fleet-alert-history-${String(index).padStart(3, "0")}`,
          }))
        : options.realisticAlerts
          ? realisticAlertHistory
          : fleetAlertHistory,
      fleetAlertHistoryTruncatedFixture:
        options.fleetAlertHistorySaturated ?? false,
      fleetAlertEventReviewFailureFixture:
        options.fleetAlertEventReviewFailure ?? false,
      fleetAlertEventReviewRefreshAddsNewFixture:
        options.fleetAlertEventReviewRefreshAddsNew ?? false,
      fleetAlertEventsFixture: options.fleetAlertEmptyTruncated
        ? []
        : options.fleetAlertEventReviewSaturated
          ? saturatedFleetAlertEvents.map((alert, index) =>
              index === 0
                ? {
                    ...alert,
                    operator_state: "open",
                    state_actor_id: null,
                    state_reason: "stale review-feed triage",
                    state_revision: 1,
                    state_updated_at: "2026-06-02T09:59:00Z",
                  }
                : alert,
            )
          : [
              ...(options.realisticAlerts
                ? realisticAlerts
                : fleetAlerts
              ).filter((alert) => alert.record_kind === "event"),
              ...(options.alertScopedGlobalCoverage
                ? [scopedGlobalFleetAlert]
                : []),
              ...(options.alertLifecycleMalformed ? [unreadableEvent] : []),
            ],
      // The control plane always says whether the list was cut off.
      fleetAlertsTruncatedFixture: Boolean(
        options.fleetAlertEventReviewFailure ||
          (options.ongoingAlertCount ?? 0)>200 ||
          options.fleetAlertEventReviewSaturated ||
          options.fleetAlertEmptyTruncated ||
          options.recordPagesSaturated,
      ),
      fleetAlertSourceFailureFixture: options.fleetAlertSourceFailure ?? null,
      fleetAlertStateFailureFixture: options.fleetAlertStateFailure ?? false,
      fleetAlertStatesFixture: fleetAlertStates,
      fleetAlertsFixture: options.ongoingAlertCount
        ? Array.from({length:options.ongoingAlertCount},(_,index)=>({
            ...fleetAlerts[0], id:"ongoing-"+index,
            record_kind:"condition", operator_state:"open",
            title:"Ongoing condition "+index, detail:"Condition "+index,
            client_id:index===options.ongoingAlertCount!-1?"agent-nyc-03":"agent-fra-02",
          }))
        : options.fleetAlertEmptyTruncated
        ? []
        : options.fleetAlertEventReviewSaturated
          ? saturatedFleetAlertEvents.slice(0, 200)
          : options.realisticAlerts
            ? realisticAlerts
          : options.alertScopedGlobalCoverage
            ? [...fleetAlerts, scopedGlobalFleetAlert]
            : options.alertDomainDuplicateCoverage
              ? fleetAlerts.filter(
                  (alert) =>
                    alert.target_id !== "fixture-backup-01" &&
                    alert.target_id !== "fixture-update-job-01",
                )
              : options.alertLifecycleMalformed
                ? [
                    unreadableEvent,
                    {
                      ...fleetAlerts[5],
                      id: "fleet-alert-malformed-policy-condition",
                      lifecycle: {
                        ...fleetAlerts[5].lifecycle,
                        last_confirmed_at: "2026-06-01T09:59:00Z",
                      },
                      operator_state: "open",
                      title: "Malformed policy lifecycle fixture",
                    },
                  ]
                : options.alertStateCoverage
                  ? [
                      {
                        ...fleetAlerts[5],
                        id: "fleet-alert-state-open",
                        operator_state: "open",
                        severity: "warning",
                        title: "Open daily alert",
                      },
                      {
                        ...fleetAlerts[5],
                        escalation_level: 1,
                        id: "fleet-alert-state-escalated",
                        operator_state: "escalated",
                        severity: "critical",
                        title: "Escalated daily alert",
                      },
                      {
                        ...fleetAlerts[5],
                        id: "fleet-alert-state-muted",
                        muted_until_unix: 1_900_000_000,
                        operator_state: "muted",
                        severity: "critical",
                        title: "Muted daily alert",
                      },
                      {
                        ...fleetAlerts[4],
                        id: "fleet-alert-state-acknowledged",
                        title: "Acknowledged daily alert",
                      },
                    ]
                  : options.fleetAlertBulkScale
                    ? Array.from({ length: 125 }, (_, index) => ({
                        ...fleetAlerts[0],
                        id: `fleet-alert-bulk-${String(index).padStart(3, "0")}`,
                        state_actor_id: null,
                        state_reason: null,
                        state_revision: 0,
                        state_updated_at: null,
                        target_id: `agent-fra-02:bulk-${index}`,
                        title: `Bulk alert ${String(index).padStart(3, "0")}`,
                      }))
                    : options.recordPagesSaturated
                      ? [
                          ...fleetAlerts,
                          ...Array.from(
                            { length: 200 - fleetAlerts.length },
                            (_, index) => ({
                              ...fleetAlerts[0],
                              id: `fleet-alert-filler-${String(index).padStart(3, "0")}`,
                              target_id: `agent-fra-02:filler-${index}`,
                            }),
                          ),
                        ]
                      : fleetAlerts,
      policyAlertsFixture: options.alertEvidenceSaturated
        ? Array.from({ length: 200 }, (_, index) => ({
            ...policyAlerts[0],
            id: `policy-alert-saturated-${String(index).padStart(3, "0")}`,
          }))
        : policyAlerts,
      currentPolicyAlertsFixture: options.alertEvidenceSaturated
        ? Array.from({ length: 200 }, (_, index) => ({
            ...policyAlerts[0],
            id: `policy-alert-saturated-${String(index).padStart(3, "0")}`,
          }))
        : [policyAlerts[0]],
      currentPolicyAlertsTruncatedFixture: options.alertEvidenceSaturated,
      policyAlertsTruncatedFixture: options.alertEvidenceSaturated === true,
      policyDryRunFixture,
      portForwardRulesFixture: portForwardRules,
      fileTransferSourceArtifactsFixture:
        options.fileTransferSourceArtifactsOverride ??
        fileTransferSourceArtifacts,
      fileTransfersFixture:
        options.fileTransfersOverride ??
        (options.recordPagesSaturated
          ? [
              ...fileTransfers,
              ...Array.from(
                { length: 200 - fileTransfers.length },
                (_, index) => ({
                  ...fileTransfers[1],
                  session_id: `70000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
                }),
              ),
            ]
          : fileTransfers),
      historyRetentionPoliciesFixture: historyRetentionPolicies,
      hostProcessInventoryFixture: hostProcessInventory("agent-sfo-01"),
      hostPackageUpdatePlansFixture:
        options.hostPackageUpdatePlansOverride ?? hostPackageUpdatePlans(),
      hostServiceInventoryFixture:
        options.hostServiceInventoryOverride ??
        hostServiceInventory("agent-sfo-01"),
      hostStorageInventoryFixture:
        options.hostStorageInventoryOverride ??
        hostStorageInventory("agent-sfo-01"),
      jobApprovalsFixture: jobApprovals,
      jobRolloutsFixture: options.jobRolloutsOverride ?? jobRollouts,
      jobTargetDelayMsFixture: options.jobTargetDelayMs ?? 0,
      monitoringCardsDelayMsFixture: options.monitoringCardsDelayMs ?? 0,
      monitoringCardsOverrideFixture: options.monitoringCardsOverride ?? null,
      monitoringNetworkRateExpectedOverrideFixture:
        options.monitoringNetworkRateExpectedOverride,
      monitoringPingStateCoverageFixture:
        options.monitoringPingStateCoverage ?? false,
      monitoringRangeOverrideFixture: options.monitoringRangeOverride ?? null,
      networkSpeedSecondDispatchFailureFixture:
        options.networkSpeedSecondDispatchFailure ?? false,
      jobRequestsFixture: {
        [networkSpeedJobId]: {
          operation: {
            type: "network_speed_test",
            plan_id: tunnelPlans[0].id,
            plan: tunnelPlans[0].plan,
            server_side: "left",
            duration_secs: 3,
            max_bytes: 16777216,
            rate_limit_kbps: 100000,
            port: 5201,
            connect_timeout_ms: 3000,
          },
        },
        ...options.jobRequestsOverride,
      },
      jobOutputsFixture: { ...networkJobOutputs, ...options.jobOutputsOverride },
      jobTargetsFixture: {
        ...(options.realisticAlerts ? realisticJobTargets : {}),
        ...options.jobTargetsOverride,
      },
      jobsFixture: options.jobsOverride
        ? options.jobsOverride
        : options.alertDomainDuplicateCoverage
        ? [
            ...networkJobs,
            {
              ...networkJobs[1],
              command_type: "agent_update",
              completed_at: "2026-06-02T09:51:00Z",
              created_at: "2026-06-02T09:40:00Z",
              id: "fixture-update-job-01",
              status: "control_timeout",
              target_count: 1,
            },
          ]
        : networkJobs,
      networkObservationsFixture: networkObservations,
      networkObservationFieldsFixture: NETWORK_OBSERVATION_FIELDS,
      ospfRecommendationsFixture: ospfRecommendations,
      ospfUpdatePlansFixture:
        options.ospfUpdatePlansOverride ?? ospfUpdatePlans,
      networkTrendsFixture: networkTrends,
      accessBulkCoverageFixture: options.accessBulkCoverage ?? false,
      operatorPreferencesFixture: operatorPreferences,
      operatorAuthEventsFixture: options.operatorAuthEventsOverride ?? null,
      operatorSessionsFixture: options.operatorSessionsOverride ?? null,
      gatewaySessionsFixture: options.gatewaySessionsOverride ?? [],
      operatorRoleOverrideFixture: options.operatorRoleOverride ?? "admin",
      operatorScopesOverrideFixture: options.operatorScopesOverride ?? null,
      privilegeVerificationDelayMsFixture:
        options.privilegeVerificationDelayMs ?? 0,
      privilegeVerificationFailureFixture:
        options.privilegeVerificationFailure ?? null,
      schedulePrivilegeVerifierKeyFixture: schedulePrivilegeVerifierKey,
      processSupervisorInventoryFixture: processSupervisorInventory,
      schedulesFixture: options.schedulesOverride ?? schedules,
      migrationLinksFixture: options.migrationLinksOverride ?? [],
      restorePlansFixture: options.restorePlansOverride ?? [],
      storedAuthSessionFixture: options.storedAuthSession ?? false,
      summaryFixture: summary,
      suiteConfigRedactedFixture: suiteConfigRedacted,
      suiteConfigKeysFixture: suiteConfigKeys,
      suiteConfigTomlFixture: suiteConfigToml,
      suiteConfigValidationFixture: suiteConfigValidation,
      tagsFixture: tags,
      tagOrderStateOverrideFixture: options.tagOrderStateOverride ?? null,
      tagOrderUpdateDelayMsFixture: options.tagOrderUpdateDelayMs ?? 0,
      tagOrderUpdateFailureFixture: options.tagOrderUpdateFailure ?? false,
      telemetryFailurePathFixture: options.telemetryFailurePath ?? null,
      telemetryNetworkRateScalesFixture: options.telemetryNetworkRateScales ?? [
        1,
      ],
      terminalSessionsFixture:
        options.terminalSessionsOverride ?? terminalSessions,
      totpSetupDelayMsFixture: options.totpSetupDelayMs ?? 0,
      totpSetupOperatorIdOverrideFixture:
        options.totpSetupOperatorIdOverride ?? null,
      totpSetupSwitchSessionFixture: options.totpSetupSwitchSession ?? false,
      topologyGraphFixture: topologyGraph,
      trafficAfterRuleChange: options.trafficAfterRuleChange,
      trafficAccountingFixture: trafficAccounting,
      trafficAccountingOverride: options.trafficAccountingOverride,
      tunnelPlansFixture: options.adapterTunnelPlans ?? tunnelPlans,
      portSpeedRulesDelayMsFixture: options.portSpeedRulesDelayMs ?? 0,
      vpsRulesApplyDelayMsFixture: options.vpsRulesApplyDelayMs ?? 0,
      vpsRulesEffectiveDelayMsByClientFixture:
        options.vpsRulesEffectiveDelayMsByClient ?? {},
      vpsRulesEffectiveFailureClientIdsFixture:
        options.vpsRulesEffectiveFailureClientIds ?? [],
      vpsRulesEffectiveGatedClientIdsFixture:
        options.vpsRulesEffectiveGatedClientIds ?? [],
      vpsRuleValuesFixture: [
        ...vpsRuleValues,
        ...(options.portSpeedRulesOverride ?? []),
        ...(options.vpsRuleValuesAdditional ?? []),
      ],
      webhookDeliveriesFixture: options.realisticAlerts
        ? realisticWebhookDeliveries
        : webhookDeliveries,
      webhookRulesFixture: options.realisticAlerts
        ? realisticWebhooks
        : webhookRules,
    },
  );
  await installTransferJobApiMock(page);
  await installStoredFilesMock(page);
}
