import { Plus, Share2, X } from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";
import {
  ConsoleDataGrid,
  searchRows,
  type ConsoleDataGridGroup,
} from "../components/ConsoleDataGrid";
import { CountryFlag } from "../components/CountryFlag";
import { useConsole } from "../console/ConsoleContext";
import { useNavigation } from "../console/navigation";
import { NoServers } from "../console/NoServers";
import { useListMemory } from "../listMemory";
import { useQueryParams } from "../monitoring/queryState";
import { useByteCountFormatter, useByteRateFormatter } from "../panelDisplay";
import { exactServerExpression } from "../serverChoice";
import { handServersTo } from "../serverHandover";
import { buildTagDisplayOrder } from "../tagDisplay";
import type { AgentView } from "../types";
import {
  Button,
  IconButton,
  Segmented,
  ToolbarSelect,
} from "../ui/controls";
import { Notice } from "../ui/display";
import { PageActions, PageSummary } from "../ui/page";
import { useVpsRuleSearchContext } from "../vpsRuleSearchContext";
import { useRowActions, useSelectionActions } from "./actionMenus";
import { CompareSheet } from "./CompareSheet";
import { FleetOverview } from "./FleetOverview";
import {
  DEFAULT_SORTING,
  filterChoices,
  groupingOptions,
  groupRows,
  matchesPlace,
  matchesState,
  NO_LIST_FILTERS,
  readListFilters,
  SORT_CHOICES,
  type FilterChoice,
  type Grouping,
  type ListFilters,
  type ListView,
  type StateFilter,
} from "./listView";
import { RefreshProblem } from "./RefreshProblem";
import { RenameDialog } from "./RenameDialog";
import { cardShows, ServerCard } from "./ServerCard";
import { defaultVisibility, serverColumns } from "./serverColumns";
import { ServerOutcomes } from "./ServerOutcomes";
import { serverCounts, type ServerRow } from "./serverRow";
import { TagDialog } from "./TagEditor";
import { useListView } from "./useListView";
import { useServerRows } from "./useServerRows";
import { useSteadyOrder } from "./useSteadyOrder";

/** Fits a large fleet on one page; more would make every refresh slower. */
const PAGE_SIZE = 250;
const NOBODY: string[] = [];

/**
 * Every server, as a list or as cards: who needs a person, what is going on,
 * and what to do. Both show the same servers in the same order, so changing
 * from one to the other keeps search, filters, order and selection.
 */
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
  const cards = route.subpage === "cards";
  const { cards: cardsRead, complete, rows } = useServerRows({ history: cards });
  const failed = dashboard.apiError !== null;
  // What could not be read is not on its way, it is unknown.
  const pending =
    (!dashboard.fleetMetricsKnown && !failed) || !cardsRead.settled;
  const [params, changeParams] = useQueryParams();
  const filters = useMemo(() => readListFilters(params), [params]);
  const placed = useMemo(
    () => rows.filter((row) => matchesPlace(row, filters)),
    [filters, rows],
  );
  const shown = useMemo(
    () => placed.filter((row) => matchesState(row, filters.state)),
    [filters.state, placed],
  );
  const shows = useMemo(() => cardShows(rows), [rows]);
  const [selected, setSelected] = useListMemory<string[]>(
    "servers:selected",
    NOBODY,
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

  const tagOrder = useMemo(
    () => buildTagDisplayOrder(dashboard.tags),
    [dashboard.tags],
  );
  const arriving = !complete && !failed && cardsRead.error === null;
  const { forOrder, listeners } = useSteadyOrder(shown, {
    arrangement: JSON.stringify([view.sorting, view.grouping, filters]),
    arriving,
    selecting: selected.length > 0,
  });
  const bytes = useByteCountFormatter();
  const rate = useByteRateFormatter();
  const flags =
    preferences.show_country_flags && rows.some((row) => row.country !== null);
  const rules = useVpsRuleSearchContext();
  const columnContext = useMemo(
    () => ({ bytes, flags, pending, preferences, rate, rules, tagOrder }),
    [bytes, flags, pending, preferences, rate, rules, tagOrder],
  );
  const columns = useMemo(
    () => serverColumns({ ...columnContext, forOrder, sorting: view.sorting }),
    [columnContext, forOrder, view.sorting],
  );
  const hidden = useMemo(() => defaultVisibility(columns), [columns]);
  const search = params.get("q") ?? "";
  // The numbers are about what the search leaves, like the list below them.
  const found = useMemo(() => {
    const { error, items } = searchRows(placed, columns, search);
    return error ? placed : items;
  }, [columns, placed, search]);
  const counts = useMemo(() => serverCounts(found), [found]);
  const listed = useMemo(
    () => found.filter((row) => matchesState(row, filters.state)),
    [filters.state, found],
  );
  const groupBy = useGroupBy(listed, {
    flags: preferences.show_country_flags,
    grouping: view.grouping,
    tagOrder,
  });
  const clearFilters = () => changeParams(NO_LIST_FILTERS, { replace: true });
  const narrowed =
    filters.state !== "all" ||
    filters.country !== null ||
    filters.provider !== null ||
    filters.tag !== null;

  return (
    <>
      {scope.active && (
        <PageSummary>
          {rows.length} of {agents.length} servers in your choice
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
      <div className="fill srvList" {...listeners}>
        {agents.length > 0 && (
          <FleetOverview
            complete={complete}
            counts={counts}
            onState={(state) =>
              changeParams(
                { state: state === "all" ? null : state },
                { replace: true },
              )
            }
            rows={found}
            state={filters.state}
          />
        )}
        <ConsoleDataGrid
          actions={selectionActions}
          renderMatchingActions={(matching, checked) => (
            <PageActions>
              {cards && (
                <Segmented
                  label="Size of the cards"
                  onChange={(cardSize) => changeView({ cardSize })}
                  options={[
                    { label: "Compact", value: "compact" },
                    { label: "Detailed", value: "detailed" },
                  ]}
                  value={view.cardSize}
                />
              )}
              <ShareButton
                matching={matching}
                checked={checked}
                wholeFleet={
                  !scope.active && !narrowed && !search.trim()
                }
              />
              {permissions.admin && (
                <Button
                  icon={Plus}
                  iconOnPhone
                  onClick={addServer}
                  variant="primary"
                >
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
                narrowed
                  ? {
                      onShowAll: () => setTab(null, { fresh: true }),
                      title: nothingIn(filters, complete),
                    }
                  : null
              }
            />
          }
          fill
          getRowId={rowId}
          groupBy={groupBy}
          itemLabel="servers"
          // "Nothing needs attention" can only be said once all has arrived.
          loading={
            agents.length === 0 || (filters.state === "attention" && arriving)
          }
          onSelectedIdsChange={setSelected}
          pageResetKey={JSON.stringify([filters, view.grouping])}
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
              shows={shows}
              state={state}
            />
          )}
          rowActions={rowActions}
          rowHref={(row) => serverHref(row.id)}
          rows={shown}
          onSearchChange={(q) =>
            changeParams({ q: q || null }, { replace: true })
          }
          search={search}
          searchPlaceholder="Name, ID, IP, tag, provider"
          selectedIds={selected}
          sorting={view.sorting}
          storageKey="vpsman.servers"
          title="Servers"
          toolbarActions={
            <ListControls
              columnName={(id) =>
                columns.find((column) => column.id === id)?.header ?? id
              }
              filters={filters}
              onClear={narrowed ? clearFilters : null}
              onFilter={(patch) => changeParams(patch, { replace: true })}
              onView={changeView}
              rows={rows}
              view={view}
            />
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

/** Filters, groups and order: the same for the list and for the cards. */
function ListControls({
  columnName,
  filters,
  onClear,
  onFilter,
  onView,
  rows,
  view,
}: {
  columnName: (id: string) => string;
  filters: ListFilters;
  /** Null while nothing is filtered. */
  onClear: (() => void) | null;
  onFilter: (
    patch: Partial<Record<"country" | "provider" | "tag", string | null>>,
  ) => void;
  onView: (patch: Partial<ListView>) => void;
  rows: readonly ServerRow[];
  view: ListView;
}) {
  const choices = useMemo(() => filterChoices(rows, filters), [filters, rows]);
  const groupings = useMemo(() => groupingOptions(rows), [rows]);
  const [sorting] = view.sorting;
  const filter = (
    name: "country" | "provider" | "tag",
    label: string,
    options: FilterChoice[],
  ) =>
    options.length > 0 && (
      <ToolbarSelect
        idle=""
        label={label}
        onChange={(value) => onFilter({ [name]: value || null })}
        options={[{ label: "All", value: "" }, ...options]}
        value={filters[name] ?? ""}
      />
    );
  return (
    <div className="srvFilters">
      {filter("tag", "Tag", choices.tags)}
      {filter("provider", "Provider", choices.providers)}
      {filter("country", "Country", choices.countries)}
      <ToolbarSelect<Grouping>
        label="Group"
        onChange={(grouping) => onView({ grouping })}
        options={
          groupings.some(({ value }) => value === view.grouping)
            ? groupings
            : [
                ...groupings,
                {
                  label: `By ${view.grouping.replace(/^tag:/, "")}`,
                  value: view.grouping,
                },
              ]
        }
        value={view.grouping}
      />
      <ToolbarSelect
        label="Sort"
        onChange={(id) => {
          const choice = SORT_CHOICES.find((candidate) => candidate.id === id);
          if (choice) {
            onView({ sorting: [{ desc: choice.desc, id: choice.id }] });
          }
        }}
        options={[
          ...SORT_CHOICES.map(({ id, label }) => ({ label, value: id })),
          ...(SORT_CHOICES.some(({ id }) => id === sorting.id)
            ? []
            : [{ label: columnName(sorting.id), value: sorting.id }]),
        ]}
        value={sorting.id}
      />
      {onClear && (
        <Button icon={X} onClick={onClear} variant="quiet">
          Clear filters
        </Button>
      )}
    </div>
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
                <CountryFlag country={group.id} fallback="none" />{" "}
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

function nothingIn(filters: ListFilters, complete: boolean): string {
  if (filters.country ?? filters.provider ?? filters.tag) {
    return "No server matches these filters";
  }
  if (filters.state === "attention" && !complete) {
    return "No problem is known, but not everything could be checked";
  }
  return NOTHING_IN_STATE[filters.state];
}

const NOTHING_IN_STATE: Record<StateFilter, string> = {
  all: "No servers",
  attention: "Nothing needs attention",
  offline: "No server is offline",
  online: "No server is online",
  suspended: "No server is suspended",
};
