import { PanelRight, RefreshCw, Waypoints, X } from "lucide-react";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { agentDisplayState } from "../../../agentDisplayState";
import { RangePicker } from "../../../components/charts";
import { useMediaQuery } from "../../../components/dataGrid/gridState";
import { SearchExpressionInput } from "../../../components/SearchExpressionInput";
import { useConsole } from "../../../console/ConsoleContext";
import {
  RouteButton,
  ServerLink,
  useServers,
} from "../../../console/navigation";
import { useListMemory } from "../../../listMemory";
import { useQueryParams } from "../../../monitoring/queryState";
import { searchProblem } from "../../../searchProblem";
import {
  Button,
  IconButton,
  Segmented,
  ToolbarSelect,
} from "../../../ui/controls";
import { Empty, LoadingRows, toast } from "../../../ui/display";
import { Sheet } from "../../../ui/overlays";
import { PageActions, PageFill, PageSummary } from "../../../ui/page";
import { LoadNotice, NOT_LOADED } from "../LoadNotice";
import { NewTunnelButton } from "../NewTunnelButton";
import { plural } from "../networkText";
import { ScopeEmpty } from "../../../console/ScopeEmpty";
import { MAP_FILTERS, useTunnelQuestion } from "../tunnelQuestion";
import { useNetworkRange } from "../useNetworkRange";
import {
  matchesTunnelFilter,
  useTunnelRows,
  type TunnelFilter,
  type TunnelRow,
} from "../useTunnelRows";
import { useTunnelSearch } from "../useTunnelSearch";
import { MapCanvas, type MapSelection } from "./MapCanvas";
import {
  MapServerPanel,
  MapTunnelPanel,
  SideHead,
  TunnelRows,
} from "./MapSide";
import { longestName, mapServer, mapTunnel } from "./mapWords";
import { useMapPlaces } from "./useMapPlaces";

const LIST_KEY = "vpsman.network.mapList";

/** Every tunnel that is on, drawn between its servers, and as a list. */
export function NetworkMap() {
  const { dashboard } = useConsole();
  const { byId, name } = useServers();
  const {
    error,
    inScope,
    knows,
    loaded,
    loadedAt,
    loading,
    rows: everywhere,
  } = useTunnelRows();
  const [params, changeParams] = useQueryParams();
  const [range, setRange] = useNetworkRange();
  const { choose, filter, search, setSearch, showAll } =
    useTunnelQuestion(MAP_FILTERS);
  const [only, setOnly] = useListMemory<string | null>("tunnels:only", null);
  const { arranged, move, places, reset } = useMapPlaces();
  const [listShown, setListShown] = useState(
    () => window.localStorage.getItem(LIST_KEY) !== "hidden",
  );
  const [mapFirst, setMapFirst] = useListMemory("stays:map-first", false);
  const roomy = useMediaQuery("(min-width: 1540px)");
  const tight = useMediaQuery("(min-width: 1420px)");
  const narrow = useMediaQuery("(max-width: 900px)");
  // Keep the five counts in one picker when they would wrap across the
  // drawing or push it below a short phone's navigation bar.
  const compact = useMediaQuery(
    "(max-width: 540px), (max-width: 900px) and (max-height: 540px)",
  );

  /* What is shown --------------------------------------------------------------- */

  const on = useMemo(
    () => inScope.filter((row) => row.plan.enabled),
    [inScope],
  );
  const query = search.trim();
  const found = useTunnelSearch(on, search);
  const problem = searchProblem(found.error);
  const onlyRow = only ? on.find((row) => row.id === only) : undefined;
  const rows = useMemo(
    () =>
      onlyRow
        ? [onlyRow]
        : found.items.filter((row) => matchesTunnelFilter(row, filter.id)),
    [filter.id, found.items, onlyRow],
  );
  // The control plane leaves out tunnels of suspended servers.
  const drawn = useMemo(() => rows.filter((row) => row.edge), [rows]);
  const tunnels = useMemo(
    () =>
      drawn.map((row) =>
        mapTunnel(row, name, longestName(drawn.length, narrow)),
      ),
    [drawn, name, narrow],
  );
  const servers = useMemo(() => {
    const byServer = new Map<string, TunnelRow[]>();
    for (const row of drawn) {
      for (const id of [row.plan.left_client_id, row.plan.right_client_id]) {
        byServer.set(id, [...(byServer.get(id) ?? []), row]);
      }
    }
    return [...byServer].map(([id, own]) => {
      const server = byId.get(id);
      return mapServer(id, {
        name: name(id),
        rows: own,
        state: server && agentDisplayState(server),
        tags: server?.tags ?? [],
      });
    });
  }, [byId, drawn, name]);

  /* Selection --------------------------------------------------------------------- */

  const tunnelId = params.get("tunnel");
  const serverId = params.get("server");
  const selection = useMemo(
    (): MapSelection =>
      tunnelId
        ? { id: tunnelId, kind: "tunnel" }
        : serverId
          ? { id: serverId, kind: "server" }
          : null,
    [serverId, tunnelId],
  );
  const select = useCallback(
    (next: MapSelection) =>
      changeParams(
        {
          server: next?.kind === "server" ? next.id : null,
          tunnel: next?.kind === "tunnel" ? next.id : null,
        },
        { replace: true },
      ),
    [changeParams],
  );
  const selectedRow =
    selection?.kind === "tunnel"
      ? everywhere.find((row) => row.id === selection.id)
      : undefined;

  function showList(shown: boolean) {
    setListShown(shown);
    window.localStorage.setItem(LIST_KEY, shown ? "shown" : "hidden");
  }

  /* Parts ------------------------------------------------------------------------- */

  const healthy = on.filter((row) => row.status.group === "healthy").length;
  const notYet = error ? (
    <Empty compact title={NOT_LOADED} />
  ) : (
    <LoadingRows label="Loading the map" rows={3} />
  );
  const nothingMatches = !knows(filter.id) ? (
    notYet
  ) : (
    <Empty
      actions={<Button onClick={showAll}>Show all tunnels</Button>}
      compact
      title={
        problem ?? (query ? "No tunnel matches" : "No tunnel is in this state")
      }
    />
  );
  const header = (
    <>
      <PageSummary>
        {on.length > 0 &&
          (knows("healthy")
            ? `${healthy} of ${plural(on.length, "tunnel")} healthy`
            : plural(on.length, "tunnel"))}
      </PageSummary>
      <PageActions>
        <IconButton
          busy={loading && loaded}
          icon={RefreshCw}
          label="Refresh"
          onClick={() => void dashboard.loadTunnelNetwork()}
        />
        <NewTunnelButton inHeader />
      </PageActions>
    </>
  );

  let detail: { body: ReactNode; title: ReactNode } | null = null;
  if (selection?.kind === "server") {
    detail = {
      body: (
        <MapServerPanel
          clientId={selection.id}
          onChoose={select}
          rows={everywhere.filter(
            ({ plan }) =>
              plan.enabled &&
              (plan.left_client_id === selection.id ||
                plan.right_client_id === selection.id),
          )}
        />
      ),
      title: <ServerLink id={selection.id} />,
    };
  } else if (selection) {
    detail = {
      body: selectedRow ? (
        <MapTunnelPanel
          key={selectedRow.id}
          onOnly={() =>
            setOnly(only === selectedRow.id ? null : selectedRow.id)
          }
          only={only === selectedRow.id}
          row={selectedRow}
        />
      ) : (
        <Empty compact title="This tunnel no longer exists" />
      ),
      title: selectedRow?.plan.name ?? "Tunnel",
    };
  }

  if (!loaded) {
    return (
      <>
        {header}
        {error ? (
          <div className="netNotices">
            <LoadNotice
              error={error}
              loadedAt={loadedAt}
              onRetry={() => void dashboard.loadTunnelNetwork()}
              what="The tunnels"
            />
          </div>
        ) : (
          <LoadingRows label="Loading the map" />
        )}
      </>
    );
  }
  if (on.length === 0 && !selection) {
    return (
      <>
        {header}
        {everywhere.some((row) => row.plan.enabled) ? (
          <ScopeEmpty title="No tunnel on these servers" />
        ) : everywhere.length > 0 ? (
          <Empty
            actions={
              <RouteButton subpage="tunnel_plans" view="Network">
                All tunnels
              </RouteButton>
            }
            icon={Waypoints}
            title="Every tunnel is off"
          >
            The map shows tunnels as soon as they are on.
          </Empty>
        ) : (
          <Empty
            actions={<NewTunnelButton />}
            icon={Waypoints}
            title="No tunnels yet"
          >
            A tunnel connects two of your servers over a private link. All of
            them appear here on a map.
          </Empty>
        )}
      </>
    );
  }

  const list = (
    <TunnelRows
      // Beside the map, the map already says that there is nothing.
      empty={narrow ? nothingMatches : null}
      onChoose={select}
      rows={rows}
    />
  );
  const showsMap = !narrow || mapFirst;
  const filters = MAP_FILTERS.map(({ id, label }) => ({
    count: knows(id)
      ? on.filter((row) => matchesTunnelFilter(row, id)).length
      : undefined,
    label,
    value: id,
  }));
  const filterBy = (next: TunnelFilter) => {
    setOnly(null);
    choose(next);
  };
  return (
    <>
      {header}
      <PageFill className="netMapWorkspace" scrollPage>
        <div className="toolbar netMapBar" data-compact={compact || undefined}>
          <span data-grow="">
            <SearchExpressionInput
              ariaLabel="Filter the map"
              className="gridSearch"
              finds={rows.length > 0}
              onChange={(value) => {
                setOnly(null);
                setSearch(value);
              }}
              placeholder={
                compact
                  ? "Filter the map"
                  : "Filter by tunnel, server, tag, address or status"
              }
              showVerificationMessage
              suggestions={found.suggestions}
              suggestValuesOnly
              value={search}
              verification={problem ? "invalid" : "neutral"}
              verificationMessage={problem}
            />
          </span>
          {compact ? (
            <ToolbarSelect
              idle="all"
              label="Show"
              onChange={filterBy}
              options={filters}
              value={filter.id}
            />
          ) : (
            <Segmented
              label="Show"
              value={filter.id}
              options={filters}
              onChange={filterBy}
            />
          )}
          {onlyRow && (
            <Button
              iconRight={X}
              onClick={() => setOnly(null)}
              size="sm"
              variant="quiet"
            >
              Only {onlyRow.plan.name}
            </Button>
          )}
          {!compact && <span className="toolbarSpacer" />}
          <RangePicker
            common={
              compact ? [] : roomy || tight ? undefined : ["1h", "1d", "7d"]
            }
            onChange={setRange}
            tight={!roomy}
            value={range}
          />
          {narrow ? (
            <Segmented
              label="View"
              onChange={(next) => setMapFirst(next === "map")}
              options={[
                { label: "List", value: "list" },
                { label: "Map", value: "map" },
              ]}
              value={mapFirst ? "map" : "list"}
            />
          ) : (
            <IconButton
              icon={PanelRight}
              label={listShown ? "Hide the list" : "Show the list"}
              onClick={() => showList(!listShown)}
              pressed={listShown}
            />
          )}
        </div>
        {error && (
          <div className="netNotices">
            <LoadNotice
              error={error}
              loadedAt={loadedAt}
              onRetry={() => void dashboard.loadTunnelNetwork()}
              what="The tunnels"
            />
          </div>
        )}
        <div className="netMapBody">
          {!narrow && (listShown || detail) && (
            <aside aria-label="Tunnels" className="netMapSide">
              {detail ? (
                <>
                  <SideHead onBack={() => select(null)} title={detail.title} />
                  {detail.body}
                </>
              ) : (
                list
              )}
            </aside>
          )}
          {narrow && !mapFirst && <div className="netMapSide">{list}</div>}
          {showsMap &&
            (tunnels.length > 0 ? (
              <MapCanvas
                onMove={move}
                onSelect={select}
                places={places}
                question={`${filter.id}|${query}|${only ?? ""}`}
                selection={selection}
                servers={servers}
                tunnels={tunnels}
              />
            ) : (
              <div className="netCanvas">
                {rows.length === 0 ? (
                  nothingMatches
                ) : dashboard.topologyLoadedAt.topologyGraph ? (
                  <Empty compact title="These tunnels are paused">
                    One of their servers is suspended.
                  </Empty>
                ) : (
                  notYet
                )}
              </div>
            ))}
        </div>
        {showsMap && (!narrow || arranged) && (
          <MapKey
            kinds={!narrow}
            onReset={
              arranged
                ? () => {
                    const undo = reset();
                    toast({
                      action: { label: "Undo", onClick: undo },
                      title: "Every server is back in its place",
                    });
                  }
                : undefined
            }
          />
        )}
      </PageFill>
      {narrow && detail && (
        <Sheet onClose={() => select(null)} open title={detail.title}>
          {detail.body}
        </Sheet>
      )}
    </>
  );
}

const LINE_KINDS = [
  ["healthy", "Healthy"],
  ["problem", "Problem"],
  ["unconfirmed", "Not confirmed"],
] as const;

function MapKey({
  kinds,
  onReset,
}: {
  /** Explains the lines too. */
  kinds: boolean;
  onReset?: () => void;
}) {
  return (
    <ul aria-label="About the map" className="netMapKey">
      {(kinds ? LINE_KINDS : []).map(([state, label]) => (
        <li key={state}>
          <svg aria-hidden height={8} width={28}>
            <path className="netLineShown" d="M0 4 H28" data-state={state} />
          </svg>
          {label}
        </li>
      ))}
      <li>
        Drag servers to arrange them.
        {onReset && (
          <Button onClick={onReset} size="sm" variant="link">
            Put them back
          </Button>
        )}
      </li>
    </ul>
  );
}
