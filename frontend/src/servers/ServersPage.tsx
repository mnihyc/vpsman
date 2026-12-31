import { ArrowDown, ArrowUp, Plus, Share2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridGroup,
} from "../components/ConsoleDataGrid";
import { CountryFlag } from "../components/CountryFlag";
import { useConsole } from "../console/ConsoleContext";
import { useNavigation } from "../console/navigation";
import { NoServers } from "../console/NoServers";
import { useHistoryEntryState } from "../historyEntryState";
import { useQueryParams } from "../monitoring/queryState";
import { useByteCountFormatter, useByteRateFormatter } from "../panelDisplay";
import { serverCount } from "../runTargets";
import { exactServerExpression } from "../serverChoice";
import { handServersTo } from "../serverHandover";
import { buildTagDisplayOrder } from "../tagDisplay";
import type { AgentView } from "../types";
import { Button, IconButton, Segmented } from "../ui/controls";
import { Notice } from "../ui/display";
import { PageActions, PageSummary } from "../ui/page";
import { useRowActions, useSelectionActions } from "./actionMenus";
import { CompareSheet } from "./CompareSheet";
import {
  DEFAULT_SORTING,
  groupRows,
  matchesState,
  stateFilter,
  type Grouping,
  type StateFilter,
} from "./listView";
import { RefreshProblem } from "./RefreshProblem";
import { RenameDialog } from "./RenameDialog";
import { ServerCard } from "./ServerCard";
import { defaultVisibility, serverColumns } from "./serverColumns";
import { ServerOutcomes } from "./ServerOutcomes";
import type { ServerCounts, ServerRow } from "./serverRow";
import { TagDialog } from "./TagEditor";
import { useListView } from "./useListView";
import { useServerRows } from "./useServerRows";
import { useSteadyOrder } from "./useSteadyOrder";
import { ViewOptions } from "./ViewOptions";

/** Fits a large fleet on one page; more would make every refresh slower. */
const PAGE_SIZE = 250;

/** Every server: who needs a person, what is going on, and what to do. */
export function ServersPage() {
  const { agents, dashboard } = useConsole();
  const waiting =
    !dashboard.fleetCoreEvidenceAvailable && dashboard.apiError === null;
  if (agents.length > 0 || waiting) return <ServerList />;
  return (
    <>
      <ServerOutcomes />
      <NoServers />
    </>
  );
}

function ServerList() {
  const { addServer, agents, dashboard, permissions, preferences, scope } =
    useConsole();
  const { route, serverHref, setTab } = useNavigation();
  const [view, changeView] = useListView();
  const cards = route.tab === "cards";
  const {
    cards: cardsRead,
    complete,
    counts,
    rows,
  } = useServerRows({
    history: cards && view.cardSize === "detailed",
  });
  const failed = dashboard.apiError !== null;
  // What could not be read is not on its way, it is unknown.
  const pending =
    (!dashboard.fleetMetricsKnown && !failed) || !cardsRead.settled;
  const [params, changeParams] = useQueryParams();
  const filter = stateFilter(params.get("state"));
  const shown = useMemo(
    () => rows.filter((row) => matchesState(row, filter)),
    [filter, rows],
  );
  const [selected, setSelected] = useHistoryEntryState<string[]>(
    "servers.selected",
    [],
  );
  const [comparing, setComparing] = useState<string[] | null>(null);
  const [tagging, setTagging] = useState<string[] | null>(null);
  const [renaming, setRenaming] = useState<AgentView | null>(null);
  const rowActions = useRowActions({
    onEditTags: setTagging,
    onRename: setRenaming,
  });
  const single = useMemo(() => {
    const ids = new Set(selected);
    return shown.filter((row) => ids.has(row.id)).length === 1;
  }, [selected, shown]);
  const selectionActions = useSelectionActions({
    onCompare: setComparing,
    onEditTags: setTagging,
    rowActions,
    single,
  });

  // The list opens the way it was left; the address says which way that is.
  const showCards = (next: boolean) => {
    changeView({ view: next ? "cards" : "table" });
    setTab(next ? "cards" : null, { replace: true });
  };
  const wantsCards = view.view === "cards" && !cards;
  useEffect(() => {
    if (wantsCards) setTab("cards", { replace: true });
  }, [setTab, wantsCards]);

  const tagOrder = useMemo(
    () => buildTagDisplayOrder(dashboard.tags),
    [dashboard.tags],
  );
  const arriving = !complete && !failed && cardsRead.error === null;
  const { forOrder, listeners } = useSteadyOrder(shown, {
    arrangement: JSON.stringify([view.sorting, view.grouping, filter]),
    arriving,
    selecting: selected.length > 0,
  });
  const bytes = useByteCountFormatter();
  const rate = useByteRateFormatter();
  const columnContext = useMemo(
    () => ({ bytes, pending, preferences, rate, tagOrder }),
    [bytes, pending, preferences, rate, tagOrder],
  );
  const columns = useMemo(
    () => serverColumns({ ...columnContext, forOrder, sorting: view.sorting }),
    [columnContext, forOrder, view.sorting],
  );
  const hidden = useMemo(() => defaultVisibility(columns), [columns]);
  const groupBy = useGroupBy(shown, {
    flags: preferences.show_country_flags,
    grouping: view.grouping,
    tagOrder,
  });

  return (
    <>
      {agents.length > 0 && (
        <PageSummary>
          <ListSummary complete={complete} counts={counts} rows={rows} />
        </PageSummary>
      )}
      <RefreshProblem />
      {cards && cardsRead.error && !failed && (
        <div className="pageNotice">
          <Notice title="Some values could not be refreshed" tone="warn">
            {cardsRead.error}
          </Notice>
        </div>
      )}
      <ServerOutcomes />
      <div className="fill" {...listeners}>
        <ConsoleDataGrid
          actions={selectionActions}
          renderMatchingActions={(matching, checked) => (
            <PageActions>
              <ShareButton
                matching={matching}
                checked={checked}
                wholeFleet={
                  !scope.active && filter === "all" && !params.get("q")?.trim()
                }
              />
              {permissions.admin && (
                <Button icon={Plus} onClick={addServer} variant="primary">
                  Add server
                </Button>
              )}
            </PageActions>
          )}
          columns={columns}
          defaultColumnVisibility={hidden}
          defaultPageSize={PAGE_SIZE}
          empty={
            <NoServers
              filtered={
                filter === "all"
                  ? null
                  : {
                      onShowAll: () =>
                        changeParams({ state: null }, { replace: true }),
                      title:
                        filter === "attention" && !complete
                          ? "No problem is known, but not everything could be checked"
                          : NOTHING_IN_STATE[filter],
                    }
              }
            />
          }
          fill
          getRowId={rowId}
          groupBy={groupBy}
          itemLabel="servers"
          // "Nothing needs attention" can only be said once all has arrived.
          loading={agents.length === 0 || (filter === "attention" && arriving)}
          onSelectedIdsChange={setSelected}
          onSortingChange={(sorting) =>
            changeView({
              // A third click on a header gives up that order.
              sorting: sorting.length > 0 ? sorting : DEFAULT_SORTING,
            })
          }
          renderCard={(row, state) => (
            <ServerCard
              detailed={view.cardSize === "detailed"}
              pending={pending}
              row={row}
              state={state}
            />
          )}
          rowActions={rowActions}
          rowHref={(row) => serverHref(row.id)}
          rows={shown}
          onSearchChange={(q) =>
            changeParams({ q: q || null }, { replace: true })
          }
          search={params.get("q") ?? ""}
          searchPlaceholder="Name, ID, IP, tag, provider"
          selectedIds={selected}
          sorting={view.sorting}
          storageKey="vpsman.servers"
          title="Servers"
          toolbarActions={
            <>
              <span className="srvChips">
                <Segmented
                  label="Show servers"
                  onChange={(next) =>
                    changeParams(
                      { state: next === "all" ? null : next },
                      { replace: true },
                    )
                  }
                  options={stateOptions(counts, filter, complete)}
                  value={filter}
                />
              </span>
              <ViewOptions
                cards={cards}
                columns={columns}
                onCards={showCards}
                onChange={changeView}
                rows={rows}
                view={view}
              />
            </>
          }
          view={cards ? "cards" : "table"}
        />
      </div>
      <CompareSheet
        context={columnContext}
        onClose={() => setComparing(null)}
        rows={comparing && rows.filter((row) => comparing.includes(row.id))}
      />
      <TagDialog onClose={() => setTagging(null)} serverIds={tagging} />
      <RenameDialog onClose={() => setRenaming(null)} server={renaming} />
    </>
  );
}

function rowId(row: ServerRow): string {
  return row.id;
}

/**
 * Groups by a function that stays the same while values change: a new one
 * would send the table back to its first page on every refresh.
 */
function useGroupBy(
  rows: readonly ServerRow[],
  {
    flags,
    grouping,
    tagOrder,
  }: {
    flags: boolean;
    grouping: Grouping;
    tagOrder: ReadonlyMap<string, number>;
  },
): ((row: ServerRow) => ConsoleDataGridGroup | null) | undefined {
  const current = useMemo(
    () => groupRows(rows, grouping, tagOrder),
    [grouping, rows, tagOrder],
  );
  const latest = useRef(current);
  latest.current = current;
  const stable = useCallback(
    (row: ServerRow) => {
      const group = latest.current?.(row) ?? null;
      return group && flags && grouping === "country" && group.id
        ? {
            ...group,
            label: (
              <>
                <CountryFlag country={group.id} decorative fallback="none" />{" "}
                {group.label}
              </>
            ),
          }
        : group;
    },
    [flags, grouping],
  );
  return grouping === "none" ? undefined : stable;
}

/** "Suspended" only takes room while there are any. */
function stateOptions(
  counts: ServerCounts,
  filter: StateFilter,
  complete: boolean,
): Array<{ count?: number; label: string; value: StateFilter }> {
  const suspended = counts.suspended > 0 || filter === "suspended";
  return [
    { count: counts.total, label: "All", value: "all" },
    {
      // Problems still arrive, so a number would promise too much.
      count: complete ? counts.attention : undefined,
      label: "Needs attention",
      value: "attention",
    },
    { count: counts.online, label: "Online", value: "online" },
    { count: counts.offline, label: "Offline", value: "offline" },
    ...(suspended
      ? [
          {
            count: counts.suspended,
            label: "Suspended",
            value: "suspended" as const,
          },
        ]
      : []),
  ];
}

/** How many, how many need a person, and how much is going through. */
function ListSummary({
  complete,
  counts,
  rows,
}: {
  complete: boolean;
  counts: ServerCounts;
  rows: readonly ServerRow[];
}) {
  const { agents, dashboard, scope } = useConsole();
  const rate = useByteRateFormatter();
  const speed = useMemo(() => {
    const now = { received: 0, reporting: 0, sent: 0 };
    for (const { network, state } of rows) {
      if (state.key !== "online" || network.observedAt === null) continue;
      now.reporting += 1;
      now.received += network.rxBps ?? 0;
      now.sent += network.txBps ?? 0;
    }
    return now;
  }, [rows]);
  return (
    <span className="srvSummary">
      <span>
        {scope.active
          ? `${counts.total} of ${serverCount(agents.length)}`
          : serverCount(counts.total)}
        {counts.attention > 0
          ? `, ${counts.attention} ${counts.attention === 1 ? "needs" : "need"} attention`
          : complete && ", all fine"}
      </span>
      {dashboard.refreshError === null && speed.reporting > 0 && (
        <span
          className="srvTwoWays num"
          title={`Speed right now, added up over ${serverCount(speed.reporting)}`}
        >
          <span>
            <ArrowDown aria-label="Received" role="img" />
            {rate(speed.received)}
          </span>
          <span>
            <ArrowUp aria-label="Sent" role="img" />
            {rate(speed.sent)}
          </span>
        </span>
      )}
    </span>
  );
}

function ShareButton({
  checked,
  matching,
  wholeFleet,
}: {
  checked: readonly ServerRow[];
  matching: readonly ServerRow[];
  wholeFleet: boolean;
}) {
  const { agents } = useConsole();
  const { go } = useNavigation();
  // An explicit choice stays fixed, even after a new search or Select all.
  const rows = checked.length ? checked : matching;
  if (rows.length === 0) return null;
  return (
    <IconButton
      icon={Share2}
      label={
        checked.length
          ? `Share ${checked.length} selected ${checked.length === 1 ? "server" : "servers"} on a page for others`
          : "Share these servers on a page for others"
      }
      onClick={() => {
        handServersTo(
          "monitoring.shared",
          // Only the unfiltered list can match future additions on refresh.
          !checked.length && wholeFleet && rows.length === agents.length
            ? "*"
            : exactServerExpression(rows.map((row) => row.id)),
        );
        go("Observability", "shared_views", { tab: "new" });
      }}
      variant="default"
    />
  );
}

const NOTHING_IN_STATE: Record<Exclude<StateFilter, "all">, string> = {
  attention: "Nothing needs attention",
  offline: "No server is offline",
  online: "No server is online",
  suspended: "No server is suspended",
};

