import { RefreshCw, Waypoints } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { apiGet } from "../../api";
import {
  ChartCard,
  RangePicker,
  seriesSwatch,
  TimeSeriesChart,
  useSeriesLooks,
  type ChartSeries,
  type SeriesLook,
} from "../../components/charts";
import { spokenStep } from "../../components/charts/timeLabels";
import { useMediaQuery } from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import { RouteButton, useServers } from "../../console/navigation";
import {
  COMPARED_POINTS,
  DETAILED_POINTS,
  historyRefreshMs,
} from "../../monitoring/historyQuery";
import type { ReadRequest } from "../../monitoring/pageReader";
import { useQueryParams } from "../../monitoring/queryState";
import { MOST_COMPARED, withTick } from "../../monitoring/ranking";
import {
  compareTunnels,
  TUNNEL_METRICS,
  tunnelMetric,
  tunnelPingLines,
  type TunnelMetric,
  type TunnelMetricId,
  type TunnelOrder,
} from "../../monitoring/tunnelCompare";
import { firstValueAt, usePageRange } from "../../monitoring/useFirstRange";
import { usePageReads } from "../../monitoring/usePageReads";
import { useSteadyTop } from "../../monitoring/useSteadyTop";
import {
  buildNetworkEvidenceSearch,
  decodeNetworkObservations,
  rangeQuery,
  type CompactNetworkObservations,
} from "../../networkEvidence";
import { tunnelEdges, tunnelStatus } from "../../tunnelStatus";
import type {
  NetworkObservationTrendRecord,
  TopologyGraph,
  TunnelPlanRecord,
} from "../../types";
import { Button, IconButton, Segmented } from "../../ui/controls";
import { Empty, LoadingRows, Notice } from "../../ui/display";
import { PageActions, PageFill, PageSummary } from "../../ui/page";
import { formatMoment } from "../../utils";
import { LoadNotice } from "../network/LoadNotice";
import { speedTests } from "../network/tunnelHistory";
import { TunnelList } from "./TunnelList";

/** The measurements arrive once a minute, so asking more often shows nothing. */
const LIVE_MS = 60_000;
/** The most samples the API returns for one request. */
const SAMPLE_LIMIT = 10_000;

/** Which tunnels are slow or lossy, and since when? */
export function TunnelsPage() {
  const { dashboard, scope } = useConsole();
  const { byId, name } = useServers();
  const [params, changeParams] = useQueryParams();
  const {
    loaded: found,
    pinRange,
    range,
    setRange,
    settled,
  } = usePageRange("tunnels");
  const narrow = useMediaQuery("(max-width: 1100px)");
  const phone = useMediaQuery("(max-width: 720px)");
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const metric =
    tunnelMetric(params.get("metric") ?? params.get("network_metric")) ??
    TUNNEL_METRICS[0];
  const order = orderOf(params.get("order"));
  // A phone begins with one chart, so that the list is not out of sight.
  const together = params.has("charts")
    ? params.get("charts") === "all"
    : !phone;
  const shown = together ? TUNNEL_METRICS : [metric];
  const refreshMs = historyRefreshMs(range, LIVE_MS);
  const search = rangeQuery(range);
  const rangeKey = JSON.stringify(search);

  // Links from before used another name for the metric.
  useEffect(() => {
    if (params.has("network_metric")) {
      changeParams(
        { metric: metric.id, network_metric: null },
        { replace: true },
      );
    }
  }, [changeParams, metric.id, params]);

  /* The tunnels and what is known about them ------------------------------------ */
  const { apiToken, topologyError, topologyLoadedAt, tunnelPlans } = dashboard;
  const loaded = Boolean(topologyLoadedAt.tunnelPlans);
  const unknown = !loaded && topologyError !== null;
  const plans = useMemo(() => {
    if (!scope.active) return tunnelPlans;
    const inScope = new Set(scope.agents.map((agent) => agent.id));
    return tunnelPlans.filter(
      (plan) =>
        inScope.has(plan.left_client_id) || inScope.has(plan.right_client_id),
    );
  }, [scope.active, scope.agents, tunnelPlans]);
  const graphs = usePageReads({
    parallel: 1,
    read: useCallback(
      (path: string) => apiGet<TopologyGraph>(path, apiToken),
      [apiToken],
    ),
    refreshMs: refreshMs ?? LIVE_MS,
    requests: useMemo(
      () =>
        new Map<string, ReadRequest>([
          [
            "graph",
            {
              path: `/api/v1/network/topology-graph?${buildNetworkEvidenceSearch({ ...(JSON.parse(rangeKey) as typeof search), limit: 240 })}`,
              subject: "graph",
            },
          ],
        ]),
      [rangeKey],
    ),
  });
  const graph = graphs.entry("graph");
  const edges = useMemo(
    () => tunnelEdges(graph.view ?? NO_GRAPH),
    [graph.view],
  );
  const compared = useMemo(
    () => compareTunnels(plans, edges, metric.id, order),
    [edges, metric.id, order, plans],
  );
  const statusOf = useMemo(() => {
    const live = graph.view ? "ready" : graph.error ? "failed" : "loading";
    return new Map(
      plans.map((plan) => [
        plan.id,
        tunnelStatus(plan, edges.get(plan.id), {
          live,
          name,
          suspended: (id) => byId.get(id)?.status === "suspended",
        }),
      ]),
    );
  }, [byId, edges, graph.error, graph.view, name, plans]);

  /* Tunnels in the charts ---------------------------------------------------------- */
  const known = useMemo(() => new Set(plans.map((plan) => plan.id)), [plans]);
  const ticked = useMemo(
    () => (params.get("tunnels") ?? "").split(",").filter(Boolean),
    [params],
  );
  const picked = useMemo(
    () => ticked.filter((id) => known.has(id)).slice(0, MOST_COMPARED),
    [known, ticked],
  );
  const worst = useSteadyTop(
    compared
      .filter(
        (entry) =>
          entry[order === "range" ? "range" : "now"][metric.id] !== null,
      )
      .map((entry) => entry.plan.id),
    MOST_COMPARED,
    `${metric.id}|${order}|${rangeKey}|${scope.fleetQuery}`,
  );
  const lineIds = picked.length > 0 ? picked : worst;
  const charted = useMemo(
    () => lineIds.flatMap((id) => plans.filter((plan) => plan.id === id)),
    [lineIds, plans],
  );
  const withPings = together || metric.id !== "speed";
  const withSpeed = together || metric.id === "speed";
  const history = usePageReads<TunnelMeasurements>({
    parallel: 2,
    read: useCallback(
      (path: string) => readMeasurements(path, apiToken),
      [apiToken],
    ),
    refreshMs,
    requests: useMemo(() => {
      const requests = new Map<string, ReadRequest>();
      if (lineIds.length === 0) return requests;
      if (withPings) {
        requests.set("pings", {
          path: pingsPath(lineIds, rangeKey),
          subject: "pings",
        });
      }
      if (withSpeed) {
        requests.set("speed", {
          path: speedTestsPath(lineIds, rangeKey),
          subject: "speed",
        });
      }
      return requests;
    }, [lineIds, rangeKey, withPings, withSpeed]),
  });
  const asked = [
    ...(withPings ? [history.entry("pings")] : []),
    ...(withSpeed ? [history.entry("speed")] : []),
  ];
  const pings = history.entry("pings").view;
  const speeds = history.entry("speed").view;
  const lookOf = useSeriesLooks(lineIds);
  const swatches = useMemo(
    () => new Map(lineIds.map((id) => [id, seriesSwatch(lookOf(id))])),
    [lineIds, lookOf],
  );

  /* The pictures --------------------------------------------------------------------- */
  const bounds = useMemo(() => {
    if (range.window === "custom") return range;
    return graph.view
      ? { endUnix: graph.view.end_unix, startUnix: graph.view.start_unix }
      : null;
  }, [graph.view, range]);
  const pictures = useMemo((): Partial<Record<TunnelMetricId, Picture>> => {
    if (!bounds) return {};
    const pingPicture = (id: "latency" | "loss"): Picture | undefined =>
      pings
        ? pictureOfPings(pings.trends, charted, id, bounds, lookOf, name)
        : undefined;
    return {
      latency: pingPicture("latency"),
      loss: pingPicture("loss"),
      speed: speeds
        ? speedPicture(speeds.observations, charted, lookOf, name)
        : undefined,
    };
  }, [bounds, charted, lookOf, name, pings, speeds]);
  const single = charted.length === 1 ? charted[0] : null;

  const waiting =
    (!loaded && !unknown) ||
    graph.stale ||
    (!graph.view && !graph.error) ||
    (lineIds.length > 0 &&
      asked.some((entry) => entry.stale || (!entry.view && !entry.error)));
  const firstAt = shown.reduce<number | null>((earliest, { id }) => {
    const picture = pictures[id];
    const at = picture ? firstValueAt(picture.times, picture.series) : null;
    return earliest === null || (at !== null && at < earliest) ? at : earliest;
  }, null);
  const complete = !waiting && shown.every(({ id }) => pictures[id]);
  useEffect(() => {
    if (complete && bounds) found(firstAt, bounds.endUnix);
  }, [bounds, complete, firstAt, found]);
  const failed = [graph, ...asked].filter((entry) => entry.error !== null);
  const loadedAt = failed.reduce<number | null>(
    (oldest, entry) =>
      entry.loadedAt === null || oldest === null
        ? null
        : Math.min(oldest, entry.loadedAt),
    Number.POSITIVE_INFINITY,
  );
  const refresh = () => {
    graphs.refresh();
    history.refresh();
    void dashboard.loadTunnelPlans();
  };
  const problems = [...statusOf.values()].filter(
    (status) => status.group === "problem",
  ).length;
  const setPicked = (ids: string[]) =>
    changeParams({ tunnels: ids.join(",") || null }, { replace: true });

  if (loaded && tunnelPlans.length === 0) {
    return (
      <Empty
        actions={
          <RouteButton subpage="tunnel_plans" view="Network">
            Manage tunnels
          </RouteButton>
        }
        icon={Waypoints}
        title="No tunnels yet"
      >
        Latency, loss and speed appear here as soon as two servers are
        connected.
      </Empty>
    );
  }
  return (
    <>
      <PageSummary>
        {loaded &&
          `${plans.length} ${plans.length === 1 ? "tunnel" : "tunnels"}${problems > 0 ? `, ${problems} with a problem` : ""}`}
      </PageSummary>
      <PageActions>
        <IconButton
          busy={graphs.busy || history.busy}
          icon={RefreshCw}
          label="Refresh"
          onClick={refresh}
        />
        <RouteButton
          icon={Waypoints}
          iconOnPhone
          subpage="tunnel_plans"
          view="Network"
        >
          Manage tunnels
        </RouteButton>
      </PageActions>
      <PageFill className="mon">
        <div className="toolbar monBar">
          <Segmented
            label="Charts"
            onChange={(chosen) => {
              pinRange();
              changeParams(
                chosen === "all"
                  ? { charts: "all" }
                  : { charts: "one", metric: chosen },
              );
            }}
            options={[
              { label: "All", value: "all" },
              ...TUNNEL_METRICS.map((entry) => ({
                label: entry.label,
                value: entry.id,
              })),
            ]}
            value={together ? "all" : metric.id}
          />
          <span className="toolbarSpacer" />
          <RangePicker onChange={setRange} value={range} />
        </div>
        <div className="monBody monTunnels">
          <div className="monChart">
            <LoadNotice
              error={topologyError}
              loadedAt={topologyLoadedAt.tunnelPlans}
              onRetry={() => void dashboard.loadTunnelPlans()}
              what="The tunnels"
            />
            {failed.length > 0 && (
              <Notice
                action={
                  <Button onClick={refresh} size="sm">
                    Try again
                  </Button>
                }
                title={
                  loadedAt === null
                    ? "The measurements could not be loaded"
                    : `Could not refresh. Showing ${formatMoment(new Date(loadedAt).toISOString())}`
                }
                tone="bad"
              >
                {failed[0].error}
              </Notice>
            )}
            {shown.map((entry) => {
              const picture = pictures[entry.id];
              const drawn = settled ? picture : undefined;
              return (
                <ChartCard
                  info={entry.help}
                  key={entry.id}
                  meta={
                    drawn?.stepSecs
                      ? `${spokenStep(drawn.stepSecs)} averages`
                      : null
                  }
                  title={
                    single ? `${entry.label}, ${single.name}` : entry.label
                  }
                >
                  <TimeSeriesChart
                    busy={waiting || (picture !== undefined && !settled)}
                    empty={
                      unknown || failed.length > 0
                        ? "No measurements to show"
                        : emptyText(entry)
                    }
                    exportName={`tunnels-${entry.id}-${range.window}`}
                    highlightId={single ? undefined : highlightId}
                    kind={entry.id === "speed" ? "points" : "line"}
                    label={`${entry.label} by tunnel`}
                    legend={single ? "auto" : "none"}
                    onHighlightChange={setHighlightId}
                    onRangeSelect={(startUnix, endUnix) =>
                      setRange({ endUnix, startUnix, window: "custom" })
                    }
                    range={
                      bounds
                        ? {
                            endUnix: bounds.endUnix,
                            startUnix: bounds.startUnix,
                            stepSecs: drawn?.stepSecs || undefined,
                          }
                        : undefined
                    }
                    series={drawn?.series ?? NO_SERIES}
                    size={narrow ? "md" : "fill"}
                    syncGroup="tunnels"
                    thresholds={
                      single && entry.id === "speed"
                        ? [
                            {
                              label: "Set bandwidth",
                              value: single.plan.bandwidth_mbps,
                            },
                          ]
                        : undefined
                    }
                    times={drawn?.times ?? NO_TIMES}
                    unit={entry.unit}
                    yScale="zero"
                  />
                </ChartCard>
              );
            })}
          </div>
          {loaded ? (
            <TunnelList
              compared={compared}
              highlightId={highlightId}
              metric={metric}
              onHighlight={setHighlightId}
              onMetricChange={(id) =>
                changeParams(
                  {
                    metric: id,
                    // By name nothing is the worst, so this asks for an order.
                    ...(order === "name" ? { order: null } : {}),
                  },
                  { replace: true },
                )
              }
              onOrderChange={(next) =>
                changeParams({ order: next }, { replace: true })
              }
              onPick={(id, on) =>
                setPicked(withTick(ticked, id, on, (other) => known.has(other)))
              }
              onPickedChange={setPicked}
              order={order}
              pending={!graph.view && !graph.error}
              picked={picked}
              statusOf={statusOf}
              swatches={swatches}
            />
          ) : (
            !unknown && <LoadingRows label="Loading tunnels" rows={10} />
          )}
        </div>
      </PageFill>
    </>
  );
}

const NO_GRAPH: TopologyGraph = {
  edges: [],
  end_unix: 0,
  generated_at: "",
  nodes: [],
  start_unix: 0,
};
const NO_SERIES: ChartSeries[] = [];
const NO_TIMES: number[] = [];

function orderOf(value: string | null): TunnelOrder {
  return value === "range" || value === "name" ? value : "now";
}

function emptyText(metric: TunnelMetric): string {
  return metric.id === "speed"
    ? "No speed test in this time. Start one on the page of a tunnel."
    : "No tunnel was measured in this time";
}

/* Reading -------------------------------------------------------------------------- */

type TunnelMeasurements = {
  observations: ReturnType<typeof decodeNetworkObservations>;
  trends: NetworkObservationTrendRecord[];
};

/** Pings are kept as averages. Latency and loss come together. */
function pingsPath(planIds: readonly string[], rangeKey: string): string {
  return `/api/v1/network/observation-trends?${buildNetworkEvidenceSearch({ ...measuredBy(planIds, rangeKey), kind: "tunnel_reachability" })}`;
}

/** Speed tests are rare and kept one by one. */
function speedTestsPath(planIds: readonly string[], rangeKey: string): string {
  return `/api/v1/network/observations?${buildNetworkEvidenceSearch({ ...measuredBy(planIds, rangeKey), kind: "network_speed_test" })}&format=compact`;
}

function measuredBy(planIds: readonly string[], rangeKey: string) {
  return {
    ...(JSON.parse(rangeKey) as ReturnType<typeof rangeQuery>),
    limit: SAMPLE_LIMIT,
    planIds: [...planIds].sort(),
  };
}

async function readMeasurements(
  path: string,
  apiToken: Parameters<typeof apiGet>[1],
): Promise<TunnelMeasurements> {
  if (path.startsWith("/api/v1/network/observations?")) {
    return {
      observations: decodeNetworkObservations(
        await apiGet<CompactNetworkObservations>(path, apiToken),
      ),
      trends: [],
    };
  }
  return {
    observations: [],
    trends: await apiGet<NetworkObservationTrendRecord[]>(path, apiToken),
  };
}

type Picture = { series: ChartSeries[]; stepSecs: number; times: number[] };

function pictureOfPings(
  trends: readonly NetworkObservationTrendRecord[],
  plans: readonly TunnelPlanRecord[],
  metric: "latency" | "loss",
  bounds: { endUnix: number; startUnix: number },
  lookOf: (id: string) => SeriesLook,
  name: (clientId: string) => string,
): Picture {
  const { lines, stepSecs, times } = tunnelPingLines(
    trends,
    plans,
    metric,
    bounds,
    plans.length === 1 ? DETAILED_POINTS : COMPARED_POINTS,
  );
  return {
    series: lines.map((line): ChartSeries => {
      const plan = plans.find((entry) => entry.id === line.planId);
      return {
        ...(line.side === null
          ? lookOf(line.planId)
          : { color: line.side === "left" ? "--c1" : "--c2" }),
        id: line.id,
        label:
          line.side === null
            ? (plan?.name ?? line.planId)
            : `From ${name(plan?.[`${line.side}_client_id`] ?? "")}`,
        values: line.values,
      };
    }),
    stepSecs,
    times,
  };
}

function speedPicture(
  observations: TunnelMeasurements["observations"],
  plans: readonly TunnelPlanRecord[],
  lookOf: (id: string) => SeriesLook,
  name: (clientId: string) => string,
): Picture {
  const tests = plans.flatMap((plan) =>
    speedTests(
      observations.filter((result) => result.plan_id === plan.id),
      plan,
    ).map((test) => ({ ...test, plan })),
  );
  const times = [...new Set(tests.map((test) => test.at))].sort(
    (left, right) => left - right,
  );
  const [only] = plans;
  const lines =
    plans.length === 1
      ? (["left", "right"] as const).map((from) => ({
          color: from === "left" ? "--c1" : "--c2",
          id: `${only.id}|${from}`,
          label: `${name(only[`${from}_client_id`])} to ${name(only[from === "left" ? "right_client_id" : "left_client_id"])}`,
          tests: tests.filter((test) => test.from === from),
        }))
      : plans.map((plan) => ({
          ...lookOf(plan.id),
          id: plan.id,
          label: plan.name,
          tests: tests.filter((test) => test.plan === plan),
        }));
  return {
    series: lines.map(({ tests: own, ...line }) => {
      const byTime = new Map(own.map((test) => [test.at, test.mbps]));
      return { ...line, values: times.map((time) => byTime.get(time) ?? null) };
    }),
    stepSecs: 0,
    times,
  };
}
