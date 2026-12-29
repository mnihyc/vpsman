import { RefreshCw, Waypoints } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { apiGet } from "../../api";
import {
  ChartCard,
  RangePicker,
  TimeSeriesChart,
  useSeriesColors,
  type ChartSeries,
  type ChartThreshold,
} from "../../components/charts";
import { resolveSeriesColor } from "../../components/charts/colors";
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
import { MOST_COMPARED } from "../../monitoring/ranking";
import {
  compareTunnels,
  TUNNEL_METRICS,
  tunnelMetric,
  tunnelPingLines,
  type TunnelMetric,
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
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const metric =
    tunnelMetric(params.get("metric") ?? params.get("network_metric")) ??
    TUNNEL_METRICS[0];
  const order = orderOf(params.get("order"));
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
  const { apiToken, topologyLoadedAt, tunnelPlans } = dashboard;
  const loaded = Boolean(topologyLoadedAt.tunnelPlans);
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

  /* Tunnels in the chart ----------------------------------------------------------- */
  const picked = useMemo(() => {
    const known = new Set(plans.map((plan) => plan.id));
    return (params.get("tunnels") ?? "")
      .split(",")
      .filter((id) => known.has(id))
      .slice(0, MOST_COMPARED);
  }, [params, plans]);
  const worst = useSteadyTop(
    compared
      .filter((entry) => (order === "range" ? entry.range : entry.now) !== null)
      .map((entry) => entry.plan.id),
    MOST_COMPARED,
    `${metric.id}|${order}|${rangeKey}|${scope.fleetQuery}`,
  );
  const lineIds = picked.length > 0 ? picked : worst;
  const charted = useMemo(
    () => lineIds.flatMap((id) => plans.filter((plan) => plan.id === id)),
    [lineIds, plans],
  );
  const history = usePageReads<TunnelMeasurements>({
    parallel: 1,
    read: useCallback(
      (path: string) => readMeasurements(path, apiToken),
      [apiToken],
    ),
    refreshMs,
    requests: useMemo(
      () =>
        lineIds.length === 0
          ? new Map()
          : new Map<string, ReadRequest>([
              [
                "lines",
                {
                  path: measurementsPath(metric, lineIds, rangeKey),
                  subject: metric.id === "speed" ? "speed" : "pings",
                },
              ],
            ]),
      [lineIds, metric, rangeKey],
    ),
  });
  const lines = history.entry("lines");
  const colorOf = useSeriesColors(lineIds);
  const colors = useMemo(
    () => new Map(lineIds.map((id) => [id, resolveSeriesColor(colorOf(id))])),
    [colorOf, lineIds],
  );

  /* The picture ---------------------------------------------------------------------- */
  const bounds = useMemo(() => {
    if (range.window === "custom") return range;
    return graph.view
      ? { endUnix: graph.view.end_unix, startUnix: graph.view.start_unix }
      : null;
  }, [graph.view, range]);
  const picture = useMemo(() => {
    if (!lines.view || !bounds) return null;
    const single = charted.length === 1 ? charted[0] : null;
    if (metric.id === "speed") {
      return speedPicture(lines.view.observations, charted, colorOf, name);
    }
    const {
      lines: drawn,
      stepSecs,
      times,
    } = tunnelPingLines(
      lines.view.trends,
      charted,
      metric.id,
      bounds,
      single ? DETAILED_POINTS : COMPARED_POINTS,
    );
    return {
      series: drawn.map((line): ChartSeries => {
        const plan = charted.find((entry) => entry.id === line.planId);
        return {
          color:
            line.side === null
              ? colorOf(line.planId)
              : line.side === "left"
                ? "--c1"
                : "--c2",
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
  }, [bounds, charted, colorOf, lines.view, metric.id, name]);
  const threshold =
    metric.id === "speed" && charted.length === 1
      ? [{ label: "Set bandwidth", value: charted[0].plan.bandwidth_mbps }]
      : undefined;

  const waiting =
    !loaded ||
    graph.stale ||
    (!graph.view && !graph.error) ||
    (lineIds.length > 0 && (lines.stale || (!lines.view && !lines.error)));
  useEffect(() => {
    if (picture && bounds && !waiting) {
      found(firstValueAt(picture.times, picture.series), bounds.endUnix);
    }
  }, [bounds, found, picture, waiting]);
  const drawn = settled ? picture : null;
  const error = graph.error ?? lines.error;
  const loadedAt = lines.error ? lines.loadedAt : graph.loadedAt;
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
        <RouteButton subpage="tunnel_plans" view="Network">
          Manage tunnels
        </RouteButton>
      </PageActions>
      <PageFill className="mon">
        <div className="toolbar monBar">
          <Segmented
            label="Metric"
            onChange={(id) => {
              pinRange();
              changeParams({ metric: id });
            }}
            options={TUNNEL_METRICS.map((entry) => ({
              label: entry.label,
              value: entry.id,
            }))}
            value={metric.id}
          />
          <span className="toolbarSpacer" />
          <RangePicker onChange={setRange} value={range} />
        </div>
        <div className="monBody">
          <div className="monChart">
            <ChartCard
              info={metric.help}
              meta={
                drawn?.stepSecs
                  ? `${spokenStep(drawn.stepSecs)} averages`
                  : null
              }
              title={
                charted.length === 1
                  ? `${metric.label}, ${charted[0].name}`
                  : metric.label
              }
            >
              {error && (
                <Notice
                  action={
                    <Button onClick={refresh} size="sm">
                      Retry
                    </Button>
                  }
                  title={
                    loadedAt === null
                      ? "The measurements could not be loaded"
                      : `Could not refresh. Showing ${formatMoment(new Date(loadedAt).toISOString())}`
                  }
                  tone="bad"
                >
                  {error}
                </Notice>
              )}
              <TimeSeriesChart
                busy={waiting || (picture !== null && !settled)}
                empty={error ? "No measurements to show" : emptyText(metric)}
                exportName={`tunnels-${metric.id}-${range.window}`}
                highlightId={charted.length === 1 ? undefined : highlightId}
                kind={metric.id === "speed" ? "points" : "line"}
                label={`${metric.label} by tunnel`}
                legend={charted.length === 1 ? "auto" : "none"}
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
                thresholds={threshold}
                times={drawn?.times ?? NO_TIMES}
                unit={metric.unit}
                yScale="zero"
              />
            </ChartCard>
          </div>
          {loaded ? (
            <TunnelList
              colors={colors}
              compared={compared}
              highlightId={highlightId}
              metric={metric}
              onHighlight={setHighlightId}
              onOrderChange={(next) =>
                changeParams({ order: next }, { replace: true })
              }
              onPickedChange={setPicked}
              order={order}
              pending={!graph.view && !graph.error}
              picked={picked}
              statusOf={statusOf}
            />
          ) : (
            <LoadingRows label="Loading tunnels" rows={10} />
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

function measurementsPath(
  metric: TunnelMetric,
  planIds: readonly string[],
  rangeKey: string,
): string {
  const query = {
    ...(JSON.parse(rangeKey) as ReturnType<typeof rangeQuery>),
    limit: SAMPLE_LIMIT,
    planIds: [...planIds].sort(),
  };
  // Speed tests are rare and kept one by one; pings are kept as averages.
  return metric.id === "speed"
    ? `/api/v1/network/observations?${buildNetworkEvidenceSearch({ ...query, kind: "network_speed_test" })}&format=compact`
    : `/api/v1/network/observation-trends?${buildNetworkEvidenceSearch({ ...query, kind: "tunnel_reachability" })}`;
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

function speedPicture(
  observations: TunnelMeasurements["observations"],
  plans: readonly TunnelPlanRecord[],
  colorOf: (id: string) => string,
  name: (clientId: string) => string,
): { series: ChartSeries[]; stepSecs: number; times: number[] } {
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
          color: colorOf(plan.id),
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
