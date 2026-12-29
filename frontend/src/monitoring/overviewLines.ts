import type { DashboardOverviewRecord } from "../types";
import { timestampMillis } from "../utils";
import { finite, type HistoryRange, type TrafficSample } from "./history";
import { keptStep, keptTrafficStep, requestPoints } from "./historyQuery";
import type { ChartRange } from "../components/charts/range";
import { byDirection, type Direction, type MetricId } from "./metrics";

/** Time axis of an overview, which names its bounds but not its step. */
export function overviewRange(
  overview: DashboardOverviewRecord,
  range: ChartRange,
  maxPoints: number,
): HistoryRange {
  const { end_unix: endUnix, start_unix: startUnix } = overview.time_range;
  const age =
    Math.floor(timestampMillis(overview.generated_at) / 1000) - startUnix;
  const intervals = requestPoints(range, maxPoints) - 1;
  const asked = Math.max(
    60,
    Math.ceil(Math.ceil((endUnix - startUnix) / intervals) / 60) * 60,
  );
  const stepSecs = Math.max(asked, keptStep(age));
  return {
    coarse: stepSecs > asked,
    endUnix,
    startUnix,
    stepSecs,
    trafficStepSecs: Math.max(asked, keptTrafficStep(age)),
  };
}

export type OverviewLines = {
  /** Highest first. */
  ids: string[];
  /** What the servers are ranked by. */
  peaks: Map<string, number>;
  times: number[];
  valuesById: Map<string, Array<number | null>>;
};

/** Curves of the servers with the highest peak in the range. */
export function peakLines(
  overview: DashboardOverviewRecord,
  metric: MetricId,
): OverviewLines {
  // The control plane measures free space; people ask how full a disk is.
  const read = (value: number | null) => {
    const checked = finite(value);
    return checked === null || metric !== "disk" ? checked : 1 - checked;
  };
  return onOneAxis(
    overview.resource_curve.series.map((series) => ({
      id: series.client_id,
      peak: read(series.peak),
      points: new Map(
        series.points.map((point) => [
          Math.floor(timestampMillis(point.bucket_start) / 1000),
          read(point.value),
        ]),
      ),
    })),
  );
}

/** Traffic of the servers that moved most in the range. */
export function trafficLines(
  overview: DashboardOverviewRecord,
  direction: Direction,
): OverviewLines {
  return onOneAxis(
    overview.network.traffic_series.map((series) => ({
      id: series.client_id,
      peak: byDirection(direction, series.rx_bytes, series.tx_bytes),
      points: new Map(
        series.points.map((point) => [
          Math.floor(timestampMillis(point.bucket_start) / 1000),
          byDirection(
            direction,
            finite(point.rx_bytes),
            finite(point.tx_bytes),
          ),
        ]),
      ),
    })),
  );
}

function onOneAxis(
  lines: ReadonlyArray<{
    id: string;
    peak: number | null;
    points: Map<number, number | null>;
  }>,
): OverviewLines {
  const times = [
    ...new Set(lines.flatMap((line) => [...line.points.keys()])),
  ].sort((left, right) => left - right);
  return {
    ids: lines.map((line) => line.id),
    peaks: new Map(
      lines.flatMap((line) =>
        line.peak === null ? [] : [[line.id, line.peak]],
      ),
    ),
    times,
    valuesById: new Map(
      lines.map((line) => [
        line.id,
        times.map((time) => line.points.get(time) ?? null),
      ]),
    ),
  };
}

/** Speed of all servers together. */
export function totalSpeed(overview: DashboardOverviewRecord): {
  received: number[];
  sent: number[];
  times: number[];
} {
  const { points } = overview.network;
  return {
    received: points.map((point) => point.rx_bps),
    sent: points.map((point) => point.tx_bps),
    times: points.map((point) =>
      Math.floor(timestampMillis(point.bucket_start) / 1000),
    ),
  };
}

/** Traffic of all servers together. */
export function totalTraffic(
  overview: DashboardOverviewRecord,
): TrafficSample[] {
  return overview.network.traffic_points.map((point) => {
    const received = finite(point.rx_bytes);
    const sent = finite(point.tx_bytes);
    return {
      at: Math.floor(timestampMillis(point.bucket_start) / 1000),
      received,
      resets: 0,
      sent,
      total: received === null || sent === null ? null : received + sent,
    };
  });
}
