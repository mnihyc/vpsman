import { Camera, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ChartCard,
  CHART_COLOR,
  RangePicker,
  seriesSwatch,
  TimeSeriesChart,
  useSeriesLooks,
  type ChartRange,
  type ChartSeries,
} from "../../components/charts";
import { spokenStep } from "../../components/charts/timeLabels";
import { useMediaQuery } from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation } from "../../console/navigation";
import { NoServers } from "../../console/NoServers";
import {
  compareFromQuery,
  compareQuery,
  DETAIL_POINTS,
  readCompareState,
  writeCompareState,
  type CompareState,
  type Detail,
} from "../../monitoring/compareState";
import {
  OVERVIEW_MAX_DAYS,
  overviewPath,
  overviewScope,
} from "../../monitoring/fleetOverview";
import { historyRefreshMs } from "../../monitoring/historyQuery";
import { historyRange } from "../../monitoring/history";
import {
  metricById,
  metricLines,
  metricProjection,
  METRICS,
  type Direction,
  type Metric,
} from "../../monitoring/metrics";
import {
  overviewRange,
  peakLines,
  totalSpeed,
  totalTraffic,
  trafficLines,
} from "../../monitoring/overviewLines";
import {
  patchQuery,
  rangeQuery,
  useQueryParams,
} from "../../monitoring/queryState";
import {
  isReporting,
  MOST_COMPARED,
  rankServers,
  withTick,
  type ServerOrder,
} from "../../monitoring/ranking";
import { trafficBars } from "../../monitoring/trafficBars";
import { firstValueAt, usePageRange } from "../../monitoring/useFirstRange";
import { useFleetOverview } from "../../monitoring/useFleetOverview";
import { useServerHistories } from "../../monitoring/useServerHistories";
import { useSteadyTop } from "../../monitoring/useSteadyTop";
import { MONITORING_REFRESH_INTERVAL_MS } from "../../constants";
import { newestRollups } from "../../servers/serverMetrics";
import { useServerRows } from "../../servers/useServerRows";
import { usePanelDisplaySettings } from "../../panelDisplay";
import {
  Button,
  IconButton,
  Segmented,
  ToolbarSelect,
} from "../../ui/controls";
import { LoadingRows, Notice } from "../../ui/display";
import { PageActions, PageFill, PageSummary } from "../../ui/page";
import { formatMoment, getPreferredTimeZone } from "../../utils";
import { FleetSnapshot, snapshotGroup } from "./FleetSnapshot";
import { LeftOutServers } from "./LeftOutServers";
import { MetricChoice } from "./MetricChoice";
import { SavedViews } from "./SavedViews";
import { ServerList } from "./ServerList";
import { useFormerLinks } from "./useFormerLinks";
import { useLeftOut } from "./useLeftOut";

/** Which servers are busy, and how did that change over time? */
export function ServersPage() {
  const { agents, dashboard, scope } = useConsole();
  const { go } = useNavigation();
  const { preferences } = usePanelDisplaySettings();
  const [params, changeParams] = useQueryParams();
  const { loaded, pinRange, range, setRange, settled } =
    usePageRange("servers");
  const [remembered, setRemembered] = useState(readCompareState);
  const state = useMemo(
    () => compareFromQuery(params, remembered),
    [params, remembered],
  );
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const narrow = useMediaQuery("(max-width: 1100px)");
  // On short phones put metric and range together to keep ordering and
  // grouping within reach below the plot.
  const shortPhone = useMediaQuery("(max-width: 720px) and (max-height: 720px)");
  const timeZone = getPreferredTimeZone();
  const metric = metricById(state.metric) ?? METRICS[0];

  useFormerLinks({ changeParams, go, params, setScope: scope.setFleetQuery });

  /** The entry left behind names all it showed, so that Back returns to it. */
  const pin = useCallback(() => {
    changeParams(compareQuery(state), { replace: true });
    pinRange();
  }, [changeParams, pinRange, state]);
  const change = useCallback(
    (patch: Partial<CompareState>, options: { replace?: boolean } = {}) => {
      const next = { ...state, ...patch };
      writeCompareState(next);
      setRemembered({ ...next, picked: [], together: false });
      if (!options.replace) pin();
      changeParams(compareQuery(next), options);
    },
    [changeParams, pin, state],
  );
  const chooseRange = (next: ChartRange) => {
    pin();
    setRange(next);
  };

  /* Values of now ------------------------------------------------------------- */
  const { cards, rows } = useServerRows();
  // Until both are read, a missing value only means that it is on its way.
  const pending = !dashboard.fleetMetricsKnown || !cards.settled;
  const rollups = useMemo(
    () => newestRollups(dashboard.telemetryRollups),
    [dashboard.telemetryRollups],
  );
  const orders = useMemo(() => ordersOf(metric), [metric]);
  const order = orders.some((option) => option.value === state.order)
    ? state.order
    : "now";

  /* What the control plane works out over all servers ---------------------------- */
  const points = DETAIL_POINTS[state.detail];
  const restoringScope=params.has("scope") || params.has("scope_kind");
  const overScope = useMemo(
    () => restoringScope ? null : overviewScope(scope.fleetQuery, agents,scope.agents),
    [agents, scope.fleetQuery,scope.agents,restoringScope],
  );
  const snapshot = params.get("snapshot");
  const picked = useMemo(() => {
    const known = new Set(rows.map((row) => row.id));
    return state.picked.filter((id) => known.has(id));
  }, [rows, state.picked]);
  const showsTotal =
    metric.additive &&
    overScope !== null &&
    (picked.length > 0 ? state.together : state.total);
  const byRange = order === "range" && overScope !== null;
  const overview = useFleetOverview(
    (showsTotal || byRange) && overScope
      ? overviewPath({
          maxPoints: points,
          metric: metric.peakMetric ?? "cpu_load",
          range,
          scope: overScope,
        })
      : null,
    historyRefreshMs(range, MONITORING_REFRESH_INTERVAL_MS),
    overScope?.kind==="clients"?overScope.ids:undefined,
  );
  const ranking = useMemo(() => {
    const view = overview.entry.view;
    if (!byRange || !view || overview.entry.stale) return null;
    return metric.id === "traffic"
      ? trafficLines(view, state.direction)
      : peakLines(view, metric.id);
  }, [
    byRange,
    metric.id,
    overview.entry.stale,
    overview.entry.view,
    state.direction,
  ]);

  const ranked = useMemo(
    () =>
      rankServers(rows, {
        direction: state.direction,
        metric,
        order,
        peaks: ranking?.peaks,
        rollups,
      }),
    [metric, order, ranking, rollups, rows, state.direction],
  );

  /* Servers in the chart ----------------------------------------------------------- */
  const { leaveOut, leftOut } = useLeftOut();
  const topIds = useSteadyTop(
    ranked
      .filter((entry) => entry.value !== null && !leftOut(entry.row.id))
      .map((entry) => entry.row.id),
    Math.min(
      MOST_COMPARED,
      metric.additive
        ? preferences.dashboard_network_top_limit
        : preferences.dashboard_resource_top_limit,
    ),
    [metric.id, order, state.direction, scope.fleetQuery].join("|"),
  );
  const lineIds = showsTotal
    ? NOBODY
    : picked.length > 0
      ? picked
      : (ranking?.ids ?? (byRange ? NOBODY : topIds));
  const fromRanking = ranking !== null && picked.length === 0;
  const histories = useServerHistories({
    ids: fromRanking ? NOBODY : lineIds,
    maxPoints: points,
    projection: metricProjection(metric.id),
    range,
  });
  const lookOf = useSeriesLooks(lineIds);
  const swatches = useMemo(
    () => new Map(lineIds.map((id) => [id, seriesSwatch(lookOf(id))])),
    [lineIds, lookOf],
  );
  const nameOf = useMemo(
    () => new Map(rows.map((row) => [row.id, row.name])),
    [rows],
  );

  /* The picture ---------------------------------------------------------------------- */
  const entries = lineIds.map((id) => ({ entry: histories.entry(id), id }));
  const versions = entries.map(({ entry }) => entry.loadedAt).join();
  const picture = useMemo((): Picture | null => {
    if (showsTotal) {
      const view = overview.entry.view;
      if (!view) return null;
      const bounds = overviewRange(view, range, points);
      if (metric.id === "traffic") {
        const bars = trafficBars(totalTraffic(view), bounds, timeZone);
        return {
          kind: "bars",
          range: bars.range,
          series: bothWays(state.direction, bars.received, bars.sent),
          times: bars.times,
        };
      }
      const speed = totalSpeed(view);
      return {
        kind: "line",
        range: bounds,
        series: bothWays(state.direction, speed.received, speed.sent),
        times: speed.times,
      };
    }
    const lines = fromRanking
      ? ranking
      : metricLines(
          entries.map(({ entry, id }) => ({ id, view: entry.view })),
          metric.id,
          state.direction,
        );
    const loaded = entries.find(({ entry }) => entry.view)?.entry.view;
    const bounds = fromRanking
      ? overview.entry.view && overviewRange(overview.entry.view, range, points)
      : loaded && historyRange(loaded.range);
    if (!lines || !bounds) return null;
    return {
      kind: "line",
      range: {
        ...bounds,
        stepSecs:
          metric.id === "traffic" ? bounds.trafficStepSecs : bounds.stepSecs,
      },
      series: lineIds.map((id) => ({
        ...lookOf(id),
        exportLabel: exportName(nameOf.get(id) ?? id, metric),
        id,
        label: nameOf.get(id) ?? id,
        values: lines.valuesById.get(id) ?? [],
      })),
      times: lines.times,
    };
    // `versions` stands for the content of `entries`.
  }, [
    fromRanking,
    lineIds,
    lookOf,
    metric,
    nameOf,
    overview.entry.view,
    points,
    range,
    ranking,
    showsTotal,
    state.direction,
    timeZone,
    versions,
  ]);

  const usesOverview = showsTotal || (byRange && picked.length === 0);
  const asked = usesOverview
    ? [overview.entry]
    : entries.map(({ entry }) => entry);
  const failed = asked.filter((entry) => entry.error !== null);
  const missing = failed.filter((entry) => entry.view === null).length;
  const waiting =
    asked.length === 0
      ? pending
      : asked.some((entry) => entry.stale || (!entry.view && !entry.error));
  useEffect(() => {
    if (picture && !waiting) {
      loaded(
        firstValueAt(picture.times, picture.series),
        picture.range.endUnix,
      );
    }
  }, [loaded, picture, waiting]);
  const drawn = settled ? picture : null;
  const refresh = () => {
    overview.refresh();
    histories.refresh();
    void dashboard.loadFleet(true);
  };

  const silent = rows.filter((row) => !isReporting(row)).length;
  const known = dashboard.fleetCoreEvidenceAvailable;
  if (known && agents.length === 0) {
    return (
      <NoServers>
        Charts appear here as soon as the first server reports.
      </NoServers>
    );
  }
  const step = drawn?.range.stepSecs;
  return (
    <>
      <PageSummary>
        {known &&
          `${rows.length === agents.length ? rows.length : `${rows.length} of ${agents.length}`} ${agents.length === 1 ? "server" : "servers"}${silent > 0 ? `, ${silent} not reporting` : ""}`}
      </PageSummary>
      <PageActions>
        <IconButton
          busy={overview.busy || histories.busy}
          icon={RefreshCw}
          label="Refresh"
          onClick={refresh}
        />
        <Button
          icon={Camera}
          iconOnPhone
          onClick={() => changeParams({ snapshot: snapshotGroup(state.group) })}
        >
          Snapshot
        </Button>
        <LeftOutServers
          count={rows.filter((row) => leftOut(row.id)).length}
        />
        <SavedViews
          current={{
            scope: scope.fleetQuery,
            search: viewSearch(state, range),
          }}
          link={() => {
            const base = `${window.location.origin}${window.location.pathname}`;
            const scoped = scope.fleetQuery.trim();
            const search = patchQuery(viewSearch(state, range), {
              scope: scoped || null,
            });
            return `${base}${search}${window.location.hash}`;
          }}
          onApply={(view) => {
            pin();
            scope.setFleetQuery(view.scope);
            changeParams({
              ...Object.fromEntries(
                [...params.keys()].map((key) => [key, null]),
              ),
              ...Object.fromEntries(new URLSearchParams(view.search)),
            });
          }}
        />
      </PageActions>
      {snapshot && (
        <FleetSnapshot
          groupBy={snapshot}
          scope={overScope}
          rows={rows}
          pinnedIds={state.picked}
          leftOut={leftOut}
          expression={scope.fleetQuery}
          known={known&&!restoringScope}
          metric={metric.peakMetric ?? "cpu_load"}
          range={range}
          maxPoints={points}
          onGroup={(group) =>
            changeParams({ snapshot: group }, { replace: true })
          }
          onClose={() => changeParams({ snapshot: null }, { replace: true })}
        />
      )}
      <PageFill className="mon">
        <div className="toolbar monBar">
          <MetricChoice
            metric={metric}
            onChange={(id) => change({ metric: id })}
          />
          <span className="toolbarSpacer" />
          <RangePicker
            common={shortPhone ? [] : undefined}
            maxDays={OVERVIEW_MAX_DAYS}
            onChange={chooseRange}
            value={range}
          />
        </div>
        <div className="monBody">
          <div className="monChart">
            <ChartCard
              actions={
                <span className="monOptions">
                  {metric.additive && (
                    <>
                      <Segmented
                        label="Lines"
                        onChange={(lines) =>
                          change({
                            together: lines === "total",
                            total: lines === "total",
                          })
                        }
                        options={[
                          {
                            disabled: overScope === null,
                            label: "All together",
                            value: "total",
                          },
                          { label: "By server", value: "servers" },
                        ]}
                        size="sm"
                        value={showsTotal ? "total" : "servers"}
                      />
                      <ToolbarSelect
                        label="Direction"
                        onChange={(direction) => change({ direction })}
                        options={DIRECTIONS}
                        value={state.direction}
                      />
                    </>
                  )}
                  <ToolbarSelect
                    label="Detail"
                    onChange={(detail) => change({ detail }, { replace: true })}
                    options={DETAILS}
                    value={state.detail}
                  />
                </span>
              }
              info={metric.help}
              meta={
                step
                  ? metric.id === "traffic"
                    ? `per ${spokenStep(step)}`
                    : `${spokenStep(step)} averages`
                  : null
              }
              title={metric.label}
            >
              {failed.length > 0 && (
                <Notice
                  action={
                    <Button onClick={refresh} size="sm">
                      Try again
                    </Button>
                  }
                  title={
                    missing === 0
                      ? `Could not refresh. Showing ${formatMoment(new Date(Math.min(...asked.map((entry) => entry.loadedAt ?? Infinity))).toISOString())}`
                      : missing === asked.length
                        ? "The history could not be loaded"
                        : `The history of ${missing} of ${asked.length} servers could not be loaded`
                  }
                  tone="bad"
                >
                  {failed[0].error}
                </Notice>
              )}
              <TimeSeriesChart
                busy={waiting || (picture !== null && !settled)}
                empty={
                  missing > 0
                    ? "No history to show"
                    : asked.length > 0
                      ? "Nothing was measured in this time"
                      : "No server reports a value right now"
                }
                exportName={`servers-${metric.id}-${range.window}`}
                highlightId={highlightId}
                kind={drawn?.kind}
                label={
                  showsTotal
                    ? `${metric.label} of all servers together`
                    : `${metric.label} by server`
                }
                // The list names the lines, unless its groups hide the servers.
                legend={showsTotal || state.group !== "none" ? "auto" : "none"}
                lookName="servers"
                onHighlightChange={setHighlightId}
                onRangeSelect={(startUnix, endUnix) =>
                  chooseRange({ endUnix, startUnix, window: "custom" })
                }
                range={drawn?.range}
                series={drawn?.series ?? NO_SERIES}
                size={narrow ? "md" : "fill"}
                times={drawn?.times ?? NO_TIMES}
                unit={metric.unit}
              />
            </ChartCard>
          </div>
          {known ? (
            <ServerList
              direction={state.direction}
              group={state.group}
              highlightId={highlightId}
              leftOut={leftOut}
              metric={metric}
              onGroupChange={(group) => change({ group }, { replace: true })}
              onHighlight={setHighlightId}
              onLeaveOut={leaveOut}
              onOrderChange={(next) => change({ order: next })}
              // A tick asks to see that server, whatever the chart showed.
              onPick={(id, ticked) =>
                change(
                  {
                    picked: withTick(state.picked, id, ticked, (other) =>
                      rows.some((row) => row.id === other),
                    ),
                    together: false,
                  },
                  { replace: true },
                )
              }
              onPickedChange={(ids) =>
                change({ picked: ids, together: false }, { replace: true })
              }
              onShowPicked={() => change({ together: false })}
              order={order}
              orders={orders}
              pending={pending}
              picked={picked}
              ranked={ranked}
              rankedByRange={ranking !== null}
              rollups={rollups}
              swatches={swatches}
              total={showsTotal}
            />
          ) : (
            <LoadingRows label="Loading servers" rows={10} />
          )}
        </div>
      </PageFill>
    </>
  );
}

type Picture = {
  kind: "bars" | "line";
  range: { endUnix: number; startUnix: number; stepSecs: number };
  series: ChartSeries[];
  times: number[];
};

const NOBODY: readonly string[] = [];
const NO_SERIES: ChartSeries[] = [];
const NO_TIMES: number[] = [];

const DIRECTIONS: ReadonlyArray<{ label: string; value: Direction }> = [
  { label: "Both", value: "both" },
  { label: "Received", value: "received" },
  { label: "Sent", value: "sent" },
];

/** More points show shorter peaks and load slower. */
const DETAILS: ReadonlyArray<{ label: string; value: Detail }> = [
  { label: "Low", value: "low" },
  { label: "Normal", value: "normal" },
  { label: "High", value: "high" },
];

function ordersOf(
  metric: Metric,
): ReadonlyArray<{ label: string; value: ServerOrder }> {
  const ranksRange = Boolean(metric.peakMetric) || metric.id === "traffic";
  return [
    {
      label: metric.id === "traffic" ? "Most this cycle" : "Highest now",
      value: "now",
    },
    ...(ranksRange
      ? ([
          {
            label:
              metric.id === "traffic" ? "Most in this range" : "Highest peak",
            value: "range",
          },
        ] as const)
      : []),
    ...(metric.id === "traffic"
      ? ([{ label: "Quota used", value: "quota" }] as const)
      : []),
    { label: "Name", value: "name" },
  ];
}

function bothWays(
  direction: Direction,
  received: Array<number | null>,
  sent: Array<number | null>,
): ChartSeries[] {
  const series: ChartSeries[] = [
    {
      color: CHART_COLOR.received,
      id: "received",
      label: "Received",
      values: received,
    },
    { color: CHART_COLOR.sent, id: "sent", label: "Sent", values: sent },
  ];
  return direction === "both"
    ? series
    : series.filter((entry) => entry.id === direction);
}

/** Names the stored unit where the screen shows another one. */
function exportName(name: string, metric: Metric): string {
  return metric.unit === "byte_rate" ? `${name} (bps)` : name;
}

/** The whole look as a query, whatever this browser remembers. */
function viewSearch(state: CompareState, range: ChartRange): string {
  return patchQuery("", {
    ...compareQuery(state),
    ...rangeQuery(range),
  }).replace(/^\?/, "");
}
