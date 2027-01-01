import type { ChartUnit } from "../components/charts/units";
import type {
  NetworkObservationTrendRecord,
  TopologyGraphEdge,
  TunnelPlanRecord,
} from "../types";
import { timestampMillis } from "../utils";
import { finite } from "./history";
import { roundStep } from "./historyQuery";

export type TunnelMetricId = "latency" | "loss" | "speed";

export type TunnelMetric = {
  help: string;
  id: TunnelMetricId;
  label: string;
  unit: ChartUnit;
};

export const TUNNEL_METRICS: readonly TunnelMetric[] = [
  {
    help: "Round trip of a ping through the tunnel. Each end measures; the chart shows the slower one.",
    id: "latency",
    label: "Latency",
    unit: "ms",
  },
  {
    help: "Share of pings without an answer. Each end measures; the chart shows the worse one. Some networks drop pings on purpose.",
    id: "loss",
    label: "Packet loss",
    unit: "percent",
  },
  {
    help: "Result of speed tests somebody started. They are short, limited in size and measured by the receiving server.",
    id: "speed",
    label: "Speed",
    unit: "mbps",
  },
];

/** "throughput" is what links called it before. */
export function tunnelMetric(id: string | null): TunnelMetric | null {
  return (
    TUNNEL_METRICS.find(
      (metric) => metric.id === (id === "throughput" ? "speed" : id),
    ) ?? null
  );
}

export type TunnelOrder = "name" | "now" | "range";

/** What the address of the page says about the comparison. */
export const TUNNEL_PARAMS = ["charts", "metric", "order", "tunnels"] as const;

type TunnelValues = Record<TunnelMetricId, number | null>;

export type ComparedTunnel = {
  /** The newest results. Null when one is too old to say anything. */
  now: TunnelValues;
  plan: TunnelPlanRecord;
  /** Averages of the chosen range. */
  range: TunnelValues;
};

/**
 * What the control plane knows about each tunnel, worst first: most latency,
 * most loss, or least speed for the bandwidth that was set.
 */
export function compareTunnels(
  plans: readonly TunnelPlanRecord[],
  edges: ReadonlyMap<string, TopologyGraphEdge>,
  metric: TunnelMetricId,
  order: TunnelOrder,
): ComparedTunnel[] {
  return plans
    .map((plan) => {
      const edge = plan.enabled ? edges.get(plan.id) : undefined;
      return {
        now: edge ? newest(edge) : NO_VALUES,
        plan,
        range: edge ? averages(edge) : NO_VALUES,
      };
    })
    .sort((left, right) => {
      const byName = left.plan.name.localeCompare(right.plan.name, undefined, {
        numeric: true,
      });
      if (order === "name") return byName;
      const badness = (entry: ComparedTunnel) => {
        const value = entry[order][metric];
        if (value === null) return Number.NEGATIVE_INFINITY;
        return metric === "speed"
          ? -value / Math.max(1, entry.plan.plan.bandwidth_mbps)
          : value;
      };
      const [first, second] = [badness(left), badness(right)];
      return first === second ? byName : second - first;
    });
}

const NO_VALUES: TunnelValues = { latency: null, loss: null, speed: null };

function newest(edge: TopologyGraphEdge): TunnelValues {
  const old = pingsAreOld(edge);
  return {
    latency: old ? null : finite(edge.latest_latency_avg_ms),
    loss: old ? null : finite(edge.latest_packet_loss_ratio),
    // Nobody expects a speed test every minute.
    speed: finite(edge.latest_speed_mbps),
  };
}

function averages(edge: TopologyGraphEdge): TunnelValues {
  return {
    latency: finite(edge.latency_avg_ms),
    loss: finite(edge.packet_loss_avg_ratio),
    speed: finite(edge.throughput_avg_mbps),
  };
}

/** The control plane marks an end whose last ping is older than expected. */
function pingsAreOld(edge: TopologyGraphEdge): boolean {
  return [edge.left_reachability_state, edge.right_reachability_state].every(
    (state) =>
      state === "stale" || state === "unknown" || state === "not_configured",
  );
}

/* Lines ------------------------------------------------------------------------------ */

export type TunnelLine = {
  id: string;
  planId: string;
  /** The measuring end, or null for the worse of both. */
  side: "left" | "right" | null;
  values: Array<number | null>;
};

/**
 * Latency or loss over time. The API picks samples evenly out of a long
 * history, so they are averaged again into equal steps: that way a gap in the
 * chart means that nothing was measured.
 */
export function tunnelPingLines(
  trends: readonly NetworkObservationTrendRecord[],
  plans: readonly TunnelPlanRecord[],
  metric: "latency" | "loss",
  bounds: { endUnix: number; startUnix: number },
  maxPoints: number,
): { lines: TunnelLine[]; stepSecs: number; times: number[] } {
  const samples = trends.flatMap((trend) => {
    const plan = plans.find((candidate) => candidate.id === trend.plan_id);
    const value = finite(
      metric === "latency" ? trend.latency_avg_ms : trend.packet_loss_avg_ratio,
    );
    if (!plan || trend.kind !== "tunnel_reachability") return [];
    const side =
      trend.client_id === plan.left_client_id
        ? ("left" as const)
        : trend.client_id === plan.right_client_id
          ? ("right" as const)
          : null;
    const at = Math.floor(
      timestampMillis(trend.bucket_start ?? trend.latest_observed_at) / 1000,
    );
    return side && value !== null && Number.isFinite(at)
      ? [{ at, plan, side, value, weight: Math.max(1, trend.sample_count) }]
      : [];
  });
  const span = Math.max(60, bounds.endUnix - bounds.startUnix);
  const stepSecs = roundStep(
    span,
    Math.min(maxPoints, span / Math.max(60, usualGap(samples))),
  );
  const sums = new Map<string, { total: number; weight: number }>();
  const buckets = new Set<number>();
  for (const sample of samples) {
    const bucket = Math.floor(sample.at / stepSecs) * stepSecs;
    buckets.add(bucket);
    const key = `${sample.plan.id}|${sample.side}|${bucket}`;
    const sum = sums.get(key) ?? { total: 0, weight: 0 };
    sum.total += sample.value * sample.weight;
    sum.weight += sample.weight;
    sums.set(key, sum);
  }
  const times = [...buckets].sort((left, right) => left - right);
  const valueAt = (planId: string, side: "left" | "right", time: number) => {
    const sum = sums.get(`${planId}|${side}|${time}`);
    return sum ? sum.total / sum.weight : null;
  };
  const [only] = plans;
  return {
    // One tunnel has room for both ends, several are compared by their worse one.
    lines:
      plans.length === 1
        ? (["left", "right"] as const).map((side) => ({
            id: `${only.id}|${side}`,
            planId: only.id,
            side,
            values: times.map((time) => valueAt(only.id, side, time)),
          }))
        : plans.map((plan) => ({
            id: plan.id,
            planId: plan.id,
            side: null,
            values: times.map((time) =>
              worse(
                valueAt(plan.id, "left", time),
                valueAt(plan.id, "right", time),
              ),
            ),
          })),
    stepSecs,
    times,
  };
}

function worse(left: number | null, right: number | null): number | null {
  if (left === null) return right;
  return right === null ? left : Math.max(left, right);
}

/** Middle distance between two samples of one end, in seconds. */
function usualGap(
  samples: ReadonlyArray<{
    at: number;
    plan: TunnelPlanRecord;
    side: "left" | "right";
  }>,
): number {
  const bySeries = new Map<string, number[]>();
  for (const { at, plan, side } of samples) {
    const key = `${plan.id}|${side}`;
    const times = bySeries.get(key);
    if (times) times.push(at);
    else bySeries.set(key, [at]);
  }
  const gaps = [...bySeries.values()]
    .flatMap((times) => {
      times.sort((left, right) => left - right);
      return times.slice(1).map((time, index) => time - times[index]);
    })
    .filter((gap) => gap > 0)
    .sort((left, right) => left - right);
  return gaps[Math.floor(gaps.length / 2)] ?? 0;
}
