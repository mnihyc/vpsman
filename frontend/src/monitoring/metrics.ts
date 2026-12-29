import type { ChartUnit } from "../components/charts";
import type { ServerRow } from "../servers/serverRow";
import { INTERFACE_RATE_HELP } from "../telemetryMetrics";
import type {
  ClientMonitoringView,
  DashboardResourceMetric,
  TelemetryRollupRecord,
} from "../types";
import { fromClientMonitoring, type ServerHistoryData } from "./history";

export type MetricId =
  | "connections"
  | "cpu"
  | "disk"
  | "latency"
  | "load"
  | "loss"
  | "memory"
  | "network"
  | "swap"
  | "traffic";

/** Which way the bytes went, for network speed and traffic. */
export type Direction = "both" | "received" | "sent";

export type Metric = {
  /** Servers can be added up, so a total means something. */
  additive: boolean;
  help: string;
  id: MetricId;
  label: string;
  /** The value of a server right now. Null when it was not measured. */
  now: (row: ServerRow, extra: MetricExtra) => number | null;
  /** The control plane can rank all servers by their peak in a range. */
  peakMetric?: DashboardResourceMetric;
  /** A whole that the value is a share of, so 100 % has a meaning. */
  share: boolean;
  unit: ChartUnit;
};

export type MetricExtra = {
  direction: Direction;
  /** Newest rollup of this server, for values a server row does not carry. */
  rollup: TelemetryRollupRecord | undefined;
};

/** In the order people check them. The first six stay in view. */
export const METRICS: readonly Metric[] = [
  {
    additive: false,
    help: "Busy time as a share of all CPU time.",
    id: "cpu",
    label: "CPU",
    now: (row) => ratio(row.metrics.cpuPercent),
    share: true,
    unit: "percent",
  },
  {
    additive: false,
    help: "How many processes were running or waiting, averaged over one minute. Compare it with the number of cores.",
    id: "load",
    label: "Load",
    now: (row) => row.metrics.load1,
    peakMetric: "cpu_load",
    share: false,
    unit: "load",
  },
  {
    additive: false,
    help: "Memory that is not available to new processes. Caches that can be dropped do not count as used.",
    id: "memory",
    label: "Memory",
    now: (row) => ratio(row.metrics.memory?.percent ?? null),
    peakMetric: "memory_used",
    share: true,
    unit: "percent",
  },
  {
    additive: false,
    help: "Used space on all local file systems together.",
    id: "disk",
    label: "Disk",
    now: (row) => ratio(row.metrics.disk?.percent ?? null),
    peakMetric: "disk_free",
    share: true,
    unit: "percent",
  },
  {
    additive: true,
    help: INTERFACE_RATE_HELP,
    id: "network",
    label: "Network",
    now: (row, { direction }) =>
      byDirection(direction, row.network.rxBps, row.network.txBps),
    share: false,
    unit: "byte_rate",
  },
  {
    additive: true,
    help: "Bytes counted since the last reset, on the interfaces chosen for traffic accounting.",
    id: "traffic",
    label: "Traffic",
    now: (row, { direction }) => trafficNow(row, direction),
    share: false,
    unit: "bytes",
  },
  {
    additive: false,
    help: "Used swap space. Servers without swap have no value.",
    id: "swap",
    label: "Swap",
    now: (_row, { rollup }) =>
      rollup &&
      rollup.swap_sample_count > 0 &&
      (rollup.swap_total_bytes_max ?? 0) > 0
        ? rollup.swap_used_ratio_avg
        : null,
    share: true,
    unit: "percent",
  },
  {
    additive: false,
    help: "Open TCP and UDP sockets, including those that only listen.",
    id: "connections",
    label: "Connections",
    now: (row) =>
      row.metrics.connections
        ? row.metrics.connections.tcp + row.metrics.connections.udp
        : null,
    share: false,
    unit: "count",
  },
  {
    additive: false,
    help: "Average answer time of the ping target shown on the server's card.",
    id: "latency",
    label: "Ping latency",
    now: (row) => row.ping?.latencyMs ?? null,
    share: false,
    unit: "ms",
  },
  {
    additive: false,
    help: "Share of pings without an answer, for the ping target shown on the server's card.",
    id: "loss",
    label: "Packet loss",
    now: (row) => row.ping?.lossRatio ?? null,
    share: true,
    unit: "percent",
  },
];

export function metricById(id: string | null | undefined): Metric | null {
  return METRICS.find((metric) => metric.id === id) ?? null;
}

/** Former names of the chart in links people may have kept. */
export function metricFromResourceMetric(
  value: string | null,
): MetricId | null {
  switch (value) {
    case "cpu_load":
      return "load";
    case "memory_used":
      return "memory";
    case "disk_free":
      return "disk";
    default:
      return null;
  }
}

/** The samples of one metric out of a server's history. */
function metricSamples(
  data: ServerHistoryData,
  metric: MetricId,
  direction: Direction,
): Array<{ at: number; value: number | null }> {
  switch (metric) {
    case "network":
      return (data.network ?? []).map((sample) => ({
        at: sample.at,
        value: byDirection(direction, sample.received, sample.sent),
      }));
    case "traffic":
      return (data.traffic ?? []).map((sample) => ({
        at: sample.at,
        value:
          direction === "both"
            ? sample.total
            : direction === "received"
              ? sample.received
              : sample.sent,
      }));
    case "latency":
    case "loss": {
      const target = data.ping?.find((candidate) => candidate.primary);
      return (target?.samples ?? []).map((sample) => ({
        at: sample.at,
        value: metric === "latency" ? sample.latency_avg_ms : sample.loss_ratio,
      }));
    }
    default:
      return (data.resources ?? []).map((sample) => ({
        at: sample.at,
        value:
          metric === "cpu"
            ? sample.cpu
            : metric === "load"
              ? sample.load1
              : metric === "memory"
                ? sample.memory
                : metric === "disk"
                  ? sample.disk
                  : metric === "swap"
                    ? sample.swap
                    : sample.tcp !== null && sample.udp !== null
                      ? sample.tcp + sample.udp
                      : null,
      }));
  }
}

/** Which half of the monitoring API holds a metric. */
export function metricProjection(metric: MetricId): "ping" | "resources" {
  return metric === "latency" || metric === "loss" ? "ping" : "resources";
}

/** Puts several servers on one time axis. */
export function metricLines(
  histories: ReadonlyArray<{ id: string; view: ClientMonitoringView | null }>,
  metric: MetricId,
  direction: Direction,
): { times: number[]; valuesById: Map<string, Array<number | null>> } {
  const samplesById = histories.map(({ id, view }) => ({
    id,
    samples: new Map(
      view
        ? metricSamples(fromClientMonitoring(view), metric, direction).map(
            ({ at, value }) => [at, value],
          )
        : [],
    ),
  }));
  const times = [
    ...new Set(samplesById.flatMap(({ samples }) => [...samples.keys()])),
  ].sort((left, right) => left - right);
  return {
    times,
    valuesById: new Map(
      samplesById.map(({ id, samples }) => [
        id,
        times.map((at) => samples.get(at) ?? null),
      ]),
    ),
  };
}

export function byDirection(
  direction: Direction,
  received: number | null,
  sent: number | null,
): number | null {
  if (direction === "received") return received;
  if (direction === "sent") return sent;
  return received === null || sent === null ? null : received + sent;
}

function trafficNow(row: ServerRow, direction: Direction): number | null {
  const { record, state } = row.traffic;
  if (!record || state === "not_set_up" || state === "unknown") return null;
  return direction === "both"
    ? record.total_bytes
    : direction === "received"
      ? record.rx_bytes
      : record.tx_bytes;
}

function ratio(percent: number | null): number | null {
  return percent === null ? null : percent / 100;
}
