import { expect, test } from "@playwright/test";
import type { ChartRange } from "../src/components/charts/range";
import {
  overviewGroupName,
  overviewPath,
  overviewScope,
} from "../src/monitoring/fleetOverview";
import {
  fromClientMonitoring,
  fromPublicDetail,
  historyStart,
  type HistoryRange,
  type ServerHistoryData,
} from "../src/monitoring/history";
import {
  performanceCharts,
  pingSeries,
  pingSummaries,
} from "../src/monitoring/historyCharts";
import {
  firstRange,
  historyQuery,
  historyRefreshMs,
  requestPoints,
  roundStep,
} from "../src/monitoring/historyQuery";
import {
  metricById,
  metricLines,
  METRICS,
  type Metric,
} from "../src/monitoring/metrics";
import {
  patchQuery,
  rangeFromQuery,
  rangeQuery,
} from "../src/monitoring/queryState";
import {
  exclusionText,
  groupServers,
  isLeftOut,
  rankServers,
} from "../src/monitoring/ranking";
import { trafficBars } from "../src/monitoring/trafficBars";
import { firstValueAt } from "../src/monitoring/useFirstRange";
import type { ServerRow } from "../src/servers/serverRow";
import type {
  AgentView,
  ClientMonitoringView,
  CurrentPingView,
  PingRollupView,
  PublicMonitoringDetailView,
  TelemetryNetworkRateRecord,
  TelemetryRollupRecord,
} from "../src/types";

const HOUR = 3_600;
const DAY = 86_400;
const T0 = Date.parse("2026-06-01T00:00:00Z") / 1000;

function metric(id: string): Metric {
  const found = metricById(id);
  if (!found) throw new Error(`no metric ${id}`);
  return found;
}

test.describe("asking for a history", () => {
  test("buckets come out in steps people can read", () => {
    expect(roundStep(DAY, 360)).toBe(300);
    expect(roundStep(DAY, 180)).toBe(600);
    expect(roundStep(7 * DAY, 360)).toBe(1_800);
    expect(roundStep(365 * DAY, 360)).toBe(DAY);
    // The API derives its step from the number of points, rounded to minutes.
    for (const window of [
      "15m",
      "1h",
      "8h",
      "1d",
      "7d",
      "30d",
      "90d",
      "180d",
      "1y",
    ] as const) {
      const span = {
        "15m": 900,
        "1h": HOUR,
        "8h": 8 * HOUR,
        "1d": DAY,
        "7d": 7 * DAY,
        "30d": 30 * DAY,
        "90d": 90 * DAY,
        "180d": 180 * DAY,
        "1y": 365 * DAY,
      }[window];
      const points = requestPoints({ window }, 360);
      expect(points).toBeLessThanOrEqual(1_440);
      expect(Math.ceil(span / (points - 1) / 60) * 60).toBe(
        roundStep(span, 360),
      );
    }
  });

  test("a custom range sends its bounds, a preset only its name", () => {
    expect(historyQuery({ window: "15m" }, "ping", 360)).toBe(
      "points=16&projection=ping&window=15m",
    );
    const custom: ChartRange = {
      endUnix: T0 + 100_000,
      startUnix: T0,
      window: "custom",
    };
    const params = new URLSearchParams(historyQuery(custom, "resources", 360));
    expect(params.get("start_unix")).toBe(String(T0));
    expect(params.get("end_unix")).toBe(String(T0 + 100_000));
    expect(params.get("projection")).toBe("resources");
  });

  test("without a choice, charts begin with the range that is not empty", () => {
    const firstWindow = (ageSecs: number | null) =>
      firstRange(ageSecs === null ? null : T0 - ageSecs, T0).window;
    expect(firstWindow(60)).toBe("15m");
    expect(firstWindow(900)).toBe("15m");
    expect(firstWindow(901)).toBe("1h");
    expect(firstWindow(8 * HOUR)).toBe("8h");
    expect(firstWindow(9 * HOUR)).toBe("1d");
    expect(firstWindow(400 * DAY)).toBe("1d");
    // Nothing measured: the usual range, where the next value will appear.
    expect(firstWindow(null)).toBe("1d");

    const times = [T0, T0 + 60, T0 + 120];
    expect(
      firstValueAt(times, [
        { values: [null, undefined, 5] },
        { values: [null, 0, null] },
      ]),
    ).toBe(T0 + 60);
    expect(firstValueAt(times, [{ values: [null, null, null] }])).toBeNull();
    expect(firstValueAt([], [])).toBeNull();
  });

  test("only recent ranges refresh often, and a past one never does", () => {
    expect(historyRefreshMs({ window: "15m" }, 15_000)).toBe(15_000);
    expect(historyRefreshMs({ window: "1h" }, 5_000)).toBe(60_000);
    expect(historyRefreshMs({ window: "30d" }, 5_000)).toBe(300_000);
    expect(
      historyRefreshMs({ endUnix: 2, startUnix: 1, window: "custom" }, 5_000),
    ).toBeNull();
  });
});

function rollup(
  unix: number,
  part: Partial<TelemetryRollupRecord> = {},
): TelemetryRollupRecord {
  return {
    bucket_secs: 60,
    bucket_start: new Date(unix * 1000).toISOString(),
    client_id: "a",
    connections_observed_at: null,
    connections_sample_count: 1,
    cpu_cores_max: 4,
    cpu_load_15_avg: 0.3,
    cpu_load_15_max: 0.3,
    cpu_load_1_avg: 0.5,
    cpu_load_1_max: 0.5,
    cpu_load_5_avg: 0.4,
    cpu_load_5_max: 0.4,
    cpu_usage_avg: 0.25,
    cpu_usage_sample_count: 1,
    disk_available_bytes_avg: 50,
    disk_available_bytes_min: 50,
    disk_sample_count: 1,
    disk_total_bytes_max: 100,
    disk_used_ratio_avg: 0.5,
    disk_used_ratio_max: 0.5,
    latest_observed_at: new Date(unix * 1000).toISOString(),
    memory_available_bytes_avg: 40,
    memory_available_bytes_min: 40,
    memory_total_bytes_max: 100,
    memory_used_ratio_avg: 0.6,
    memory_used_ratio_max: 0.6,
    sample_count: 1,
    swap_available_bytes_avg: null,
    swap_available_bytes_min: null,
    swap_sample_count: 0,
    swap_total_bytes_max: null,
    swap_used_ratio_avg: null,
    swap_used_ratio_max: null,
    tcp_sockets_latest: 10,
    udp_sockets_latest: 5,
    updated_at: new Date(unix * 1000).toISOString(),
    ...part,
  };
}

function rate(
  unix: number,
  name: string,
  rx: number,
  tx: number,
): TelemetryNetworkRateRecord {
  return {
    bucket_secs: 60,
    bucket_start: new Date(unix * 1000).toISOString(),
    client_id: "a",
    interface: name,
    rx_bps_avg: rx,
    rx_bytes_avg: 0,
    rx_bytes_delta: 0,
    sample_count: 1,
    tx_bps_avg: tx,
    tx_bytes_avg: 0,
    tx_bytes_delta: 0,
    updated_at: "",
  };
}

function pingRow(
  unix: number,
  part: Partial<PingRollupView> = {},
): PingRollupView {
  return {
    bucket_secs: 60,
    bucket_start: new Date(unix * 1000).toISOString(),
    client_id: "a",
    generation: 2,
    is_primary: true,
    latency_avg_ms: 10,
    latency_max_ms: 10,
    latency_min_ms: 10,
    latest_checked_at: new Date(unix * 1000).toISOString(),
    latest_reason: null,
    latest_status: "ok",
    loss_ratio_avg: 0,
    loss_ratio_max: 0,
    sample_count: 3,
    success_count: 3,
    target_id: "t1",
    target_name: "Gateway",
    ...part,
  };
}

const target: CurrentPingView = {
  checked_at: null,
  display_color: "#1a73e8",
  display_order: null,
  enabled: true,
  generation: 2,
  latency_avg_ms: 10,
  loss_ratio: 0,
  reason: null,
  state: "ok",
  status: "ok",
  target_id: "t1",
  target_name: "Gateway",
};

function clientView(
  part: Partial<ClientMonitoringView> = {},
): ClientMonitoringView {
  return {
    client: { id: "a" } as AgentView,
    network: [],
    network_current_detail: [],
    ping: [],
    ping_targets: [],
    primary_ping: null,
    product_name: null,
    range: {
      effective_points: 61,
      effective_resolution_secs: 60,
      end_unix: T0 + HOUR,
      points: 61,
      requested_step_secs: 60,
      resolutions: { network: 60, ping: 60, resources: 60, traffic: 60 },
      source: "raw",
      start_unix: T0,
      step_secs: 60,
      window: "1h",
    },
    resources: [],
    system_information: null,
    traffic: null,
    traffic_history: [],
    tunnel_current_detail: [],
    ...part,
  };
}

test.describe("a server's history", () => {
  test("a value that was not measured is null, never zero", () => {
    const data = fromClientMonitoring(
      clientView({
        resources: [
          rollup(T0, {
            cpu_usage_avg: null,
            disk_sample_count: 0,
            disk_used_ratio_avg: 0,
            memory_total_bytes_max: 0,
            memory_used_ratio_avg: 0,
            tcp_sockets_latest: null,
          }),
        ],
      }),
    );
    expect(data.resources?.[0]).toMatchObject({
      cpu: null,
      disk: null,
      memory: null,
      swap: null,
      tcp: null,
      udp: 5,
    });
  });

  test("the row observed last describes a bucket", () => {
    const data = fromClientMonitoring(
      clientView({
        resources: [
          rollup(T0 + 5, { cpu_usage_avg: 0.9 }),
          rollup(T0, { cpu_usage_avg: 0.1 }),
        ],
      }),
    );
    expect(data.resources).toHaveLength(1);
    expect(data.resources?.[0].cpu).toBe(0.9);
  });

  test("interfaces of one server are added up, bucket by bucket", () => {
    const data = fromClientMonitoring(
      clientView({
        network: [
          rate(T0 + 60, "eth0", 5, 1),
          rate(T0, "eth0", 100, 10),
          rate(T0, "eth1", 50, 5),
        ],
      }),
    );
    expect(data.network).toEqual([
      { at: T0, received: 150, sent: 15 },
      { at: T0 + 60, received: 5, sent: 1 },
    ]);
  });

  test("results of an earlier address of a ping target are not mixed in", () => {
    const data = fromClientMonitoring(
      clientView({
        ping: [
          pingRow(T0, { generation: 1, latency_avg_ms: 999 }),
          pingRow(T0 + 60),
        ],
        ping_targets: [target],
        primary_ping: target,
      }),
    );
    expect(
      data.ping?.[0].samples.map((sample) => sample.latency_avg_ms),
    ).toEqual([10]);
    expect(data.ping?.[0].primary).toBe(true);
  });

  test("the order chosen for everyone comes first, then the primary target", () => {
    const named = (
      target_id: string,
      target_name: string,
      display_order: number | null,
    ): CurrentPingView => ({
      ...target,
      display_order,
      target_id,
      target_name,
    });
    const data = fromClientMonitoring(
      clientView({
        ping_targets: [
          named("a", "Alpha", null),
          named("z", "Zulu", null),
          named("m", "Mike", 1),
          named("b", "Bravo", 0),
        ],
        primary_ping: named("z", "Zulu", null),
      }),
    );
    expect(data.ping?.map((entry) => entry.name)).toEqual([
      "Bravo",
      "Mike",
      "Zulu",
      "Alpha",
    ]);
  });

  test("a history begins with the first value of any kind", () => {
    const data = fromClientMonitoring(
      clientView({
        network: [rate(T0 + 120, "eth0", 5, 1)],
        ping: [pingRow(T0 + 60)],
        ping_targets: [target],
        resources: [rollup(T0 + 180)],
      }),
    );
    expect(historyStart(data)).toBe(T0 + 60);
    expect(historyStart(fromClientMonitoring(clientView()))).toBeNull();
  });

  test("a chart names the size a server has now", () => {
    const charts = performanceCharts(
      fromClientMonitoring(
        clientView({
          resources: [
            rollup(T0, { cpu_cores_max: 8, memory_total_bytes_max: 32e9 }),
            rollup(T0 + 60, { cpu_cores_max: 2, memory_total_bytes_max: 8e9 }),
            rollup(T0 + 120, { cpu_cores_max: 0, memory_total_bytes_max: 0 }),
          ],
        }),
      ),
      { timeZone: "UTC", trafficCounted: false },
    );
    const chart = (id: string) => charts.find((entry) => entry.id === id);
    expect(chart("cpu")?.cores).toBe(2);
    expect(chart("memory")?.capacityBytes).toBe(8e9);
  });

  test("traffic counted by former settings is called earlier traffic", () => {
    const view = clientView({
      traffic_history: [
        {
          bucket_secs: 60,
          bucket_start: new Date(T0 * 1000).toISOString(),
          reset_count: 0,
          rx_bytes: 1,
          sample_count: 1,
          total_bytes: 3,
          tx_bytes: 2,
        },
      ],
    });
    const title = (trafficCounted: boolean) =>
      performanceCharts(fromClientMonitoring(view), {
        timeZone: "UTC",
        trafficCounted,
      }).find((chart) => chart.id === "traffic")?.title;
    expect(title(true)).toBe("Traffic per 5 minutes");
    expect(title(false)).toBe("Earlier traffic per 5 minutes");
  });

  test("a shared page keeps apart what is hidden and what is empty", () => {
    const detail = {
      client_key: "k",
      network: [],
      range: clientView().range,
    } as PublicMonitoringDetailView;
    const data = fromPublicDetail(detail, null);
    expect(data.network).toEqual([]);
    expect(data.resources).toBeNull();
    expect(data.traffic).toBeNull();
    expect(data.ping).toBeNull();
  });

  test("charts of hidden groups do not exist, swap only where there is some", () => {
    const empty: ServerHistoryData = {
      network: null,
      ping: null,
      range: fromClientMonitoring(clientView()).range,
      resources: null,
      traffic: [],
    };
    expect(
      performanceCharts(empty, { timeZone: "UTC", trafficCounted: false }),
    ).toEqual([]);
    const charts = performanceCharts(
      fromClientMonitoring(
        clientView({
          resources: [
            rollup(T0, {
              swap_sample_count: 1,
              swap_total_bytes_max: 10,
              swap_used_ratio_avg: 0.2,
            }),
          ],
        }),
      ),
      { timeZone: "UTC", trafficCounted: true },
    );
    expect(charts.map((chart) => chart.id)).toEqual([
      "cpu",
      "load",
      "memory",
      "disk",
      "connections",
      "network",
      "traffic",
    ]);
    expect(
      charts
        .find((chart) => chart.id === "memory")
        ?.series.map((series) => series.label),
    ).toEqual(["Memory", "Swap"]);
  });

  test("the core line appears once the load comes near it", () => {
    const loadChart = (load: number) =>
      performanceCharts(
        fromClientMonitoring(
          clientView({ resources: [rollup(T0, { cpu_load_1_avg: load })] }),
        ),
        { timeZone: null, trafficCounted: false },
      ).find((chart) => chart.id === "load");
    expect(loadChart(0.2)?.thresholds).toBeUndefined();
    expect(loadChart(3)?.thresholds).toEqual([
      { label: "4 cores", labelOnly: true, value: 4 },
    ]);
  });
});

test.describe("ping history", () => {
  const range: HistoryRange = {
    coarse: false,
    endUnix: T0 + 5 * 60,
    startUnix: T0,
    stepSecs: 60,
    trafficStepSecs: 60,
  };

  test("a missed check stays a gap in latency and in loss", () => {
    const data = fromClientMonitoring(
      clientView({
        ping: [
          pingRow(T0, { loss_ratio_avg: 0.5 }),
          pingRow(T0 + 180, { loss_ratio_avg: 0 }),
        ],
        ping_targets: [target],
      }),
    );
    const loss = pingSeries(data.ping ?? [], range, "loss");
    expect(loss.times).toHaveLength(6);
    // The average starts again after a gap instead of reaching across it.
    expect(loss.series[0].values).toEqual([0.5, null, null, 0, null, null]);
    const latency = pingSeries(data.ping ?? [], range, "latency");
    expect(latency.series[0].values).toEqual([10, null, null, 10, null, null]);
  });

  test("loss counts every probe, latency only the answered ones", () => {
    const data = fromClientMonitoring(
      clientView({
        ping: [
          pingRow(T0, {
            latency_avg_ms: 10,
            loss_ratio_avg: 0,
            sample_count: 9,
            success_count: 9,
          }),
          pingRow(T0 + 60, {
            latency_avg_ms: 40,
            loss_ratio_avg: 2 / 3,
            sample_count: 3,
            success_count: 1,
          }),
        ],
        ping_targets: [target],
      }),
    );
    const [summary] = pingSummaries(data.ping ?? []);
    expect(summary.latencyMs).toBeCloseTo(13);
    expect(summary.lossRatio).toBeCloseTo(2 / 12);
  });
});

test.describe("traffic bars", () => {
  const month: HistoryRange = {
    coarse: false,
    endUnix: T0 + 30 * DAY,
    startUnix: T0,
    stepSecs: 7_200,
    trafficStepSecs: 7_200,
  };
  const sample = (at: number, received: number | null, resets = 0) => ({
    at,
    received,
    resets,
    sent: received,
    total: received === null ? null : received * 2,
  });

  test("a month is shown day by day, from the person's midnight", () => {
    const berlin = trafficBars(
      [
        sample(T0 + 20 * HOUR, 1),
        // 22:00 UTC is midnight in Berlin in summer.
        sample(T0 + 22 * HOUR, 10),
        sample(T0 + 26 * HOUR, 100),
      ],
      month,
      "Europe/Berlin",
    );
    expect(berlin.per).toBe("day");
    expect(berlin.times).toEqual([T0 - 2 * HOUR, T0 + 22 * HOUR]);
    expect(berlin.received).toEqual([1, 110]);
    expect(berlin.total).toEqual([2, 220]);
  });

  test("a bar never splits what was measured together", () => {
    const week = trafficBars(
      [],
      { ...month, endUnix: T0 + 7 * DAY, trafficStepSecs: HOUR },
      "UTC",
    );
    expect(week.range.stepSecs % HOUR).toBe(0);
    const day = trafficBars(
      [],
      { ...month, endUnix: T0 + DAY, stepSecs: 300, trafficStepSecs: 300 },
      "UTC",
    );
    expect(day.per).toBe("30 minutes");
  });

  test("a counter reset leaves its interval out and is counted", () => {
    const bars = trafficBars(
      [sample(T0, null, 1), sample(T0 + 7_200, 5), sample(T0 + DAY, null, 1)],
      month,
      "UTC",
    );
    expect(bars.received).toEqual([5, null]);
    expect(bars.resets).toBe(2);
  });
});

function row(
  id: string,
  values: {
    cpu?: number | null;
    memory?: { percent: number; totalBytes: number };
    provider?: string;
    rx?: number | null;
    state?: string;
    tags?: string[];
    tx?: number | null;
  } = {},
): ServerRow {
  return {
    country: null,
    id,
    metrics: {
      cpuPercent: values.cpu ?? null,
      memory: values.memory ? { ...values.memory, usedBytes: 0 } : null,
    },
    name: id,
    network: { rxBps: values.rx ?? null, txBps: values.tx ?? null },
    provider: values.provider ?? null,
    server: { display_name: id, id, tags: values.tags ?? [] },
    state: { key: values.state ?? "online", label: values.state ?? "Online" },
  } as unknown as ServerRow;
}

test.describe("ranking servers", () => {
  const options = {
    direction: "both",
    metric: metric("cpu"),
    order: "now",
    rollups: new Map(),
  } as const;

  test("highest first, servers that do not report last, whatever they had", () => {
    const ranked = rankServers(
      [
        row("quiet", { cpu: 3 }),
        row("gone", { cpu: 99, state: "offline" }),
        row("busy", { cpu: 91 }),
        row("silent"),
      ],
      options,
    );
    expect(ranked.map((entry) => entry.row.id)).toEqual([
      "busy",
      "quiet",
      "gone",
      "silent",
    ]);
    expect(ranked[2].value).toBeNull();
    expect(ranked[0].value).toBeCloseTo(0.91);
  });

  test("by peak: servers with a known peak come first", () => {
    const ranked = rankServers(
      [row("now", { cpu: 90 }), row("before", { cpu: 5 })],
      { ...options, order: "range", peaks: new Map([["before", 0.99]]) },
    );
    expect(ranked.map((entry) => entry.row.id)).toEqual(["before", "now"]);
  });

  test("network speed needs both directions for a total", () => {
    const rows = [
      row("half", { rx: 5, tx: null }),
      row("full", { rx: 1, tx: 1 }),
    ];
    const value = (direction: "both" | "received") =>
      rankServers(rows, { ...options, direction, metric: metric("network") });
    expect(value("both").map((entry) => entry.value)).toEqual([2, null]);
    expect(value("received").map((entry) => entry.value)).toEqual([5, 1]);
  });

  test("groups use the same values, memory weighted by its size", () => {
    const ranked = rankServers(
      [
        row("small", {
          memory: { percent: 90, totalBytes: 1 },
          provider: "one",
        }),
        row("large", {
          memory: { percent: 10, totalBytes: 9 },
          provider: "one",
        }),
        row("other", {
          memory: { percent: 50, totalBytes: 4 },
          provider: "two",
        }),
        row("nobody", { memory: { percent: 99, totalBytes: 4 } }),
      ],
      { ...options, metric: metric("memory") },
    );
    const groups = groupServers(ranked, "provider", metric("memory"));
    expect(groups.map((group) => group.label)).toEqual([
      "two",
      "one",
      "No provider",
    ]);
    expect(groups[1].average).toBeCloseTo(0.18);
    expect(groups[1].highest).toBeCloseTo(0.9);
    expect(groups[1].total).toBeNull();
  });

  test("a server counts in each of its tags, and speeds are added up", () => {
    const ranked = rankServers(
      [
        row("a", { rx: 1, tag: 0, tags: ["edge", "eu"], tx: 1 } as never),
        row("b", { rx: 2, tags: ["edge"], tx: 2 }),
      ],
      { ...options, metric: metric("network") },
    );
    const groups = groupServers(ranked, "tag", metric("network"));
    expect(groups.map((group) => [group.id, group.total])).toEqual([
      ["edge", 6],
      ["eu", 2],
    ]);
  });

  test("servers left out of charts are matched like the control plane does", () => {
    const server = {
      display_name: "Edge-01",
      id: "abc-123",
      tags: ["provider:hetzner", "lab"],
    } as AgentView;
    for (const selector of [
      "lab",
      "tag:lab",
      "name:edge",
      "id:ABC",
      "provider:hetzner",
      "provider: hetzner",
    ]) {
      expect(isLeftOut(server, [selector]), selector).toBe(true);
    }
    for (const selector of ["", "edge", "id:123", "provider:", "tag:edge"]) {
      expect(isLeftOut(server, [selector]), selector).toBe(false);
    }
  });
});

test("a stored rule for charts is shown in words, however it was written", () => {
  const words = (rule: string) => exclusionText(rule, (id) => `<${id}>`);
  expect(words("exact:a-1")).toBe("<a-1>");
  expect(words("keep:a-1")).toBe("Except <a-1>");
  expect(words("id:a-")).toBe("ID starts with a-");
  expect(words("Name: spare")).toBe("Name contains spare");
  expect(words("tag:country:DE")).toBe("Tag country:DE");
  expect(words("provider:alpha")).toBe("Tag provider:alpha");
  expect(words("role:db")).toBe("Tag role:db");
  expect(words("spare")).toBe("Tag spare");
});

test.describe("comparing servers", () => {
  test("histories share one time axis and keep their gaps", () => {
    const lines = metricLines(
      [
        {
          id: "a",
          view: clientView({
            resources: [rollup(T0), rollup(T0 + 120, { cpu_usage_avg: 0.75 })],
          }),
        },
        { id: "b", view: clientView({ resources: [rollup(T0 + 60)] }) },
        { id: "c", view: null },
      ],
      "cpu",
      "both",
    );
    expect(lines.times).toEqual([T0, T0 + 60, T0 + 120]);
    expect(lines.valuesById.get("a")).toEqual([0.25, null, 0.75]);
    expect(lines.valuesById.get("b")).toEqual([null, 0.25, null]);
    expect(lines.valuesById.get("c")).toEqual([null, null, null]);
  });

  test("every metric says what it means", () => {
    for (const entry of METRICS) expect(entry.help).toMatch(/\.$/);
  });
});

test.describe("asking the control plane about all servers", () => {
  const servers = [
    { id: "abc", display_name: "one", tags: ["provider:Hetzner", "edge"] },
    { id: "def", display_name: "two", tags: ["Edge", "eu"] },
  ];

  test("only scopes it knows are passed on, with the tag as it is written", () => {
    expect(overviewScope("", servers)).toEqual({ kind: "all" });
    expect(overviewScope("provider:hetzner", servers)).toEqual({
      kind: "tag",
      value: "provider:Hetzner",
    });
    expect(overviewScope("id:abc", servers)).toEqual({
      kind: "client",
      value: "abc",
    });
    for (const expression of [
      "tag:edge",
      "tag:eu || id:abc",
      "status:offline",
      "tag:eu && !(id:abc)",
      "tag:nobody",
    ]) {
      expect(overviewScope(expression, servers), expression).toBeNull();
    }
  });

  test("a single-server snapshot never includes a similarly named neighbor", () => {
    const mixed = [...servers, {...servers[0], id: "ABC"}];
    expect(overviewScope("id:abc", mixed)).toBeNull();
    expect(overviewScope("vps.id in [/^abc$/]", mixed)).toEqual({kind:"client", value:"abc"});
    expect(overviewScope("id:ABC", servers)).toEqual({kind:"client", value:"abc"});
    expect(overviewScope("id:abc", [...servers, {...servers[1], display_name:"abc"}])).toBeNull();
  });

  test("an actual selection preserves exclusions and case, with no fall back from zero matches", () => {
    const chosen=overviewScope("tag:edge && !id:def",servers,[servers[0]]);
    expect(chosen).toEqual({kind:"clients",ids:["abc"]});
    expect(overviewScope("status:offline",servers,[])).toBeNull();
    const mixed=overviewScope("id:abc",servers,[{id:"abc"},{id:"ABC"}]);
    expect(mixed).toEqual({kind:"clients",ids:["ABC","abc"]});
    const url=overviewPath({scope:mixed!,metric:"cpu_load",range:{window:"1d"},maxPoints:240});
    expect(url).toContain("scope_kind=clients");
    expect(url).not.toContain("abc");
  });

  test("its groups are named like the groups of the server list", () => {
    const named = (
      by: Parameters<typeof overviewGroupName>[1],
      kind: string,
      label: string,
    ) => overviewGroupName({ kind, label }, by);
    expect(named("providers", "provider", "provider:alpha")).toBe("alpha");
    expect(named("countries", "country", "country:DE")).toBe("Germany");
    expect(named("status", "status", "stale")).toBe("Not responding");
    expect(named("status", "status", "revoked")).toBe("Access revoked");
    expect(named("status", "status", "never")).toBe("Never connected");
    expect(named("tags", "tag", "role:db")).toBe("role:db");
    // Among all tags, "alpha" alone could be any of them.
    expect(named("labels", "provider", "provider:alpha")).toBe(
      "provider:alpha",
    );
    expect(named("labels", "all", "All VPS")).toBe("All servers");
  });

  test("a custom range sends its bounds instead of a window", () => {
    const params = new URLSearchParams(
      overviewPath({
        maxPoints: 180,
        metric: "memory_used",
        range: { endUnix: T0 + DAY, startUnix: T0, window: "custom" },
        scope: { kind: "tag", value: "eu" },
      }).split("?")[1],
    );
    expect(Object.fromEntries(params)).toEqual({
      chart_points: "145",
      end_at: "2026-06-02T00:00:00.000Z",
      group_by: "providers",
      resource_metric: "memory_used",
      scope_kind: "tag",
      scope_value: "eu",
      start_at: "2026-06-01T00:00:00.000Z",
    });
  });
});

test.describe("the address of a page", () => {
  test("a range survives the way into the address and back", () => {
    for (const range of [
      { window: "7d" },
      { endUnix: T0 + HOUR, startUnix: T0, window: "custom" },
    ] as ChartRange[]) {
      const search = patchQuery("?metric=cpu&window=1d", rangeQuery(range));
      expect(search).toContain("metric=cpu");
      expect(rangeFromQuery(new URLSearchParams(search))).toEqual(range);
    }
  });

  test("impossible ranges of a link are ignored", () => {
    for (const search of [
      "window=3d",
      "start_at=x",
      "",
      "start_at=2026-02-01T00:00:00Z&end_at=2026-01-01T00:00:00Z",
    ]) {
      expect(rangeFromQuery(new URLSearchParams(search))).toBeNull();
    }
  });
});
