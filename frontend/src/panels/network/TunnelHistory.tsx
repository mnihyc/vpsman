import { useMemo } from "react";
import { ConsoleDataGrid } from "../../components/ConsoleDataGrid";
import {
  ChartCard,
  RangePicker,
  rangeName,
  TimeSeriesChart,
  type ChartRange,
} from "../../components/charts";
import { RouteLink, useServers } from "../../console/navigation";
import { useListMemory } from "../../listMemory";
import type { NetworkObservationRecord, TunnelPlanRecord } from "../../types";
import { Segmented } from "../../ui/controls";
import { Notice } from "../../ui/display";
import { LoadNotice, NOT_LOADED } from "./LoadNotice";
import {
  ResultDetails,
  resultKind,
  ResultLines,
  useResultColumns,
} from "./resultColumns";
import {
  inBounds,
  pingSeries,
  pingTrendSeries,
  rangeBounds,
  speedSeries,
  speedTests,
  type Bounds,
  type PairSeries,
} from "./tunnelHistory";
import {
  TUNNEL_RESULT_LIMIT,
  type TunnelHistoryData,
} from "./useTunnelHistory";

type HistoryProps = {
  history: TunnelHistoryData;
  onRangeChange: (range: ChartRange) => void;
  plan: TunnelPlanRecord;
  range: ChartRange;
};

/** The time axis ends where the data was read, not at every new render. */
function useBounds({ loadedAt, trends }: TunnelHistoryData, range: ChartRange) {
  return useMemo((): Bounds => {
    const now = Math.floor((loadedAt ?? Date.now()) / 1_000);
    return (
      rangeBounds(range, now) ?? {
        endUnix: now,
        startUnix: Math.min(
          now - 86_400,
          ...trends.map((trend) =>
            Math.floor(
              Date.parse(trend.bucket_start ?? trend.latest_observed_at) /
                1_000,
            ),
          ),
        ),
      }
    );
  }, [loadedAt, range, trends]);
}

/** Completes a sentence such as "No pings ...". */
function rangeText(range: ChartRange): string {
  if (range.window === "custom") return "in this period";
  return range.window === "all"
    ? "yet"
    : `in the ${rangeName(range).toLowerCase()}`;
}

/** Latency, loss and speed of one tunnel over time. */
export function TunnelCharts({
  history,
  onRangeChange,
  plan,
  range,
}: HistoryProps) {
  const { name } = useServers();
  const left = name(plan.left_client_id);
  const right = name(plan.right_client_id);
  const { averaged, results, trends } = history;
  const bounds = useBounds(history, range);
  const pings = useMemo(
    () =>
      averaged
        ? pingTrendSeries(trends, plan)
        : pingSeries(results, plan, bounds),
    [averaged, bounds, plan, results, trends],
  );
  const speeds = useMemo(
    () =>
      speedSeries(
        speedTests(
          results.filter((result) => inBounds(result, bounds)),
          plan,
        ),
      ),
    [bounds, plan, results],
  );
  const meta =
    pings.latency.times.length > 0 && pings.latency.stepSecs > 0
      ? `${stepName(pings.latency.stepSecs)} averages`
      : undefined;
  const when = rangeText(range);
  const chart = (
    label: string,
    unit: "mbps" | "ms" | "percent",
    lines: PairSeries,
    names: [string, string],
    empty: string,
  ) => (
    <TimeSeriesChart
      busy={!history.loaded || (history.loading && averaged)}
      empty={empty}
      exportName={`${plan.name}-${label.toLowerCase()}`}
      kind={unit === "mbps" ? "points" : "line"}
      label={`${label} of ${plan.name}`}
      onRangeSelect={(startUnix, endUnix) =>
        onRangeChange({ endUnix, startUnix, window: "custom" })
      }
      range={{ ...bounds, stepSecs: lines.stepSecs || undefined }}
      series={[
        { id: "left", label: names[0], values: lines.left },
        { id: "right", label: names[1], values: lines.right },
      ]}
      size="sm"
      syncGroup={`tunnel:${plan.id}`}
      thresholds={
        unit === "mbps"
          ? [
              {
                label: "Set bandwidth",
                value: plan.plan.bandwidth_mbps,
              },
            ]
          : undefined
      }
      times={lines.times}
      unit={unit}
      yScale={unit === "percent" ? "zero" : undefined}
    />
  );

  return (
    <div className="netHistory">
      <div className="netHistoryHead">
        <h2>History</h2>
        <RangePicker onChange={onRangeChange} value={range} />
      </div>
      <LoadNotice
        error={history.error}
        loadedAt={history.loadedAt}
        onRetry={history.reload}
        what="The history"
      />
      {(history.loaded || !history.error) && (
        <div className="netCharts">
          <ChartCard
            info="Round trip of a ping through the tunnel, measured at each end."
            meta={meta}
            title="Latency"
          >
            {chart(
              "Latency",
              "ms",
              pings.latency,
              [`From ${left}`, `From ${right}`],
              pings.loss.times.length > 0
                ? `No ping got through ${when}`
                : `No pings ${when}`,
            )}
          </ChartCard>
          <ChartCard
            info="Share of pings without an answer. Some networks drop pings on purpose."
            meta={meta}
            title="Loss"
          >
            {chart(
              "Loss",
              "percent",
              pings.loss,
              [`From ${left}`, `From ${right}`],
              `No pings ${when}`,
            )}
          </ChartCard>
          <ChartCard
            info="Speed tests are started by hand. The receiving server measures."
            title="Speed"
          >
            {chart(
              "Speed",
              "mbps",
              speeds,
              [`${left} to ${right}`, `${right} to ${left}`],
              `No speed test ${when}`,
            )}
          </ChartCard>
        </div>
      )}
    </div>
  );
}

const NEWEST = 8;

/**
 * The last tests somebody started and everything that failed. The many pings
 * that got through are in the charts.
 */
export function NewestResults({ history, plan, range }: HistoryProps) {
  const bounds = useBounds(history, range);
  const telling = useMemo(() => {
    const telling = history.results.filter(
      (result) =>
        inBounds(result, bounds) &&
        (result.source !== "automatic" || result.healthy === false),
    );
    // Both servers store the same transfer; the one that received it counts.
    const received = new Set(
      telling
        .filter((result) => result.role === "server")
        .map((result) => result.job_id),
    );
    return telling.filter(
      (result) => result.role !== "client" || !received.has(result.job_id),
    );
  }, [bounds, history.results]);
  if (!history.loaded) return null;
  return (
    <section aria-label="Tests by hand and failures" className="netNewest">
      <div className="netHistoryHead">
        <h2>Tests by hand and failures</h2>
        <RouteLink
          item={plan.id}
          subpage="tunnel_plans"
          tab="results"
          view="Network"
        >
          {telling.length > NEWEST
            ? `All results, ${telling.length - NEWEST} more of these`
            : "All results"}
        </RouteLink>
      </div>
      {telling.length > 0 ? (
        <ResultLines results={telling.slice(0, NEWEST)} />
      ) : (
        <p className="muted">
          No test by hand and no failure {rangeText(range)}.
        </p>
      )}
    </section>
  );
}

type ResultFilter = "all" | "failed" | "manual";

const RESULT_FILTERS: Record<
  ResultFilter,
  { label: string; matches: (result: NetworkObservationRecord) => boolean }
> = {
  all: { label: "All", matches: () => true },
  failed: { label: "Failed", matches: (result) => result.healthy === false },
  manual: { label: "By hand", matches: (result) => result.source !== "automatic" },
};

/** Every single result of one tunnel. */
export function TunnelResults({
  history,
  onRangeChange,
  plan,
  range,
}: HistoryProps) {
  // The same for the next tunnel: whoever looks for failures goes on with it.
  const [filter, setFilter] = useListMemory<ResultFilter>(
    "tunnel-results:show",
    "all",
  );
  const [search, setSearch] = useListMemory("tunnel-results:search", "");
  const bounds = useBounds(history, range);
  const columns = useResultColumns();
  const inRange = useMemo(
    () => history.results.filter((result) => inBounds(result, bounds)),
    [bounds, history.results],
  );
  const when = rangeText(range);
  return (
    <>
      {(history.error || history.truncated || history.averaged) && (
        <div className="netNotices">
          <LoadNotice
            error={history.error}
            loadedAt={history.loadedAt}
            onRetry={history.reload}
            what="The results"
          />
          {history.truncated && (
            <Notice tone="warn">
              Only the newest {TUNNEL_RESULT_LIMIT.toLocaleString()} results are
              shown. Choose a shorter period to see every one.
            </Notice>
          )}
          {history.averaged && (
            <Notice>
              Automatic pings are kept one by one for a day. Older ones only
              count in the averages of the charts.
            </Notice>
          )}
        </div>
      )}
      <ConsoleDataGrid
        columns={columns}
        detailSize="md"
        detailTitle={(result) => resultKind(result)}
        empty={
          !history.loaded
            ? NOT_LOADED
            : filter === "failed"
              ? `Nothing failed ${when}`
              : filter === "manual"
                ? `No tests by hand ${when}`
                : history.hidesEarlier
                  ? "No results since the tunnel was changed"
                  : `No results ${when}`
        }
        fill
        getRowId={(result) => result.id}
        itemLabel="results"
        loading={!history.loaded && !history.error}
        onSearchChange={setSearch}
        pageResetKey={filter}
        renderExpandedRow={(result) => <ResultDetails result={result} />}
        rows={inRange.filter(RESULT_FILTERS[filter].matches)}
        search={search}
        searchPlaceholder="Filter by result, test, server or job"
        storageKey="vpsman.network.tunnelResults"
        title={`Results of ${plan.name}`}
        toolbarActions={
          <>
            <Segmented
              label="Show"
              onChange={setFilter}
              options={(Object.keys(RESULT_FILTERS) as ResultFilter[]).map(
                (id) => ({
                  count: history.loaded
                    ? inRange.filter(RESULT_FILTERS[id].matches).length
                    : undefined,
                  label: RESULT_FILTERS[id].label,
                  value: id,
                }),
              )}
              value={filter}
            />
            <RangePicker onChange={onRangeChange} value={range} />
          </>
        }
      />
    </>
  );
}

function stepName(seconds: number): string {
  if (seconds % 86_400 === 0) return `${seconds / 86_400} day`;
  if (seconds % 3_600 === 0) return `${seconds / 3_600} hour`;
  if (seconds % 60 === 0) return `${seconds / 60} minute`;
  return `${seconds} second`;
}
