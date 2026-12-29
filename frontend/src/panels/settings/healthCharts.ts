import type { ChartRangeBounds, ChartSeries } from "../../components/charts";
import type { SystemDashboardRecord } from "../../types";
import { timestampMillis } from "../../utils";

/** One line of a chart and how its samples are read. */
export type SystemLine = {
  color?: string;
  label: string;
  metric: string;
  /**
   * peak: the highest value of every step, because short peaks are what fills
   * a limit. added: how much a counter grew, as its total says nothing.
   */
  read: "added" | "peak";
};

const DAY = 24 * 3_600;
const WINDOW_SECS: Record<string, number> = {
  "15m": 900,
  "1h": 3_600,
  "8h": 8 * 3_600,
  "1d": DAY,
  "7d": 7 * DAY,
  "30d": 30 * DAY,
  "90d": 90 * DAY,
  "180d": 180 * DAY,
  "1y": 365 * DAY,
};

const unixOf = (time: string) => timestampMillis(time) / 1000;

export function systemChart(
  dashboard: SystemDashboardRecord,
  lines: readonly SystemLine[],
): { series: ChartSeries[]; times: string[] } {
  const pointsOf = (metric: string) =>
    dashboard.series.find((entry) => entry.metric === metric)?.points ?? [];
  const times = [
    ...new Set(
      lines.flatMap((line) =>
        pointsOf(line.metric).map((point) => point.bucket_start),
      ),
    ),
  ].sort((left, right) => unixOf(left) - unixOf(right));
  return {
    series: lines.flatMap((line): ChartSeries[] => {
      const points = pointsOf(line.metric);
      if (points.length === 0) return [];
      const values = new Map(
        points.map((point, index) => {
          if (line.read === "peak") return [point.bucket_start, point.max_value];
          const before = points[index - 1]?.latest_value;
          // A smaller total means that the gateway started again at zero.
          const added =
            before === undefined
              ? null
              : point.latest_value >= before
                ? point.latest_value - before
                : point.latest_value;
          return [point.bucket_start, added];
        }),
      );
      return [
        {
          color: line.color,
          id: line.metric,
          label: line.label,
          values: times.map((time) => values.get(time) ?? null),
        },
      ];
    }),
    times,
  };
}

/** The axis always spans the chosen range, however little data there is. */
export function systemRange(
  dashboard: SystemDashboardRecord,
): ChartRangeBounds {
  const endUnix = unixOf(dashboard.generated_at);
  const first = Math.min(
    ...dashboard.series.flatMap((entry) =>
      entry.points.slice(0, 1).map((point) => unixOf(point.bucket_start)),
    ),
  );
  const span = WINDOW_SECS[dashboard.window];
  return {
    endUnix,
    startUnix: span
      ? endUnix - span
      : Number.isFinite(first)
        ? first
        : endUnix - DAY,
    stepSecs: dashboard.bucket_secs,
  };
}
