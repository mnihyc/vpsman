import type { ChartRangeBounds } from "../components/charts/frame";
import type {
  ClientMonitoringView,
  CurrentPingView,
  MonitoringRangeView,
  PublicMonitoringDetailView,
  PublicPingMetricView,
  PublicResourceMetricView,
  TelemetryNetworkRateRecord,
  TelemetryRollupRecord,
} from "../types";
import { timestampMillis } from "../utils";

/**
 * The measured history of one server, in one shape for the console and for
 * shared pages. A value that was not measured is null, never zero, and a
 * bucket without any sample is simply not there.
 */
export type ServerHistoryData = {
  /** Null when the caller may not see these values. */
  network: NetworkSample[] | null;
  ping: PingHistoryTarget[] | null;
  range: HistoryRange;
  resources: ResourceSample[] | null;
  traffic: TrafficSample[] | null;
};

export type HistoryRange = ChartRangeBounds & {
  /** Older history is kept in coarser steps than were asked for. */
  coarse: boolean;
  stepSecs: number;
  trafficStepSecs: number;
};

export type ResourceSample = {
  at: number;
  cores: number | null;
  cpu: number | null;
  disk: number | null;
  diskBytes: number | null;
  load1: number | null;
  load5: number | null;
  load15: number | null;
  memory: number | null;
  memoryBytes: number | null;
  swap: number | null;
  swapBytes: number | null;
  tcp: number | null;
  udp: number | null;
};

export type NetworkSample = {
  at: number;
  /** Bits per second, as stored. */
  received: number;
  sent: number;
};

export type TrafficSample = {
  at: number;
  /** Bytes. Null when a counter was reset in this time. */
  received: number | null;
  resets: number;
  sent: number | null;
  total: number | null;
};

export type PingSample = {
  at: number;
  latency_avg_ms: number | null;
  loss_ratio: number;
  sample_count: number;
  success_count: number;
};

export type PingHistoryTarget = {
  color: string | null;
  /** Position set by the operators for everyone. */
  displayOrder: number | null;
  enabled: boolean;
  id: string;
  name: string;
  primary: boolean;
  /** What the probe reported when it last failed. */
  reason: string | null;
  samples: PingSample[];
  state: string;
};

const SMALLEST_STEP_SECS = 60;

export function historyRange(range: MonitoringRangeView): HistoryRange {
  const stepSecs = Math.max(SMALLEST_STEP_SECS, Math.floor(range.step_secs));
  return {
    coarse: range.effective_resolution_secs > range.requested_step_secs,
    endUnix: range.end_unix,
    startUnix: range.start_unix,
    stepSecs,
    trafficStepSecs: Math.max(stepSecs, range.resolutions.traffic),
  };
}

/** Start of the bucket a sample belongs to. Null for an unreadable time. */
function bucketAt(time: string, stepSecs: number): number | null {
  const millis = timestampMillis(time);
  if (!Number.isFinite(millis)) return null;
  return Math.floor(Math.floor(millis / 1000) / stepSecs) * stepSecs;
}

export function fromClientMonitoring(
  view: Pick<
    ClientMonitoringView,
    | "network"
    | "ping"
    | "ping_targets"
    | "primary_ping"
    | "range"
    | "resources"
    | "traffic_history"
  >,
): ServerHistoryData {
  const range = historyRange(view.range);
  return {
    network: networkSamples(view.network, range.stepSecs),
    ping: view.ping_targets
      .map((target) => consolePingTarget(target, view, range.stepSecs))
      .sort(byDisplayOrder),
    range,
    resources: newestPerBucket(
      view.resources,
      range.stepSecs,
      (row) => row.latest_observed_at,
    ).map(({ at, row }) => rollupSample(at, row)),
    traffic: trafficSamples(view.traffic_history, range.stepSecs),
  };
}

export function fromPublicDetail(
  detail: PublicMonitoringDetailView,
  primaryName: string | null,
): ServerHistoryData {
  const range = historyRange(detail.range);
  return {
    network:
      detail.network?.flatMap((row) => {
        const at = bucketAt(row.bucket_start, range.stepSecs);
        return at === null
          ? []
          : [
              {
                at,
                received: Math.max(0, row.rx_bps),
                sent: Math.max(0, row.tx_bps),
              },
            ];
      }) ?? null,
    ping: publicPingTargets(detail, range.stepSecs, primaryName),
    range,
    resources: detail.resources
      ? newestPerBucket(
          detail.resources,
          range.stepSecs,
          (row) => row.observed_at,
        ).map(({ at, row }) => publicSample(at, row))
      : null,
    traffic: detail.traffic
      ? trafficSamples(detail.traffic, range.stepSecs)
      : null,
  };
}

/** When the first value of a history was measured. Null when it is empty. */
export function historyStart(data: ServerHistoryData): number | null {
  const starts = [
    data.network,
    data.resources,
    data.traffic,
    ...(data.ping ?? []).map((target) => target.samples),
  ].flatMap((samples) => (samples?.length ? [samples[0].at] : []));
  return starts.length > 0 ? Math.min(...starts) : null;
}

/* Resources ------------------------------------------------------------------ */

function rollupSample(at: number, row: TelemetryRollupRecord): ResourceSample {
  const memoryBytes = positive(row.memory_total_bytes_max);
  const swapBytes =
    row.swap_sample_count > 0 ? positive(row.swap_total_bytes_max) : null;
  const diskBytes =
    (row.disk_sample_count ?? 0) > 0
      ? positive(row.disk_total_bytes_max)
      : null;
  return {
    at,
    cores: positive(row.cpu_cores_max),
    cpu: finite(row.cpu_usage_avg),
    disk: diskBytes === null ? null : finite(row.disk_used_ratio_avg),
    diskBytes,
    load1: finite(row.cpu_load_1_avg),
    load5: finite(row.cpu_load_5_avg),
    load15: finite(row.cpu_load_15_avg),
    memory: memoryBytes === null ? null : finite(row.memory_used_ratio_avg),
    memoryBytes,
    swap: swapBytes === null ? null : finite(row.swap_used_ratio_avg),
    swapBytes,
    tcp: finite(row.tcp_sockets_latest),
    udp: finite(row.udp_sockets_latest),
  };
}

function publicSample(
  at: number,
  row: PublicResourceMetricView,
): ResourceSample {
  const memoryBytes = positive(row.memory_total_bytes);
  const swapBytes =
    row.swap_sample_count > 0 ? positive(row.swap_total_bytes) : null;
  const diskBytes =
    (row.disk_sample_count ?? 0) > 0 ? positive(row.disk_total_bytes) : null;
  return {
    at,
    cores: positive(row.cpu_cores),
    cpu: finite(row.cpu_usage_avg),
    disk: diskBytes === null ? null : finite(row.disk_used_ratio_avg),
    diskBytes,
    load1: finite(row.load_1),
    load5: finite(row.load_5),
    load15: finite(row.load_15),
    memory: memoryBytes === null ? null : finite(row.memory_used_ratio_avg),
    memoryBytes,
    swap: swapBytes === null ? null : finite(row.swap_used_ratio_avg),
    swapBytes,
    tcp: finite(row.tcp_sockets),
    udp: finite(row.udp_sockets),
  };
}

/** Two rows for one bucket: the one observed last describes it best. */
function newestPerBucket<T extends { bucket_start: string }>(
  rows: readonly T[],
  stepSecs: number,
  observedAt: (row: T) => string,
): Array<{ at: number; row: T }> {
  const newest = new Map<number, T>();
  for (const row of rows) {
    const at = bucketAt(row.bucket_start, stepSecs);
    if (at === null) continue;
    const known = newest.get(at);
    if (
      !known ||
      timestampMillis(observedAt(row)) >= timestampMillis(observedAt(known))
    ) {
      newest.set(at, row);
    }
  }
  return [...newest]
    .map(([at, row]) => ({ at, row }))
    .sort((left, right) => left.at - right.at);
}

/* Network and traffic --------------------------------------------------------- */

/** The API sends one row for each counted interface; a server is their sum. */
function networkSamples(
  rows: readonly TelemetryNetworkRateRecord[],
  stepSecs: number,
): NetworkSample[] {
  const buckets = new Map<number, NetworkSample>();
  for (const row of rows) {
    const at = bucketAt(row.bucket_start, stepSecs);
    if (at === null) continue;
    const sample = buckets.get(at) ?? { at, received: 0, sent: 0 };
    sample.received += Math.max(0, row.rx_bps_avg);
    sample.sent += Math.max(0, row.tx_bps_avg);
    buckets.set(at, sample);
  }
  return [...buckets.values()].sort((left, right) => left.at - right.at);
}

function trafficSamples(
  rows: ReadonlyArray<{
    bucket_start: string;
    reset_count: number;
    rx_bytes: number | null;
    total_bytes: number | null;
    tx_bytes: number | null;
  }>,
  stepSecs: number,
): TrafficSample[] {
  const buckets = new Map<number, TrafficSample>();
  for (const row of rows) {
    const at = bucketAt(row.bucket_start, stepSecs);
    if (at === null) continue;
    buckets.set(at, {
      at,
      received: finite(row.rx_bytes),
      resets: Math.max(0, row.reset_count),
      sent: finite(row.tx_bytes),
      total: finite(row.total_bytes),
    });
  }
  return [...buckets.values()].sort((left, right) => left.at - right.at);
}

/* Ping ------------------------------------------------------------------------- */

function consolePingTarget(
  target: CurrentPingView,
  view: Pick<ClientMonitoringView, "ping" | "primary_ping">,
  stepSecs: number,
): PingHistoryTarget {
  // An older generation probed another address; its results are not this one's.
  const rows = view.ping.filter(
    (row) =>
      row.target_id === target.target_id &&
      row.generation === target.generation,
  );
  const samples = newestPerBucket(
    rows,
    stepSecs,
    (row) => row.latest_checked_at,
  );
  const latest = samples[samples.length - 1]?.row;
  return {
    color: target.display_color ?? null,
    displayOrder: target.display_order ?? null,
    enabled: target.enabled,
    id: target.target_id,
    name: target.target_name,
    primary: view.primary_ping?.target_id === target.target_id,
    reason: target.reason ?? latest?.latest_reason ?? null,
    samples: samples.map(({ at, row }) => ({
      at,
      latency_avg_ms: finite(row.latency_avg_ms),
      loss_ratio: row.loss_ratio_avg,
      sample_count: row.sample_count,
      success_count: row.success_count,
    })),
    state: target.enabled ? target.status || target.state : "disabled",
  };
}

/** Shared pages carry no ids, so the name identifies a target there. */
function publicPingTargets(
  detail: PublicMonitoringDetailView,
  stepSecs: number,
  primaryName: string | null,
): PingHistoryTarget[] | null {
  if (!detail.ping_targets && !detail.ping) return null;
  const current = new Map<string, PublicPingMetricView | null>();
  for (const row of detail.ping ?? []) current.set(row.target_name, null);
  for (const target of detail.ping_targets ?? []) {
    current.set(target.target_name, target);
  }
  return [...current]
    .map(([name, target]): PingHistoryTarget => {
      const samples = newestPerBucket(
        (detail.ping ?? []).filter((row) => row.target_name === name),
        stepSecs,
        (row) => row.checked_at,
      );
      return {
        color: target?.display_color ?? null,
        displayOrder: target?.display_order ?? null,
        enabled: target?.state !== "disabled",
        id: name,
        name,
        primary: name === primaryName,
        reason: null,
        samples: samples.map(({ at, row }) => ({
          at,
          latency_avg_ms: finite(row.latency_avg_ms),
          loss_ratio: row.loss_ratio,
          sample_count: row.sample_count,
          success_count: row.success_count,
        })),
        state:
          target?.state === "disabled"
            ? "disabled"
            : ((target?.status || target?.state) ?? ""),
      };
    })
    .sort(byDisplayOrder);
}

/** The order the operators chose, then the primary target, then names. */
function byDisplayOrder(
  left: PingHistoryTarget,
  right: PingHistoryTarget,
): number {
  const position = (target: PingHistoryTarget) =>
    target.displayOrder ?? Number.POSITIVE_INFINITY;
  if (position(left) !== position(right)) {
    return position(left) < position(right) ? -1 : 1;
  }
  if (left.primary !== right.primary) return left.primary ? -1 : 1;
  return left.name.localeCompare(right.name);
}

export function finite(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function positive(value: number | null | undefined): number | null {
  const checked = finite(value);
  return checked !== null && checked > 0 ? checked : null;
}
