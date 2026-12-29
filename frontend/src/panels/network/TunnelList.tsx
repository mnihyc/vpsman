import { ListChecks, Plus, RefreshCw, Waypoints } from "lucide-react";
import { useMemo } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
} from "../../components/ConsoleDataGrid";
import { RANGE_OPTIONS } from "../../components/charts";
import { useConsole } from "../../console/ConsoleContext";
import {
  RouteButton,
  useNavigation,
  useServers,
} from "../../console/navigation";
import { Button, IconButton, Segmented, Select } from "../../ui/controls";
import { Empty, Notice } from "../../ui/display";
import { PageActions, PageSummary } from "../../ui/page";
import { LoadNotice, NOT_LOADED } from "./LoadNotice";
import { ScopeEmpty } from "../../console/ScopeEmpty";
import { hasReplaceableKeys, plural } from "./networkText";
import {
  ReportNotice,
  useTunnelActions,
  type TunnelActions,
} from "./tunnelActions";
import { HIDDEN_TUNNEL_COLUMNS, useTunnelColumns } from "./tunnelColumns";
import { useNetworkAccess } from "./useNetworkAccess";
import { useNetworkRange } from "./useNetworkRange";
import {
  matchesTunnelFilter,
  useTunnelRows,
  type TunnelFilter,
  type TunnelRow,
} from "./useTunnelRows";

/** Filters live in the URL, so a link can open "Problems" directly. */
const FILTERS: ReadonlyArray<{
  empty: string;
  id: TunnelFilter;
  label: string;
  tab: string | null;
}> = [
  { empty: "No tunnels yet", id: "all", label: "All", tab: null },
  {
    empty: "No tunnel has a problem",
    id: "problems",
    label: "Problems",
    tab: "problems",
  },
  {
    empty: "Every tunnel that is on has been confirmed",
    id: "unconfirmed",
    label: "Not confirmed",
    tab: "unconfirmed",
  },
  {
    empty: "No routing cost waits for you",
    id: "cost",
    label: "Cost to approve",
    tab: "routing",
  },
  { empty: "No tunnel is off", id: "off", label: "Off", tab: "off" },
];

export function TunnelList() {
  const { dashboard } = useConsole();
  const { go, href, route, setTab } = useNavigation();
  const { writeReason } = useNetworkAccess();
  const {
    error,
    inScope: rows,
    knows,
    loaded,
    loadedAt,
    loading,
    rows: everywhere,
  } = useTunnelRows();
  const actions = useTunnelActions();
  const columns = useTunnelColumns();
  const filter =
    FILTERS.find((candidate) => candidate.tab === route.tab) ?? FILTERS[0];
  const shown = useMemo(
    () => rows.filter((row) => matchesTunnelFilter(row, filter.id)),
    [filter.id, rows],
  );
  const known = knows(filter.id);
  const on = rows.filter((row) => row.plan.enabled).length;
  const healthy = rows.filter((row) => row.status.group === "healthy").length;
  const broken = dashboard.tunnelPlanCorruptions;
  const create = (
    <Button
      disabledReason={writeReason}
      icon={Plus}
      onClick={() => go("Network", "tunnel_plans", { tab: "new" })}
      variant="primary"
    >
      New tunnel
    </Button>
  );

  return (
    <>
      <PageSummary>
        {on > 0 &&
          (knows("healthy")
            ? `${healthy} of ${plural(on, "tunnel")} healthy`
            : plural(on, "tunnel"))}
      </PageSummary>
      <PageActions>
        <IconButton
          busy={loading && loaded}
          icon={RefreshCw}
          label="Refresh"
          onClick={() => void dashboard.loadTunnelNetwork()}
        />
        <RouteButton
          icon={ListChecks}
          subpage="tunnel_plans"
          tab="results"
          view="Network"
        >
          Test results
        </RouteButton>
        {create}
      </PageActions>
      {(actions.report || error || broken.length > 0) && (
        <div className="netNotices">
          <ReportNotice
            onDismiss={actions.clearReport}
            report={actions.report}
          />
          <LoadNotice
            error={error}
            loadedAt={loadedAt}
            onRetry={() => void dashboard.loadTunnelNetwork()}
            what="The tunnels"
          />
          {broken.length > 0 && <BrokenTunnels />}
        </div>
      )}
      <ConsoleDataGrid
        actions={bulkActions(actions, writeReason)}
        columns={columns}
        defaultColumnVisibility={HIDDEN_TUNNEL_COLUMNS}
        defaultPageSize={100}
        empty={
          !known ? (
            NOT_LOADED
          ) : rows.length === 0 && everywhere.length > 0 ? (
            <ScopeEmpty title="No tunnel on these servers" />
          ) : filter.id === "all" ? (
            <Empty actions={create} icon={Waypoints} title={filter.empty}>
              A tunnel connects two of your servers over a private link.
            </Empty>
          ) : (
            <Empty
              actions={
                <Button onClick={() => setTab(null)}>Show all tunnels</Button>
              }
              title={filter.empty}
            />
          )
        }
        fill
        getRowId={(row) => row.id}
        itemLabel="tunnels"
        loading={!known && !error}
        onOpenRow={(row) => go("Network", "tunnel_plans", { item: row.id })}
        pageResetKey={filter.id}
        rowActions={rowActions(actions, writeReason, (row) =>
          go("Network", "tunnel_plans", { item: row.id, tab: "edit" }),
        )}
        rowHref={(row) => href("Network", "tunnel_plans", { item: row.id })}
        rows={known ? shown : []}
        searchPlaceholder="Filter by tunnel, server, address or status"
        storageKey="vpsman.network.tunnels"
        title="Tunnels"
        toolbarActions={
          <>
            <Segmented
              label="Show"
              onChange={(next) =>
                setTab(
                  FILTERS.find((candidate) => candidate.id === next)?.tab ??
                    null,
                )
              }
              options={FILTERS.map((candidate) => ({
                count: knows(candidate.id)
                  ? rows.filter((row) => matchesTunnelFilter(row, candidate.id))
                      .length
                  : undefined,
                label: candidate.label,
                value: candidate.id,
              }))}
              value={filter.id}
            />
            <RangeSelect />
          </>
        }
      />
    </>
  );
}

/** How far back the newest measurements may be. Speed tests are rare. */
function RangeSelect() {
  const [range, setRange] = useNetworkRange();
  return (
    <Select
      aria-label="Measurements from"
      className="netRange"
      onChange={(event) => {
        const next = RANGE_OPTIONS.find(
          (option) => option.value === event.target.value,
        );
        if (next) setRange({ window: next.value });
      }}
      value={range.window}
    >
      {range.window === "custom" && (
        <option value="custom">Range of the map</option>
      )}
      {RANGE_OPTIONS.map((option) => (
        <option key={option.value} value={option.value}>
          {option.name}
        </option>
      ))}
    </Select>
  );
}

/** Records the control plane cannot read. Nothing can be done with them here. */
function BrokenTunnels() {
  const { dashboard } = useConsole();
  const { name } = useServers();
  const broken = dashboard.tunnelPlanCorruptions;
  return (
    <Notice
      title={
        broken.length === 1
          ? `${broken[0].name} is damaged and cannot be shown`
          : `${broken.length} tunnels are damaged and cannot be shown`
      }
      tone="bad"
    >
      {broken
        .map(
          (plan) =>
            `${broken.length > 1 ? `${plan.name}, ` : ""}${name(plan.left_client_id)} ↔ ${name(plan.right_client_id)}: ${plan.configuration_error}`,
        )
        .join(" · ")}
    </Notice>
  );
}

/* Actions ------------------------------------------------------------------- */

type Action = ConsoleDataGridAction<TunnelRow>;

const plansOf = (rows: TunnelRow[]) => rows.map((row) => row.plan);

function bulkActions(
  actions: TunnelActions,
  writeReason: string | null,
): Action[] {
  const eligible = (rows: TunnelRow[], enabled: boolean) =>
    rows.filter((row) => row.plan.enabled === enabled).length;
  const turn = (enabled: boolean): Action => ({
    description: (rows) => {
      if (writeReason) return writeReason;
      const count = eligible(rows, !enabled);
      if (count === 0) return `Already ${enabled ? "on" : "off"}`;
      return count < rows.length
        ? `Applies to ${count} of the ${rows.length} selected tunnels`
        : "";
    },
    disabled: (rows) => Boolean(writeReason) || eligible(rows, !enabled) === 0,
    label: enabled ? "Turn on" : "Turn off",
    onSelect: (rows) =>
      void (enabled ? actions.turnOn : actions.turnOff)(plansOf(rows)),
    tone: enabled ? "normal" : "danger",
  });
  return [
    turn(true),
    turn(false),
    {
      description: () => writeReason ?? "",
      disabled: () => Boolean(writeReason),
      label: "Clear speed tests",
      onSelect: (rows) => void actions.clearResults(plansOf(rows), "speedtest"),
      tone: "danger",
    },
    {
      description: () => writeReason ?? "",
      disabled: () => Boolean(writeReason),
      label: "Clear all results",
      onSelect: (rows) => void actions.clearResults(plansOf(rows), "all"),
      tone: "danger",
    },
  ];
}

function rowActions(
  actions: TunnelActions,
  writeReason: string | null,
  edit: (row: TunnelRow) => void,
): Action[] {
  const change = (
    label: string,
    run: (row: TunnelRow) => void,
    extra: Partial<Action> = {},
  ): Action => ({
    description: () => writeReason ?? "",
    disabled: () => Boolean(writeReason),
    label,
    onSelect: ([row]) => run(row),
    ...extra,
  });
  return [
    change("Edit", edit),
    change("Send again", (row) => void actions.sendAgain(row.plan), {
      hidden: ([row]) => !row.status.resend,
    }),
    change("Turn on", (row) => void actions.turnOn([row.plan]), {
      hidden: ([row]) => row.plan.enabled,
    }),
    change("Turn off", (row) => void actions.turnOff([row.plan]), {
      hidden: ([row]) => !row.plan.enabled,
      tone: "danger",
    }),
    {
      label: "Export as JSON",
      onSelect: ([row]) => void actions.exportJson(row.plan),
      separatorBefore: true,
    },
    change("Replace keys", (row) => void actions.rotateKeys(row.plan), {
      hidden: ([row]) => !hasReplaceableKeys(row.plan),
    }),
    change(
      "Clear speed tests",
      (row) => void actions.clearResults([row.plan], "speedtest"),
      { separatorBefore: true, tone: "danger" },
    ),
    change(
      "Clear all results",
      (row) => void actions.clearResults([row.plan], "all"),
      { tone: "danger" },
    ),
    change("Delete tunnel", (row) => void actions.remove(row.plan), {
      tone: "danger",
    }),
  ];
}
