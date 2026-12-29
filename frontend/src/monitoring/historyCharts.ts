import type {
  ChartRangeBounds,
  ChartSeries,
  ChartThreshold,
  ChartUnit,
  ChartYScale,
} from "../components/charts";
import { CHART_COLOR } from "../components/charts/colors";
import { latestValue } from "../components/charts/frame";
import type { ChartKind } from "../components/charts/plot";
import { smoothPingLoss, summarizePingHistory } from "../pingHistory";
import type {
  HistoryRange,
  PingHistoryTarget,
  ResourceSample,
  ServerHistoryData,
} from "./history";
import { trafficBars } from "./trafficBars";

/** One chart of a server's history, ready to draw. */
export type HistoryChart = {
  empty: string;
  help: string;
  /** Part of the CSV file name. */
  id: string;
  kind: ChartKind;
  range: ChartRangeBounds;
  series: ChartSeries[];
  thresholds?: ChartThreshold[];
  times: number[];
  title: string;
  unit: ChartUnit;
  yScale?: ChartYScale;
} & HistoryFacts;

type HistoryFacts = {
  /**
   * Size of the memory or the disks, for the line beside the title. The last
   * known one, because a server can grow or shrink within the range.
   */
  capacityBytes?: number | null;
  cores?: number | null;
  resets?: number;
};

/**
 * The charts of one server in reading order: what is busy, what is full, what
 * goes over the wire. A group the caller may not see is left out.
 */
export function performanceCharts(
  data: ServerHistoryData,
  {
    timeZone,
    trafficCounted,
  }: {
    timeZone: string | null;
    /** False when nobody set up traffic counting for this server. */
    trafficCounted: boolean;
  },
): HistoryChart[] {
  const charts: HistoryChart[] = [];
  if (data.resources)
    charts.push(...resourceCharts(data.resources, data.range));
  if (data.network) {
    charts.push({
      empty: "No network speed in this range",
      help: "Average speed within each interval, over the interfaces chosen for this server. A short burst can be higher.",
      id: "network",
      kind: "line",
      range: data.range,
      series: [
        {
          color: CHART_COLOR.received,
          exportLabel: "Received (bps)",
          id: "received",
          label: "Received",
          values: data.network.map((sample) => sample.received),
        },
        {
          color: CHART_COLOR.sent,
          exportLabel: "Sent (bps)",
          id: "sent",
          label: "Sent",
          values: data.network.map((sample) => sample.sent),
        },
      ],
      times: data.network.map((sample) => sample.at),
      title: "Network",
      unit: "byte_rate",
    });
  }
  // Without counting there is nothing to wait for; the chart would stay empty.
  if (data.traffic && (trafficCounted || data.traffic.length > 0)) {
    const bars = trafficBars(data.traffic, data.range, timeZone);
    charts.push({
      empty: "No traffic was counted in this range",
      help: trafficCounted
        ? "Bytes counted on the interfaces chosen for traffic accounting. Intervals in which a counter started again are left out of the sum."
        : "Bytes counted by former settings. Traffic of this server is not counted at the moment.",
      id: "traffic",
      kind: "bars",
      range: bars.range,
      resets: bars.resets,
      series: [
        {
          color: CHART_COLOR.received,
          id: "received",
          label: "Received",
          values: bars.received,
        },
        {
          color: CHART_COLOR.sent,
          id: "sent",
          label: "Sent",
          values: bars.sent,
        },
        {
          color: CHART_COLOR.total,
          defaultHidden: true,
          id: "total",
          label: "Total",
          values: bars.total,
        },
      ],
      times: bars.times,
      title: `${trafficCounted ? "Traffic" : "Earlier traffic"} per ${bars.per}`,
      unit: "bytes",
    });
  }
  return charts;
}

function resourceCharts(
  samples: ResourceSample[],
  range: HistoryRange,
): HistoryChart[] {
  const times = samples.map((sample) => sample.at);
  const values = (read: (sample: ResourceSample) => number | null) =>
    samples.map(read);
  const cores = latestValue(values((sample) => sample.cores));
  const load1 = values((sample) => sample.load1);
  const swap = values((sample) => sample.swap);
  const base = { kind: "line", range, times } as const;
  return [
    {
      ...base,
      cores,
      empty: "No CPU usage in this range",
      help: "Busy time as a share of all CPU time, averaged over each interval.",
      id: "cpu",
      kind: "area",
      series: [
        { id: "cpu", label: "CPU", values: values((sample) => sample.cpu) },
      ],
      title: "CPU",
      unit: "percent",
    },
    {
      ...base,
      empty: "No load in this range",
      help: "How many processes were running or waiting, averaged over 1, 5 and 15 minutes. More than the number of cores means that processes had to wait.",
      id: "load",
      series: [
        { color: "--c1", id: "load1", label: "1 min", values: load1 },
        {
          color: "--c3",
          id: "load5",
          label: "5 min",
          values: values((sample) => sample.load5),
        },
        {
          color: "--c5",
          id: "load15",
          label: "15 min",
          values: values((sample) => sample.load15),
        },
      ],
      thresholds: coreLine(cores, highest(load1)),
      title: "Load",
      unit: "load",
    },
    {
      ...base,
      capacityBytes: latestValue(values((sample) => sample.memoryBytes)),
      empty: "No memory usage in this range",
      help: "Memory that is not available to new processes. Caches that can be dropped do not count as used.",
      id: "memory",
      kind: swap.some((value) => value !== null) ? "line" : "area",
      series: [
        {
          color: "--c1",
          id: "memory",
          label: "Memory",
          values: values((sample) => sample.memory),
        },
        ...(swap.some((value) => value !== null)
          ? [{ color: "--c2", id: "swap", label: "Swap", values: swap }]
          : []),
      ],
      title: "Memory",
      unit: "percent",
    },
    {
      ...base,
      capacityBytes: latestValue(values((sample) => sample.diskBytes)),
      empty: "No disk usage in this range",
      help: "Used space on all local file systems together.",
      id: "disk",
      kind: "area",
      series: [
        { id: "disk", label: "Disk", values: values((sample) => sample.disk) },
      ],
      title: "Disk",
      unit: "percent",
    },
    {
      ...base,
      empty: "No connections were counted in this range",
      help: "Open TCP and UDP sockets, including those that only listen.",
      id: "connections",
      series: [
        {
          color: "--c1",
          id: "tcp",
          label: "TCP",
          values: values((sample) => sample.tcp),
        },
        {
          color: "--c2",
          id: "udp",
          label: "UDP",
          values: values((sample) => sample.udp),
        },
      ],
      title: "Connections",
      unit: "count",
    },
  ];
}

/**
 * The number of cores gives load its meaning. Far above the curve it would
 * only press the curve flat, so it appears once the load comes near it.
 */
const NEAR_CORES = 0.5;

function coreLine(
  cores: number | null,
  load: number | null,
): ChartThreshold[] | undefined {
  return cores !== null && load !== null && load >= cores * NEAR_CORES
    ? [
        {
          label: `${cores} ${cores === 1 ? "core" : "cores"}`,
          labelOnly: true,
          value: cores,
        },
      ]
    : undefined;
}

/* Ping --------------------------------------------------------------------------- */

export type PingMetric = "latency" | "loss";

export type PingTargetSummary = {
  latencyMs: number | null;
  lossRatio: number | null;
  target: PingHistoryTarget;
};

/** Averages over the range: loss by probes sent, latency by answers received. */
export function pingSummaries(
  targets: readonly PingHistoryTarget[],
): PingTargetSummary[] {
  return targets.map((target) => {
    const { latency, loss } = summarizePingHistory(target.samples);
    return { latencyMs: latency, lossRatio: loss, target };
  });
}

/** One line per target. Missing checks stay gaps, also for the smoothed loss. */
export function pingSeries(
  targets: readonly PingHistoryTarget[],
  range: HistoryRange,
  metric: PingMetric,
): { series: ChartSeries[]; times: number[] } {
  const times = timeline(range);
  const series = targets.map((target): ChartSeries => {
    const byTime = new Map(target.samples.map((sample) => [sample.at, sample]));
    const samples = times.map((at) => byTime.get(at) ?? null);
    return {
      color: target.color ?? undefined,
      id: target.id,
      label: target.name,
      values:
        metric === "latency"
          ? samples.map((sample) => sample?.latency_avg_ms ?? null)
          : smoothPingLoss(samples, range.stepSecs),
    };
  });
  return { series, times };
}

/** The API never sends more; a wrong step must not freeze the page. */
const MOST_BUCKETS = 1_442;

/** Every bucket of the range, whether or not something was measured in it. */
function timeline(range: HistoryRange): number[] {
  const step = range.stepSecs;
  const first = Math.floor(range.startUnix / step) * step;
  const last = Math.floor(range.endUnix / step) * step;
  const buckets = Math.min(MOST_BUCKETS, Math.floor((last - first) / step) + 1);
  return Array.from(
    { length: Math.max(0, buckets) },
    (_, index) => first + index * step,
  );
}

function highest(values: ReadonlyArray<number | null>): number | null {
  return values.reduce<number | null>(
    (most, value) =>
      value === null ? most : most === null ? value : Math.max(most, value),
    null,
  );
}
