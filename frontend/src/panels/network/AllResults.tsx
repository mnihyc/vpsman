import { ChartLine, RefreshCw } from "lucide-react";
import { useCallback, useMemo } from "react";
import { apiGet } from "../../api";
import { ConsoleDataGrid } from "../../components/ConsoleDataGrid";
import { RangePicker } from "../../components/charts";
import { useConsole } from "../../console/ConsoleContext";
import { RouteButton } from "../../console/navigation";
import { useListMemory } from "../../listMemory";
import { historyRefreshMs } from "../../monitoring/historyQuery";
import { useChartRange, useQueryParams } from "../../monitoring/queryState";
import { usePageReads } from "../../monitoring/usePageReads";
import {
  buildNetworkEvidenceSearch,
  decodeNetworkObservations,
  rangeQuery,
  type CompactNetworkObservations,
  type NetworkEvidenceQuery,
} from "../../networkEvidence";
import { IconButton, Segmented } from "../../ui/controls";
import { Notice } from "../../ui/display";
import { PageActions, PageSummary } from "../../ui/page";
import { LoadNotice, NOT_LOADED } from "./LoadNotice";
import { plural } from "./networkText";
import {
  ResultDetails,
  resultKind,
  useResultColumns,
  type StoredResult,
} from "./resultColumns";
import { newestFirst } from "./tunnelHistory";
import { useScopedServers } from "../../console/useScopedServers";

/** New pings arrive about once a minute. */
const LIVE_MS = 60_000;

type View = {
  empty: string;
  id: "all" | "failed" | "manual";
  label: string;
  /** The control plane returns this many of each test at each server. */
  limit: number;
  query: Pick<NetworkEvidenceQuery, "health" | "source">;
};

/**
 * What somebody started or what went wrong is worth reading. Every ping that
 * got through is not, so of those only the newest are fetched.
 */
const VIEWS: readonly View[] = [
  {
    empty: "No tests by hand in this period",
    id: "manual",
    label: "By hand",
    limit: 1_000,
    query: { source: "manual" },
  },
  {
    empty: "Nothing failed in this period",
    id: "failed",
    label: "Failed",
    limit: 500,
    query: { health: "unhealthy" },
  },
  {
    empty: "No results in this period",
    id: "all",
    label: "All",
    limit: 50,
    query: {},
  },
];

/** The stored results of every tunnel in one list. */
export function AllResults() {
  const { dashboard } = useConsole();
  const { apiToken, topologyLoadedAt, tunnelPlans } = dashboard;
  const [params, changeParams] = useQueryParams();
  const [range, setRange] = useChartRange();
  const [words, setWords] = useListMemory("all-results:search", "");
  const servers = useScopedServers();
  const view =
    VIEWS.find((candidate) => candidate.id === params.get("show")) ?? VIEWS[0];

  const search = `${buildNetworkEvidenceSearch({ ...rangeQuery(range), ...view.query, limit: view.limit })}&format=compact`;
  const reads = usePageReads<StoredResult[]>({
    parallel: 1,
    read: useCallback(
      (path: string) =>
        apiGet<CompactNetworkObservations>(path, apiToken).then(
          decodeNetworkObservations,
        ),
      [apiToken],
    ),
    refreshMs: historyRefreshMs(range, LIVE_MS),
    requests: useMemo(
      () =>
        new Map([
          [
            "results",
            {
              path: `/api/v1/network/observations?${search}`,
              // Results from another period cannot be shown under this range.
              subject: search,
            },
          ],
        ]),
      [search],
    ),
  });
  const { error, loadedAt, view: loaded } = reads.entry("results");
  const results = useMemo(
    () =>
      (loaded ?? [])
        .filter(
          (result) =>
            !servers ||
            servers.has(result.client_id) ||
            (result.peer_client_id !== null &&
              servers.has(result.peer_client_id)),
        )
        // The newest one of every test comes first, then the second ones.
        .sort(newestFirst),
    [loaded, servers],
  );
  const names = useMemo(
    () => new Map(tunnelPlans.map((plan) => [plan.id, plan.name])),
    [tunnelPlans],
  );
  const tunnelsKnown = Boolean(topologyLoadedAt.tunnelPlans);
  const columns = useResultColumns({
    tunnelOf: useCallback(
      (result: StoredResult) => {
        const name = names.get(result.plan_id ?? "");
        return {
          deleted: tunnelsKnown && name === undefined,
          name: name ?? result.plan_name ?? "Unnamed tunnel",
        };
      },
      [names, tunnelsKnown],
    ),
  });
  const cut = useMemo(
    () => reachesLimit(loaded ?? [], view.limit),
    [loaded, view.limit],
  );

  return (
    <>
      <PageSummary>
        {loaded && plural(results.length, "result")}
      </PageSummary>
      <PageActions>
        <IconButton
          busy={reads.busy}
          icon={RefreshCw}
          label="Refresh"
          onClick={reads.refresh}
        />
        <RouteButton
          icon={ChartLine}
          iconOnPhone
          subpage="network_metrics"
          view="Observability"
        >
          Compare tunnels
        </RouteButton>
      </PageActions>
      {(error || cut) && (
        <div className="netNotices">
          <LoadNotice
            error={error}
            loadedAt={loadedAt}
            onRetry={reads.refresh}
            what="The results"
          />
          {cut && (
            <Notice>
              Only the newest {view.limit.toLocaleString()} results of each
              test and server are listed. Choose a shorter period, or open one
              tunnel to see all of its results.
            </Notice>
          )}
        </div>
      )}
      <ConsoleDataGrid
        columns={columns}
        defaultPageSize={100}
        detailSize="md"
        detailTitle={(result) => resultKind(result)}
        empty={loaded ? view.empty : NOT_LOADED}
        fill
        getRowId={(result) => result.id}
        itemLabel="results"
        loading={!loaded && !error}
        onSearchChange={setWords}
        pageResetKey={search}
        renderExpandedRow={(result) => <ResultDetails result={result} />}
        rows={results}
        search={words}
        searchPlaceholder="Filter by tunnel, server, result, test or job"
        storageKey="vpsman.network.results"
        title="Test results"
        toolbarActions={
          <>
            <Segmented
              label="Show"
              onChange={(show) =>
                changeParams({ show: show === VIEWS[0].id ? null : show })
              }
              options={VIEWS.map(({ id, label }) => ({ label, value: id }))}
              value={view.id}
            />
            <RangePicker onChange={setRange} value={range} />
          </>
        }
      />
    </>
  );
}

/** True when one test at one server fills its share, so older ones are cut. */
function reachesLimit(
  results: readonly StoredResult[],
  limit: number,
): boolean {
  const counts = new Map<string, number>();
  return results.some((result) => {
    const key = [
      result.plan_id,
      result.topology_identity_hash,
      result.kind,
      result.endpoint_side ?? result.client_id,
    ].join("|");
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    return count >= limit;
  });
}
