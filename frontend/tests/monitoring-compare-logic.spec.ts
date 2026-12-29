import { expect, test } from "@playwright/test";
import {
  compareFromQuery,
  compareQuery,
  DEFAULT_COMPARE,
  readFormerLink,
} from "../src/monitoring/compareState";
import {
  overviewRange,
  peakLines,
  totalSpeed,
  totalTraffic,
  trafficLines,
} from "../src/monitoring/overviewLines";
import { patchQuery } from "../src/monitoring/queryState";
import {
  compareTunnels,
  tunnelMetric,
  tunnelPingLines,
  type TunnelMetricId,
  type TunnelOrder,
} from "../src/monitoring/tunnelCompare";
import type {
  DashboardOverviewRecord,
  NetworkObservationTrendRecord,
  TopologyGraphEdge,
  TunnelPlanRecord,
} from "../src/types";

const T0 = Date.parse("2026-06-01T00:00:00Z") / 1000;
const iso = (unix: number) => new Date(unix * 1000).toISOString();

test.describe("what a comparison shows", () => {
  test("a link means the same in any browser", () => {
    const state = {
      ...DEFAULT_COMPARE,
      direction: "sent" as const,
      group: "tag" as const,
      metric: "traffic" as const,
      order: "quota" as const,
      picked: ["a", "b,c"],
      total: false,
    };
    const params = new URLSearchParams(patchQuery("", compareQuery(state)));
    expect(
      compareFromQuery(params, {
        ...DEFAULT_COMPARE,
        detail: "high",
        metric: "disk",
      }),
    ).toEqual({ ...state, detail: "high" });
  });

  test("only a bare address shows what was used last", () => {
    const last = {
      ...DEFAULT_COMPARE,
      detail: "low" as const,
      metric: "disk" as const,
      order: "name" as const,
      total: false,
    };
    const read = (query: string) =>
      compareFromQuery(new URLSearchParams(query), last);
    expect(read("")).toEqual(last);
    expect(read("window=7d")).toEqual(last);
    // Otherwise going back would mix in what was chosen later.
    expect(read("metric=cpu")).toEqual({ ...DEFAULT_COMPARE, detail: "low" });
    expect(patchQuery("?window=7d&order=quota", compareQuery(last))).toBe(
      "?window=7d&order=name&lines=servers&metric=disk",
    );
  });

  test("nonsense in a link is ignored, and picks have a limit", () => {
    const many = Array.from({ length: 40 }, (_, index) => `s${index}`);
    const params = new URLSearchParams({
      direction: "up",
      group: "",
      metric: "toString",
      order: "random",
      servers: [...many, "s1", "%E0%A4%A"].join(),
    });
    const state = compareFromQuery(params, DEFAULT_COMPARE);
    expect(state).toEqual({ ...DEFAULT_COMPARE, picked: state.picked });
    expect(state.picked).toEqual(many.slice(0, state.picked.length));
    expect(state.picked.length).toBeLessThanOrEqual(16);
  });
});

test.describe("links to the former dashboards", () => {
  const read = (query: string) => readFormerLink(new URLSearchParams(query));
  const kept = (query: string) => {
    const link = read(query);
    return (
      link && {
        ...link,
        patch: Object.fromEntries(
          Object.entries(link.patch).filter(([, value]) => value !== null),
        ),
      }
    );
  };

  test("other addresses are left alone", () => {
    expect(read("")).toBeNull();
    expect(read("metric=cpu&window=7d&servers=a")).toBeNull();
  });

  test("a former address loses its old parameters", () => {
    const link = read("dashboard=group_posture&group_by=tags&window=7d");
    expect(
      patchQuery("?dashboard=group_posture&group_by=tags&window=7d", {
        ...link?.patch,
      }),
    ).toBe("?window=7d&group=tag");
  });

  test("name the same metric, group, direction and servers", () => {
    expect(kept("dashboard=fleet_operations")?.home).toBe(true);
    expect(
      kept("resource_metric=memory_used&group_by=providers&scope_kind=all"),
    ).toEqual({
      home: false,
      patch: { group: "provider", metric: "memory" },
      scope: null,
    });
    expect(kept("resource_metric=disk_free")?.patch.metric).toBe("disk");
    expect(kept("resource_metric=cpu_load")?.patch.metric).toBe("load");
    expect(
      kept("dashboard=network_traffic&network_view=traffic&traffic_sort=tx")
        ?.patch,
    ).toEqual({ direction: "sent", metric: "traffic" });
    expect(kept("dashboard=network_traffic")?.patch.metric).toBe("network");
    expect(kept("scope_kind=provider&scope_value=beta")?.scope).toBe(
      "provider:beta",
    );
    expect(kept("scope_kind=tag&scope_value=edge")?.scope).toBe("tag:edge");
    expect(kept("scope_kind=tag&scope_value=role:db")?.scope).toBe("tag:role:db");
    expect(kept("scope_kind=client&scope_value=agent%201")).toEqual({
      home: false,
      patch: { servers: "agent%201" },
      scope: null,
    });
  });
});

test.describe("what the control plane works out over all servers", () => {
  const overview = {
    generated_at: iso(T0 + 86_400),
    network: {
      points: [
        { bucket_start: iso(T0), rx_bps: 10, tx_bps: 5 },
        { bucket_start: iso(T0 + 600), rx_bps: 20, tx_bps: 6 },
      ],
      traffic_points: [
        { bucket_start: iso(T0), rx_bytes: 100, tx_bytes: 50 },
        { bucket_start: iso(T0 + 600), rx_bytes: null, tx_bytes: 50 },
      ],
      traffic_series: [
        {
          client_id: "b",
          points: [{ bucket_start: iso(T0), rx_bytes: 90, tx_bytes: 10 }],
          rx_bytes: 90,
          tx_bytes: 10,
        },
      ],
    },
    resource_curve: {
      series: [
        {
          client_id: "a",
          peak: 0.1,
          points: [
            { bucket_start: iso(T0), value: 0.4 },
            { bucket_start: iso(T0 + 600), value: 0.1 },
          ],
        },
        {
          client_id: "b",
          peak: 0.3,
          points: [{ bucket_start: iso(T0 + 600), value: 0.3 }],
        },
      ],
    },
    time_range: { end_unix: T0 + 86_400, start_unix: T0 },
  } as unknown as DashboardOverviewRecord;

  test("free disk becomes used disk, and gaps stay gaps", () => {
    const lines = peakLines(overview, "disk");
    expect(lines.ids).toEqual(["a", "b"]);
    expect(lines.times).toEqual([T0, T0 + 600]);
    expect(lines.peaks).toEqual(
      new Map([
        ["a", 0.9],
        ["b", 0.7],
      ]),
    );
    expect(lines.valuesById.get("a")).toEqual([0.6, 0.9]);
    expect(lines.valuesById.get("b")).toEqual([null, 0.7]);
    expect(peakLines(overview, "load").valuesById.get("a")).toEqual([0.4, 0.1]);
  });

  test("traffic follows the direction, and a reset leaves no total", () => {
    expect(trafficLines(overview, "both").peaks.get("b")).toBe(100);
    expect(trafficLines(overview, "sent").valuesById.get("b")).toEqual([10]);
    expect(totalSpeed(overview)).toEqual({
      received: [10, 20],
      sent: [5, 6],
      times: [T0, T0 + 600],
    });
    expect(totalTraffic(overview).map((sample) => sample.total)).toEqual([
      150,
      null,
    ]);
  });

  test("the step of its answer is worked out like the control plane does", () => {
    const day = overviewRange(overview, { window: "1d" }, 180);
    expect(day).toMatchObject({ coarse: false, stepSecs: 600 });
    // A narrow look at an old day only finds half-hour averages.
    const old = overviewRange(
      { ...overview, generated_at: iso(T0 + 20 * 86_400) },
      { endUnix: T0 + 86_400, startUnix: T0, window: "custom" },
      180,
    );
    expect(old).toMatchObject({
      coarse: true,
      stepSecs: 1_800,
      trafficStepSecs: 3_600,
    });
  });
});

test.describe("comparing tunnels", () => {
  const plan = (id: string, bandwidth = 100, enabled = true) =>
    ({
      enabled,
      id,
      left_client_id: `${id}-left`,
      name: id,
      plan: { bandwidth_mbps: bandwidth },
      right_client_id: `${id}-right`,
    }) as TunnelPlanRecord;
  const edge = (part: Partial<TopologyGraphEdge>) =>
    ({
      latency_avg_ms: null,
      latest_latency_avg_ms: null,
      latest_packet_loss_ratio: null,
      latest_speed_mbps: null,
      left_reachability_state: "reachable",
      packet_loss_avg_ratio: null,
      right_reachability_state: "reachable",
      throughput_avg_mbps: null,
      ...part,
    }) as TopologyGraphEdge;
  const plans = [plan("fast"), plan("slow"), plan("off", 100, false)];
  const edges = new Map([
    [
      "fast",
      edge({
        latency_avg_ms: 90,
        latest_latency_avg_ms: 10,
        latest_speed_mbps: 90,
      }),
    ],
    [
      "slow",
      edge({
        latency_avg_ms: 40,
        latest_latency_avg_ms: 80,
        latest_speed_mbps: 20,
      }),
    ],
    ["off", edge({ latest_latency_avg_ms: 5, latest_speed_mbps: 1 })],
  ]);
  const names = (metric: TunnelMetricId, order: TunnelOrder) =>
    compareTunnels(plans, edges, metric, order).map((entry) => entry.plan.id);

  test("the worst comes first, one that is turned off last", () => {
    expect(names("latency", "now")).toEqual(["slow", "fast", "off"]);
    expect(names("latency", "range")).toEqual(["fast", "slow", "off"]);
    expect(names("speed", "now")).toEqual(["slow", "fast", "off"]);
    expect(names("speed", "name")).toEqual(["fast", "off", "slow"]);
  });

  test("a ping that is too old says nothing about now", () => {
    const stale = new Map([
      [
        "fast",
        edge({
          latency_avg_ms: 12,
          latest_latency_avg_ms: 12,
          latest_speed_mbps: 90,
          left_reachability_state: "stale",
          right_reachability_state: "unknown",
        }),
      ],
    ]);
    const [old] = compareTunnels([plan("fast")], stale, "latency", "now");
    expect(old).toMatchObject({ now: null, range: 12 });
    // Nobody expects a speed test every minute.
    const [speed] = compareTunnels([plan("fast")], stale, "speed", "now");
    expect(speed.now).toBe(90);
  });

  test("several tunnels show their worse end, one shows both", () => {
    const sample = (
      id: string,
      side: "left" | "right",
      minute: number,
      latency: number | null,
    ) =>
      ({
        bucket_start: iso(T0 + minute * 60),
        client_id: `${id}-${side}`,
        kind: "tunnel_reachability",
        latency_avg_ms: latency,
        packet_loss_avg_ratio: latency === null ? 1 : 0,
        plan_id: id,
        sample_count: 1,
      }) as NetworkObservationTrendRecord;
    const trends = [
      sample("fast", "left", 0, 10),
      sample("fast", "right", 0, 30),
      sample("fast", "left", 1, 12),
      sample("fast", "right", 1, null),
      sample("slow", "left", 1, 50),
    ];
    const bounds = { endUnix: T0 + 900, startUnix: T0 };
    const both = tunnelPingLines(
      trends,
      plans.slice(0, 2),
      "latency",
      bounds,
      180,
    );
    expect(both.stepSecs).toBe(60);
    expect(both.lines.map((line) => line.values)).toEqual([
      [30, 12],
      [null, 50],
    ]);
    const single = tunnelPingLines(
      trends,
      plans.slice(0, 1),
      "loss",
      bounds,
      180,
    );
    expect(single.lines.map((line) => [line.side, line.values])).toEqual([
      ["left", [0, 0]],
      ["right", [0, 1]],
    ]);
  });

  test("links may still say throughput", () => {
    expect(tunnelMetric("throughput")?.id).toBe("speed");
    expect(tunnelMetric("loss")?.id).toBe("loss");
    expect(tunnelMetric("jitter")).toBeNull();
  });
});
