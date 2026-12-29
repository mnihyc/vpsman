import { Star } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import type { ServerHistoryData } from "../../monitoring/history";
import {
  pingSeries,
  pingSummaries,
  type PingTargetSummary,
} from "../../monitoring/historyCharts";
import { pingStateLook } from "../../monitoring/pingState";
import { pingLossWindowSecs } from "../../pingHistory";
import { Checkbox, Tooltip } from "../../ui/controls";
import { Empty, Skeleton, Status } from "../../ui/display";
import { ChartCard } from "./ChartCard";
import { resolveSeriesColor } from "./colors";
import { spokenStep } from "./timeLabels";
import { TimeSeriesChart } from "./TimeSeriesChart";
import { formatChartValue } from "./units";

/**
 * Latency and loss belong together: a slow answer and a missing one are the
 * same complaint. The list beside the charts names, compares and hides them.
 */
export function PingHistory({
  data,
  exportName,
  hiddenIds,
  loading,
  onHiddenIdsChange,
  onRangeSelect,
  setup,
}: {
  data: ServerHistoryData | null;
  exportName: (id: string) => string;
  hiddenIds: readonly string[];
  loading: boolean;
  onHiddenIdsChange: (ids: string[]) => void;
  onRangeSelect: (startUnix: number, endUnix: number) => void;
  /** What to do when no ping target checks the server. */
  setup?: ReactNode;
}) {
  const targets = data?.ping ?? [];
  const summaries = useMemo(() => pingSummaries(targets), [targets]);
  const latency = useMemo(
    () => (data ? pingSeries(targets, data.range, "latency") : null),
    [data, targets],
  );
  const loss = useMemo(
    () => (data ? pingSeries(targets, data.range, "loss") : null),
    [data, targets],
  );
  if (data && targets.length === 0) {
    return (
      <Empty compact title="No ping target checks this server">
        {setup}
      </Empty>
    );
  }
  const shown = targets.filter((target) => !hiddenIds.includes(target.id));
  const shared = {
    busy: loading,
    hiddenIds,
    legend: "none",
    minVisible: 0,
    onHiddenIdsChange,
    onRangeSelect,
    range: data?.range,
    syncGroup: "server-history",
  } as const;
  const nothing =
    shown.length === 0 && targets.length > 0
      ? "Choose a ping target from the list"
      : "No results in this range";
  return (
    <div className="histPing">
      <div className="histPingCharts">
        <ChartCard
          info="Average time until an answer came back. Pings without an answer are not part of it; they count as loss."
          title="Latency"
        >
          <TimeSeriesChart
            {...shared}
            empty={nothing}
            exportName={exportName("ping-latency")}
            label="Ping latency"
            series={shown.length === 0 ? [] : (latency?.series ?? [])}
            times={latency?.times ?? []}
            unit="ms"
          />
        </ChartCard>
        <ChartCard
          info={
            data
              ? `Share of pings without an answer, averaged over ${spokenStep(pingLossWindowSecs(data.range.stepSecs))} so that one lost ping does not look like an outage. Gaps mean that nothing was checked.`
              : undefined
          }
          title="Packet loss"
        >
          <TimeSeriesChart
            {...shared}
            empty={nothing}
            exportName={exportName("ping-loss")}
            label="Ping packet loss"
            series={shown.length === 0 ? [] : (loss?.series ?? [])}
            times={loss?.times ?? []}
            unit="percent"
            yScale="zero"
          />
        </ChartCard>
      </div>
      <div aria-label="Ping targets" className="histTargets" role="group">
        <div className="histTargetHead">
          <Checkbox
            checked={shown.length === targets.length && targets.length > 0}
            disabled={targets.length === 0}
            label={
              shown.length === targets.length
                ? "All targets"
                : `${shown.length} of ${targets.length} targets`
            }
            onChange={(checked) =>
              onHiddenIdsChange(
                checked ? [] : targets.map((target) => target.id),
              )
            }
          />
          <span>Latency</span>
          <span>Loss</span>
        </div>
        {data
          ? summaries.map((summary) => (
              <TargetRow
                hidden={hiddenIds.includes(summary.target.id)}
                key={summary.target.id}
                onHiddenChange={(hidden) =>
                  onHiddenIdsChange(
                    hidden
                      ? [...hiddenIds, summary.target.id]
                      : hiddenIds.filter((id) => id !== summary.target.id),
                  )
                }
                summary={summary}
              />
            ))
          : [0, 1, 2].map((row) => (
              <div className="histTarget" key={row}>
                <Skeleton width="70%" />
              </div>
            ))}
      </div>
    </div>
  );
}

function TargetRow({
  hidden,
  onHiddenChange,
  summary: { latencyMs, lossRatio, target },
}: {
  hidden: boolean;
  onHiddenChange: (hidden: boolean) => void;
  summary: PingTargetSummary;
}) {
  const state = pingStateLook(target.state);
  return (
    <label className="histTarget" data-hidden={hidden || undefined}>
      <input
        checked={!hidden}
        onChange={(event) => onHiddenChange(!event.target.checked)}
        type="checkbox"
      />
      <i
        aria-hidden
        style={{
          background: target.color
            ? resolveSeriesColor(target.color)
            : undefined,
        }}
      />
      <span className="histTargetName">
        <span>{target.name}</span>
        {target.primary && (
          <Tooltip content="Shown on the server's card">
            <Star aria-label="Shown on the server's card" />
          </Tooltip>
        )}
        {state && state.tone !== "ok" && (
          <Status detail={target.reason} tone={state.tone}>
            {state.label}
          </Status>
        )}
      </span>
      <span className="num">{formatChartValue(latencyMs, "ms")}</span>
      <span className="num">{formatChartValue(lossRatio, "percent")}</span>
    </label>
  );
}
