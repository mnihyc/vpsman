import type { ChartRange, PresetWindow } from "../../components/charts";
import type {
  NetworkObservationRecord,
  NetworkObservationTrendRecord,
  TunnelPlanRecord,
} from "../../types";
import { timestampMillis } from "../../utils";

/** The measurements of one tunnel, ready for charts and sentences. */

const DAY_SECS = 86_400;

const WINDOW_SECS: Record<Exclude<PresetWindow, "all">, number> = {
  "15m": 900,
  "180d": 180 * DAY_SECS,
  "1d": DAY_SECS,
  "1h": 3_600,
  "1y": 365 * DAY_SECS,
  "30d": 30 * DAY_SECS,
  "7d": 7 * DAY_SECS,
  "8h": 8 * 3_600,
  "90d": 90 * DAY_SECS,
};

export type Bounds = { endUnix: number; startUnix: number };

/** Null for "all history": the data itself then sets the span. */
export function rangeBounds(range: ChartRange, nowUnix: number): Bounds | null {
  if (range.window === "custom") {
    return { endUnix: range.endUnix, startUnix: range.startUnix };
  }
  if (range.window === "all") return null;
  return {
    endUnix: nowUnix,
    startUnix: nowUnix - WINDOW_SECS[range.window],
  };
}

/**
 * Automatic pings are kept one by one for a day. Anything longer is drawn
 * from averages, or most of the period would look empty.
 */
export function needsAverages(range: ChartRange, nowUnix: number): boolean {
  const bounds = rangeBounds(range, nowUnix);
  // A minute of slack, because "now" moves on while the page is open.
  return !bounds || bounds.startUnix < nowUnix - DAY_SECS - 60;
}

const STEPS_SECS = [
  60, 120, 300, 600, 900, 1_800, 3_600, 7_200, 21_600, 43_200, DAY_SECS,
  7 * DAY_SECS,
];

/** Points that fit a chart without turning into noise. */
const POINTS_WANTED = 300;

function chartStepSecs(spanSecs: number, sampleGapSecs = 0): number {
  const wanted = Math.max(spanSecs / POINTS_WANTED, sampleGapSecs);
  return STEPS_SECS.find((step) => step >= wanted) ?? 7 * DAY_SECS;
}

export type PairSeries = {
  left: Array<number | null>;
  right: Array<number | null>;
  /** Width of one bucket. Zero when every point is a single test. */
  stepSecs: number;
  times: number[];
};

type Pings = {
  latency: PairSeries;
  loss: PairSeries;
};

/** Pings of both ends on one time axis, averaged over equal steps. */
export function pingSeries(
  results: readonly NetworkObservationRecord[],
  plan: TunnelPlanRecord,
  bounds: Bounds,
): Pings {
  const pings = results.filter(
    (result) =>
      result.kind === "tunnel_reachability" && inBounds(result, bounds),
  );
  const step = chartStepSecs(
    bounds.endUnix - bounds.startUnix,
    usualGapSecs(pings, plan),
  );
  const buckets = new Map<number, Record<Side, Sums>>();
  for (const ping of pings) {
    const side = sideOf(ping.client_id, plan);
    if (!side) continue;
    const start = Math.floor(unixOf(ping.observed_at) / step) * step;
    const bucket = buckets.get(start) ?? { left: noSums(), right: noSums() };
    buckets.set(start, bucket);
    add(bucket[side].latency, ping.latency_avg_ms);
    add(bucket[side].loss, ping.packet_loss_ratio);
  }
  return fromBuckets(buckets, step);
}

/** The same lines from the averages the control plane keeps for longer. */
export function pingTrendSeries(
  trends: readonly NetworkObservationTrendRecord[],
  plan: TunnelPlanRecord,
): Pings {
  const buckets = new Map<number, Record<Side, Sums>>();
  let step = 0;
  for (const trend of trends) {
    if (trend.kind !== "tunnel_reachability") continue;
    const side = sideOf(trend.client_id, plan);
    if (!side) continue;
    const start = unixOf(trend.bucket_start ?? trend.latest_observed_at);
    const bucket = buckets.get(start) ?? { left: noSums(), right: noSums() };
    buckets.set(start, bucket);
    add(bucket[side].latency, trend.latency_avg_ms, trend.sample_count);
    add(bucket[side].loss, trend.packet_loss_avg_ratio, trend.sample_count);
    step = Math.max(step, trend.bucket_secs ?? 0);
  }
  return fromBuckets(buckets, step);
}

export type SpeedTest = {
  from: Side;
  mbps: number | null;
  /** Unix seconds. */
  at: number;
};

/**
 * Both servers store their view of the same transfer. What the receiver got
 * is the speed; the sender only counts when the receiver has no result.
 */
export function speedTests(
  results: readonly NetworkObservationRecord[],
  plan: TunnelPlanRecord,
): SpeedTest[] {
  const tests = new Map<string, NetworkObservationRecord>();
  for (const result of results) {
    if (result.kind !== "network_speed_test") continue;
    const key = result.job_id ?? result.id;
    const known = tests.get(key);
    if (!known || (result.role === "server" && known.role !== "server")) {
      tests.set(key, result);
    }
  }
  return [...tests.values()]
    .flatMap((result): SpeedTest[] => {
      const measured = sideOf(result.client_id, plan);
      if (!measured) return [];
      return [
        {
          at: unixOf(result.observed_at),
          from:
            result.role === "server"
              ? measured === "left"
                ? "right"
                : "left"
              : measured,
          mbps: result.throughput_mbps,
        },
      ];
    })
    .sort((left, right) => left.at - right.at);
}

export function speedSeries(tests: readonly SpeedTest[]): PairSeries {
  return {
    left: tests.map((test) => (test.from === "left" ? test.mbps : null)),
    right: tests.map((test) => (test.from === "right" ? test.mbps : null)),
    stepSecs: 0,
    times: tests.map((test) => test.at),
  };
}

export type FailingRun = {
  /** Nothing older is loaded, so it may have started earlier. */
  atLeast: boolean;
  /** Last ping that got through before it. */
  lastGood: string | null;
  since: string;
};

/** Since when the pings of one server fail. Null when the newest one works. */
export function failingSince(
  results: readonly NetworkObservationRecord[],
  clientId: string,
  observationId?: string | null,
): FailingRun | null {
  const pings = results
    .filter(
      (result) =>
        result.kind === "tunnel_reachability" &&
        result.client_id === clientId &&
        result.healthy !== null,
    )
    .sort(newestFirst);
  if (pings.length === 0 || pings[0].healthy) return null;
  // The graph and history refresh independently. An earlier or later
  // failure cannot establish the duration of the one on the graph.
  if (observationId && pings[0].id !== observationId) return null;
  const good = pings.findIndex((ping) => ping.healthy);
  const first = pings[(good < 0 ? pings.length : good) - 1];
  return {
    atLeast: good < 0,
    lastGood: good < 0 ? null : pings[good].observed_at,
    since: first.observed_at,
  };
}

export function newestFirst(
  left: NetworkObservationRecord,
  right: NetworkObservationRecord,
): number {
  return (
    timestampMillis(right.observed_at) - timestampMillis(left.observed_at) ||
    right.id.localeCompare(left.id)
  );
}

export function inBounds(
  result: NetworkObservationRecord,
  bounds: Bounds,
): boolean {
  const at = unixOf(result.observed_at);
  return at >= bounds.startUnix && at <= bounds.endUnix;
}

/** A changed address or server starts a new history; old results stay out. */
export function sameTunnel<T extends { topology_identity_hash: string | null }>(
  records: readonly T[],
  identityHash: string | null,
): T[] {
  return identityHash === null
    ? [...records]
    : records.filter((record) => record.topology_identity_hash === identityHash);
}

/* Averages ------------------------------------------------------------------ */

type Side = "left" | "right";
type Sum = { total: number; weight: number };
type Sums = { latency: Sum; loss: Sum };

function noSums(): Sums {
  return {
    latency: { total: 0, weight: 0 },
    loss: { total: 0, weight: 0 },
  };
}

function add(sum: Sum, value: number | null | undefined, weight = 1) {
  if (value == null || !Number.isFinite(value)) return;
  sum.total += value * weight;
  sum.weight += weight;
}

function average(sum: Sum | undefined): number | null {
  return sum && sum.weight > 0 ? sum.total / sum.weight : null;
}

function fromBuckets(
  buckets: ReadonlyMap<number, Record<Side, Sums>>,
  stepSecs: number,
): Pings {
  const times = [...buckets.keys()].sort((left, right) => left - right);
  const line = (metric: keyof Sums): PairSeries => ({
    left: times.map((time) => average(buckets.get(time)?.left[metric])),
    right: times.map((time) => average(buckets.get(time)?.right[metric])),
    stepSecs,
    times,
  });
  return { latency: line("latency"), loss: line("loss") };
}

/** Middle distance between two pings of one server, so gaps mean missing. */
function usualGapSecs(
  pings: readonly NetworkObservationRecord[],
  plan: TunnelPlanRecord,
): number {
  const gaps: number[] = [];
  for (const clientId of [plan.left_client_id, plan.right_client_id]) {
    const times = pings
      .filter((ping) => ping.client_id === clientId)
      .map((ping) => unixOf(ping.observed_at))
      .sort((left, right) => left - right);
    for (let index = 1; index < times.length; index += 1) {
      gaps.push(times[index] - times[index - 1]);
    }
  }
  gaps.sort((left, right) => left - right);
  return gaps[Math.floor(gaps.length / 2)] ?? 0;
}

function sideOf(clientId: string, plan: TunnelPlanRecord): Side | null {
  if (clientId === plan.left_client_id) return "left";
  return clientId === plan.right_client_id ? "right" : null;
}

function unixOf(value: string): number {
  return Math.floor(timestampMillis(value) / 1_000);
}
