import { expect, test } from "@playwright/test";
import { metricById } from "../src/monitoring/metrics";
import {
  attentionRows,
  buildServerRows,
  elapsed,
  networkTotal,
  serverCounts,
  type ServerRow,
  type ServerRowSources,
} from "../src/servers/serverRow";
import type {
  AgentView,
  BackupRequestRecord,
  CurrentPingView,
  FleetAlertRecord,
  MonitoringCardView,
  TelemetryNetworkRateRecord,
  TelemetryRollupRecord,
  TrafficAccountingRecord,
  VpsRuleValueRecord,
} from "../src/types";

const NOW = Date.parse("2026-06-01T12:00:00Z");

function ago(seconds: number): string {
  return new Date(NOW - seconds * 1000).toISOString();
}

function server(id: string, part: Partial<AgentView> = {}): AgentView {
  return {
    capabilities: {
      can_apply_process_limits: true,
      can_attempt_privileged_ops: true,
      can_manage_runtime_tunnels: true,
      max_job_timeout_secs: 3600,
      privilege_mode: "root",
    },
    display_name: id,
    id,
    last_seen_at: ago(5),
    status: "online",
    tags: [],
    ...part,
  };
}

function rollup(
  client_id: string,
  part: Partial<TelemetryRollupRecord> = {},
): TelemetryRollupRecord {
  return {
    bucket_secs: 60,
    bucket_start: ago(60),
    client_id,
    connections_observed_at: ago(10),
    connections_sample_count: 1,
    cpu_cores_max: 4,
    cpu_load_15_avg: 0.2,
    cpu_load_15_max: 0.2,
    cpu_load_1_avg: 0.4,
    cpu_load_1_max: 0.4,
    cpu_load_5_avg: 0.3,
    cpu_load_5_max: 0.3,
    cpu_usage_avg: 0.12,
    cpu_usage_sample_count: 1,
    disk_available_bytes_avg: 20,
    disk_available_bytes_min: 20,
    disk_sample_count: 1,
    disk_total_bytes_max: 100,
    disk_used_ratio_avg: 0.8,
    disk_used_ratio_max: 0.8,
    latest_observed_at: ago(10),
    memory_available_bytes_avg: 5,
    memory_available_bytes_min: 5,
    memory_total_bytes_max: 10,
    memory_used_ratio_avg: 0.5,
    memory_used_ratio_max: 0.5,
    sample_count: 1,
    swap_available_bytes_avg: null,
    swap_available_bytes_min: null,
    swap_sample_count: 0,
    swap_total_bytes_max: null,
    swap_used_ratio_avg: null,
    swap_used_ratio_max: null,
    tcp_sockets_latest: 7,
    udp_sockets_latest: 3,
    updated_at: ago(10),
    ...part,
  };
}

function rate(
  client_id: string,
  networkInterface: string,
  part: Partial<TelemetryNetworkRateRecord> = {},
): TelemetryNetworkRateRecord {
  return {
    bucket_secs: 60,
    bucket_start: ago(60),
    client_id,
    interface: networkInterface,
    rx_bps_avg: 800,
    rx_bytes_avg: 100,
    rx_bytes_delta: 100,
    sample_count: 1,
    tx_bps_avg: 1600,
    tx_bytes_avg: 200,
    tx_bytes_delta: 200,
    updated_at: ago(10),
    ...part,
  };
}

function alert(
  client_id: string,
  part: Partial<FleetAlertRecord> = {},
): FleetAlertRecord {
  return {
    category: "job",
    client_id,
    detail: "",
    escalation_level: 0,
    evidence: {},
    id: `alert-${client_id}-${part.severity ?? "critical"}-${part.category ?? "job"}`,
    lifecycle: {
      last_confirmed_at: ago(10),
      resolution_actor_id: null,
      resolution_note: null,
      resolution_reason: null,
      resolved_at: null,
      state: "persisting",
      trigger_generation: 1,
      triggered_at: ago(600),
    },
    muted_until_unix: null,
    observed_at: ago(10),
    operator_state: "open",
    record_kind: "condition",
    severity: "critical",
    state_actor_id: null,
    state_reason: null,
    state_revision: 1,
    state_updated_at: null,
    status: "active",
    target_id: client_id,
    target_kind: "agent",
    title: "Something",
    ...part,
  };
}

function traffic(
  client_id: string,
  part: Partial<TrafficAccountingRecord> = {},
): TrafficAccountingRecord {
  return {
    client_id,
    counter_epochs_seen: 1,
    cycle_end: null,
    cycle_percent: 10,
    cycle_start: null,
    diagnostic_rx_bytes: 0,
    diagnostic_total_bytes: 0,
    diagnostic_tx_bytes: 0,
    incomplete_reasons: [],
    last_sample_at: ago(60),
    latest_rx_bytes: 0,
    latest_total_bytes: 0,
    latest_tx_bytes: 0,
    quota_rx_bytes: null,
    quota_total_bytes: 1000,
    quota_tx_bytes: null,
    reset_day: 1,
    reset_hour: 0,
    rx_bytes: 40,
    selector_breakdown: [],
    selector_hash: "hash",
    selectors: ["eth0"],
    state: "ok",
    total_bytes: 100,
    tx_bytes: 60,
    updated_at: ago(60),
    ...part,
  };
}

function ping(part: Partial<CurrentPingView> = {}): CurrentPingView {
  return {
    checked_at: ago(30),
    enabled: true,
    generation: 1,
    latency_avg_ms: 42,
    loss_ratio: 0,
    reason: null,
    state: "ok",
    status: null,
    target_id: "ping-1",
    target_name: "hkg-1",
    ...part,
  };
}

function card(
  client: AgentView,
  part: Partial<MonitoringCardView> = {},
): MonitoringCardView {
  return {
    billing: null,
    client,
    network: [],
    network_history: [],
    network_rate_expected: false,
    port_speed: null,
    primary_ping: null,
    primary_ping_history: [],
    product_name: null,
    projection_checked_at: ago(0),
    projection_pending_since: null,
    resource_history: [],
    resources: null,
    system_information: null,
    traffic: traffic(client.id, {
      reset_day: null,
      selectors: [],
      state: "incomplete",
    }),
    ...part,
  };
}

function rows(part: Partial<ServerRowSources>): ServerRow[] {
  return buildServerRows({
    alerts: [],
    alertsCapped: false,
    alertsKnown: true,
    backups: [],
    cards: new Map(),
    cardsCurrent: true,
    metricsKnown: true,
    nameMode: "name",
    now: NOW,
    rates: [],
    rollups: (part.servers ?? []).map((item) => rollup(item.id)),
    rules: [],
    rulesKnown: true,
    servers: [],
    traffic: [],
    uptimes: [],
    ...part,
  });
}

function reasonsOf(part: Partial<ServerRowSources>): string[] {
  return rows(part)[0].reasons.map((reason) => reason.text);
}

test("a healthy server says nothing, also when optional things are not set up", () => {
  const one = server("v-1");
  expect(
    reasonsOf({
      cards: new Map([[one.id, card(one, { primary_ping: null })]]),
      servers: [one],
      traffic: [
        traffic("v-1", {
          cycle_percent: null,
          incomplete_reasons: [
            "traffic.reset_day missing",
            "traffic.selectors missing",
          ],
          reset_day: null,
          selectors: [],
          state: "incomplete",
        }),
      ],
    }),
  ).toEqual([]);
});

test("the list starts with the worst problem, so a critical alert beats a server that never connected", () => {
  const servers = [
    server("never", { last_seen_at: null, status: "never" }),
    server("alerted"),
    server("off", { last_seen_at: ago(7200), status: "disconnected" }),
    server("fine"),
    server("full"),
    server("revoked", { status: "revoked" }),
  ];
  const attention = attentionRows(
    rows({
      alerts: [alert("alerted")],
      servers,
      traffic: [traffic("full", { cycle_percent: 104.4 })],
    }),
  );
  expect(attention.map((row) => [row.id, row.reasons[0].text])).toEqual([
    ["revoked", "Access revoked"],
    ["off", "Offline for 2 h"],
    ["alerted", "Something"],
    ["full", "Traffic 104% of quota"],
    ["never", "Never connected"],
  ]);
});

test("nothing amber is ever listed above something red", () => {
  const attention = attentionRows(
    rows({
      alerts: [alert("alerted")],
      servers: [
        server("a-stale", { status: "stale" }),
        server("alerted"),
        server("full"),
        server("off", { last_seen_at: ago(7200), status: "offline" }),
      ],
      traffic: [traffic("full", { cycle_percent: 104.4 })],
    }),
  );
  const tones = attention.map((row) => row.reasons[0].tone);
  expect(tones).toEqual(["bad", "bad", "bad", "warn"]);
});

test("equal problems are ordered by name with numbers in order, then by ID", () => {
  const off = { last_seen_at: ago(7200), status: "offline" };
  const attention = attentionRows(
    rows({
      servers: [
        server("v-9", { ...off, display_name: "web-10" }),
        server("v-10", { ...off, display_name: "web-2" }),
        server("v-2", { ...off, display_name: "web-2" }),
      ],
    }),
  );
  expect(attention.map((row) => row.id)).toEqual(["v-2", "v-10", "v-9"]);
});

test("a suspended server is expected to be offline and never asks for attention", () => {
  const [row] = rows({
    alerts: [alert("v-1")],
    servers: [server("v-1", { last_seen_at: ago(9000), status: "suspended" })],
  });
  expect(row.reasons).toEqual([]);
  expect(row.state.tone).toBe("off");
});

test("an offline server names the outage once and keeps unrelated alerts", () => {
  expect(
    reasonsOf({
      alerts: [
        alert("v-1", { category: "agent_status" }),
        alert("v-1", { category: "backup", severity: "warning" }),
      ],
      rollups: [],
      servers: [
        server("v-1", { last_seen_at: ago(3 * 86_400), status: "offline" }),
      ],
    }),
  ).toEqual(["Offline for 3 d", "Something"]);
});

test("alerts that wait for nobody do not count", () => {
  const one = server("v-1");
  expect(
    reasonsOf({
      alerts: [
        alert("v-1", { operator_state: "acknowledged" }),
        alert("v-1", { operator_state: "muted" }),
        alert("v-1", { severity: "info" }),
      ],
      servers: [one],
    }),
  ).toEqual([]);
  expect(
    reasonsOf({ alerts: [alert("v-1")], alertsKnown: false, servers: [one] }),
  ).toEqual([]);
});

test("one alert says what it is about, several are counted", () => {
  const one = server("v-1");
  const urgent = { operator_state: "escalated", severity: "info" };
  expect(
    reasonsOf({
      alerts: [
        alert("v-1", { title: "Tunnel adapter status failed" }),
        alert("v-1", { severity: "warning", title: "Certificate expires" }),
      ],
      servers: [one],
    }),
  ).toEqual(["Tunnel adapter status failed", "Certificate expires"]);
  expect(
    reasonsOf({
      alerts: [alert("v-1"), alert("v-1"), alert("v-1", urgent)],
      servers: [one],
    }),
  ).toEqual(["3 critical alerts"]);
  expect(
    reasonsOf({
      alerts: [alert("v-1", urgent), alert("v-1", urgent)],
      servers: [one],
    }),
  ).toEqual(["2 urgent alerts"]);
  expect(
    reasonsOf({
      alerts: [alert("v-1"), alert("v-1")],
      alertsCapped: true,
      servers: [one],
    }),
  ).toEqual(["2+ critical alerts"]);
});

test("missing metrics are a problem only after metrics were read once", () => {
  const one = server("v-1");
  expect(
    reasonsOf({ metricsKnown: false, rollups: [], servers: [one] }),
  ).toEqual([]);
  expect(reasonsOf({ rollups: [], servers: [one] })).toEqual([
    "No metrics yet",
  ]);
  expect(
    reasonsOf({
      cards: new Map([[one.id, card(one, { network_rate_expected: true })]]),
      servers: [one],
    }),
  ).toEqual(["Some metrics missing"]);
  expect(
    reasonsOf({
      cards: new Map([[one.id, card(one, { network_rate_expected: false })]]),
      servers: [one],
    }),
  ).toEqual([]);
});

test("metrics count as delayed after ten seconds, unless the cards themselves are old", () => {
  const one = server("v-1");
  const late = (seconds: number) =>
    new Map([
      [
        one.id,
        card(one, {
          projection_checked_at: ago(0),
          projection_pending_since: ago(seconds),
        }),
      ],
    ]);
  expect(reasonsOf({ cards: late(10), servers: [one] })).toEqual([]);
  expect(reasonsOf({ cards: late(11), servers: [one] })).toEqual([
    "Metrics delayed",
  ]);
  expect(
    reasonsOf({ cards: late(11), cardsCurrent: false, servers: [one] }),
  ).toEqual([]);
});

test("ping problems are named; a paused or new target is not a problem", () => {
  const one = server("v-1");
  const withPing = (
    view: CurrentPingView,
    part: Partial<MonitoringCardView> = {},
  ) =>
    reasonsOf({
      cards: new Map([[one.id, card(one, { primary_ping: view, ...part })]]),
      servers: [one],
    });
  expect(withPing(ping())).toEqual([]);
  expect(withPing(ping({ state: "down" }))).toEqual(["Ping fails"]);
  expect(withPing(ping({ state: "error" }))).toEqual(["Ping fails"]);
  expect(withPing(ping({ loss_ratio: 0.12, state: "degraded" }))).toEqual([
    "Packet loss 12%",
  ]);
  expect(withPing(ping({ enabled: false, state: "disabled" }))).toEqual([]);
  expect(withPing(ping({ checked_at: null, state: "pending" }))).toEqual([]);
  expect(withPing(ping({ checked_at: ago(181) }))).toEqual([
    "Ping check overdue",
  ]);
  // The control plane read this card three minutes ago, when the check was new.
  expect(
    withPing(ping({ checked_at: ago(200) }), {
      projection_checked_at: ago(180),
    }),
  ).toEqual([]);
});

test("traffic is a problem when it is over quota or half set up, not when nobody asked for it", () => {
  const one = server("v-1");
  const withTraffic = (
    part: Partial<TrafficAccountingRecord>,
    status = "online",
  ) =>
    rows({
      servers: [server("v-1", { status })],
      traffic: [traffic("v-1", part)],
    })[0];
  expect(withTraffic({ cycle_percent: 100 }).reasons).toEqual([]);
  expect(withTraffic({ cycle_percent: 104 }).traffic.over).toBe(true);
  expect(withTraffic({ cycle_percent: 100.01 }).reasons[0].text).toBe(
    "Traffic >100% of quota",
  );
  const missing = withTraffic({
    incomplete_reasons: ["eth0+tx sample missing"],
    state: "incomplete",
  });
  expect(missing.reasons.map((reason) => [reason.text, reason.detail])).toEqual(
    [["Traffic counting incomplete", "eth0 has not reported traffic yet"]],
  );
  expect(
    withTraffic({
      incomplete_reasons: ["traffic.selectors missing"],
      selectors: [],
      state: "incomplete",
    }).reasons,
  ).toEqual([]);
  const quiet = { incomplete_reasons: ["eth0 sample stale"], state: "stale" };
  expect(withTraffic(quiet).reasons.map((reason) => reason.text)).toEqual([
    "No recent traffic data",
  ]);
  expect(
    withTraffic(quiet, "suspended").reasons.concat(
      withTraffic(quiet, "never").reasons.filter(
        (reason) => reason.code !== "never_connected",
      ),
    ),
  ).toEqual([]);
  expect(rows({ servers: [one] })[0].traffic.state).toBe("unknown");
});

test("the limiting quota names its direction and its own numbers", () => {
  const [row] = rows({
    servers: [server("v-1")],
    traffic: [
      traffic("v-1", {
        cycle_percent: 60,
        quota_total_bytes: -1,
        quota_tx_bytes: 100,
        tx_bytes: 60,
      }),
    ],
  });
  expect(row.traffic).toMatchObject({
    direction: "TX",
    percent: 60,
    quotaBytes: 100,
    unlimited: false,
    usedBytes: 60,
  });
});

test("only the newest backup of a server counts", () => {
  const backup = (id: string, status: string, age: number) =>
    ({
      client_id: "v-1",
      created_at: ago(age),
      id,
      status,
    }) as BackupRequestRecord;
  const failed = backup("a", "execution_failed", 900);
  const done = backup("b", "artifact_metadata_recorded", 60);
  const servers = [server("v-1")];
  expect(reasonsOf({ backups: [failed, done], servers })).toEqual([]);
  expect(
    reasonsOf({ backups: [done, backup("c", "execution_failed", 5)], servers }),
  ).toEqual(["Last backup failed"]);
  // An alert about it already names the same problem.
  expect(
    reasonsOf({
      alerts: [
        alert("v-1", {
          category: "backup",
          severity: "warning",
          title: "Backup failed",
        }),
      ],
      backups: [failed],
      servers,
    }),
  ).toEqual(["Backup failed"]);
});

test("the newest measurement wins, whichever read brought it", () => {
  const one = server("v-1");
  const [row] = rows({
    cards: new Map([
      [
        one.id,
        card(one, {
          resources: rollup("v-1", {
            cpu_usage_avg: 0.9,
            latest_observed_at: ago(2),
          }),
          system_information: {
            architecture: "x86_64",
            cpu_model: null,
            kernel_release: null,
            os_name: "Debian 13",
            reported_at: null,
            uptime_observed_at: ago(2),
            uptime_secs: 500,
            virtualization: null,
          },
          traffic: traffic("v-1", { cycle_percent: 70, updated_at: ago(2) }),
        }),
      ],
    ]),
    servers: [one],
    traffic: [traffic("v-1", { cycle_percent: 10, updated_at: ago(60) })],
    uptimes: [{ client_id: "v-1", observed_at: ago(60), uptime_secs: 440 }],
  });
  expect(row.metrics.cpuPercent).toBeCloseTo(90);
  expect(row.traffic.percent).toBe(70);
  expect(row.uptime?.seconds).toBe(500);
});

test("speed is the sum over the chosen interfaces of one moment", () => {
  const rule = {
    client_id: "v-1",
    key: "network.rate.interfaces",
    state: "ok",
    value_json: {
      mode: "exact",
      selectors: [
        {
          canonical: "eth0",
          direction: "total",
          interface: "eth0",
          source: "host",
        },
        {
          canonical: "eth1",
          direction: "total",
          interface: "eth1",
          source: "host",
        },
      ],
    },
  } as unknown as VpsRuleValueRecord;
  const [row] = rows({
    rates: [
      rate("v-1", "eth0"),
      rate("v-1", "eth0", { bucket_start: ago(120), rx_bps_avg: 999_999 }),
      rate("v-1", "eth1", { bucket_start: ago(600) }),
      rate("v-1", "docker0"),
    ],
    rules: [rule],
    servers: [server("v-1")],
  });
  expect(row.network).toMatchObject({
    expected: true,
    interfaces: ["eth0"],
    rxBps: 800,
    txBps: 1600,
  });
});

test("ranking by network excludes stale data and one-sided measurements", () => {
  const [online] = rows({ servers: [server("v-1")] });
  const network = { ...online.network, rxBps: 0, txBps: 120 };
  expect(networkTotal({ ...online, network })).toBe(120);
  expect(networkTotal({ ...online, network: { ...network, rxBps: null } })).toBeNull();
  const [offline] = rows({ servers: [server("v-1", { status: "offline" })] });
  expect(networkTotal({ ...offline, network })).toBeNull();
});

test("unknown values stay unknown instead of becoming zero", () => {
  const [row] = rows({
    rollups: [
      rollup("v-1", {
        connections_sample_count: 0,
        cpu_usage_avg: null,
        disk_sample_count: 0,
        disk_total_bytes_max: 0,
        disk_used_ratio_avg: 0,
      }),
    ],
    servers: [server("v-1")],
  });
  expect(row.metrics).toMatchObject({
    connections: null,
    cpuPercent: null,
    disk: null,
    load1: 0.4,
  });
  expect(row.network).toMatchObject({ rxBps: null, txBps: null });
});

test("a full bar is colored, and still nothing asks for attention", () => {
  const tonesAt = (
    cpu: number,
    memory: number,
    load: number,
    share: number,
    status = "online",
  ) => {
    const [row] = rows({
      rollups: [
        rollup("v-1", {
          cpu_cores_max: 2,
          cpu_load_1_avg: load,
          cpu_usage_avg: cpu,
          memory_used_ratio_avg: memory,
        }),
      ],
      servers: [server("v-1", { status })],
      traffic: [traffic("v-1", { cycle_percent: share })],
    });
    const { cpu: ofCpu, load: ofLoad, memory: ofMemory, traffic: used } = row.tones;
    return { asks: row.reasons.length, values: [ofCpu, ofMemory, ofLoad, used] };
  };
  expect(tonesAt(0.79, 0.5, 1.5, 79)).toEqual({
    asks: 0,
    values: [undefined, undefined, undefined, undefined],
  });
  // Two cores with a load of 2 are busy, not too busy.
  expect(tonesAt(0.8, 0.89, 2, 100)).toEqual({
    asks: 0,
    values: ["warn", "warn", "warn", "warn"],
  });
  expect(tonesAt(0.9, 0.97, 2.1, 80).values).toEqual([
    "bad",
    "bad",
    "bad",
    "warn",
  ]);
  // What an offline server had last does not say how full it is now.
  expect(tonesAt(0.99, 0.99, 9, 10, "offline").values).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
});

test("a value takes the color of an alert only when it is about that value", () => {
  const about = (expression: string, severity: string) =>
    alert("v-1", {
      category: "resource",
      evidence: { policy_rule: { trigger_condition_expression: expression } },
      severity,
    });
  const [row] = rows({
    alerts: [
      about("cpu.utilization_ratio >= 0.9", "warning"),
      about("cpu.utilization_ratio >= 0.99", "critical"),
      about("disk.available_ratio <= 0.05", "warning"),
      about("memory.available_ratio <= 0.05", "info"),
    ],
    rollups: [rollup("v-1", { memory_used_ratio_avg: 0.99 })],
    servers: [server("v-1")],
  });
  expect(row.alerts.tones).toEqual({ cpu: "bad", disk: "warn" });
});

test("state counts add up to the total and attention cuts across them", () => {
  const counts = serverCounts(
    rows({
      alerts: [alert("a")],
      servers: [
        server("a"),
        server("b"),
        server("c", { last_seen_at: null }),
        server("d", { last_seen_at: ago(7200), status: "disconnected" }),
        server("e", { status: "suspended" }),
        server("f", { status: "revoked" }),
        server("g", { status: "never" }),
        server("h", { status: "stale" }),
      ],
    }),
  );
  expect(counts).toEqual({
    attention: 6,
    never: 1,
    offline: 1,
    online: 3,
    other: 1,
    revoked: 1,
    suspended: 1,
    total: 8,
  });
});

test("durations use their largest whole unit", () => {
  expect(elapsed(20_000)).toBe("1 min");
  expect(elapsed(59 * 60_000)).toBe("59 min");
  expect(elapsed(23 * 3_600_000)).toBe("23 h");
  expect(elapsed(48 * 3_600_000)).toBe("2 d");
});

test("the reset instant excludes a previous quota from alerts and live charts", () => {
  const ends = new Date(NOW).toISOString();
  const sources = {
    servers: [server("v-1")],
    traffic: [
      traffic("v-1", {
        cycle_end: ends,
        cycle_start: "2026-05-01T12:00:00Z",
        reset_hour: 12,
        cycle_percent: 105,
        total_bytes: 1050,
        state: "stale",
      }),
    ],
  };
  const last = rows({ ...sources, now: NOW - 1 })[0];
  const next = rows({ ...sources, now: NOW })[0];
  expect(last.traffic.over).toBe(true);
  expect(next.traffic).toMatchObject({
    state: "period_ended",
    over: false,
    percent: null,
    usedBytes: null,
  });
  expect(next.reasons).toEqual([]);
  const metric = metricById("traffic")!;
  for (const direction of ["both", "received", "sent"] as const) {
    const extra = { direction, rollup: undefined };
    expect(metric.now(last, extra)).not.toBeNull();
    expect(metric.now(next, extra)).toBeNull();
  }
});
