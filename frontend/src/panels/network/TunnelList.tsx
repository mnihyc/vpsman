import {
  Gauge,
  Pencil,
  Power,
  PowerOff,
  RefreshCw,
  Waypoints,
} from "lucide-react";
import { useMemo } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
} from "../../components/ConsoleDataGrid";
import { RANGE_OPTIONS } from "../../components/charts";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation, useServers } from "../../console/navigation";
import { useTableMemory } from "../../listMemory";
import {
  Button,
  IconButton,
  Segmented,
  ToolbarSelect,
} from "../../ui/controls";
import { Empty, Notice } from "../../ui/display";
import { PageActions, PageSummary } from "../../ui/page";
import { LoadNotice, NOT_LOADED } from "./LoadNotice";
import { NewTunnelButton } from "./NewTunnelButton";
import { ScopeEmpty } from "../../console/ScopeEmpty";
import { hasReplaceableKeys, plural } from "./networkText";
import {
  ReportNotice,
  useTunnelActions,
  type TunnelActions,
} from "./tunnelActions";
import { HIDDEN_TUNNEL_COLUMNS, useTunnelColumns } from "./tunnelColumns";
import { TunnelPanel } from "./TunnelPanel";
import { LIST_FILTERS, useTunnelQuestion } from "./tunnelQuestion";
import { useTunnelTraffic } from "./tunnelTraffic";
import { useNetworkAccess } from "./useNetworkAccess";
import { useNetworkRange } from "./useNetworkRange";
import {
  matchesTunnelFilter,
  useTunnelRows,
  type TunnelRow,
} from "./useTunnelRows";

export function TunnelList() {
  const { dashboard } = useConsole();
  const { go, href } = useNavigation();
  const { writeReason } = useNetworkAccess();
  const { choose, filter, showAll } = useTunnelQuestion(LIST_FILTERS);
  const table = useTableMemory("tunnels");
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
  const columns = useTunnelColumns(useTunnelTraffic());
  const shown = useMemo(
    () => rows.filter((row) => matchesTunnelFilter(row, filter.id)),
    [filter.id, rows],
  );
  const known = knows(filter.id);
  const on = rows.filter((row) => row.plan.enabled).length;
  const healthy = rows.filter((row) => row.status.group === "healthy").length;
  const broken = dashboard.tunnelPlanCorruptions;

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
        <NewTunnelButton inHeader />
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
        {...table}
        actions={bulkActions(actions, writeReason)}
        columns={columns}
        defaultColumnVisibility={HIDDEN_TUNNEL_COLUMNS}
        defaultPageSize={100}
        detailSize="md"
        detailTitle={(row) => row.plan.name}
        empty={
          !known ? (
            NOT_LOADED
          ) : rows.length === 0 && everywhere.length > 0 ? (
            <ScopeEmpty title="No tunnel on these servers" />
          ) : filter.id === "all" ? (
            <Empty
              actions={<NewTunnelButton />}
              icon={Waypoints}
              title={filter.empty}
            >
              A tunnel connects two of your servers over a private link.
            </Empty>
          ) : (
            <Empty
              actions={<Button onClick={showAll}>Show all tunnels</Button>}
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
        renderExpandedRow={(row) => (
          <TunnelPanel key={row.id} row={row} testFirst />
        )}
        rowActions={tunnelRowActions(actions, writeReason, (row) =>
          go("Network", "tunnel_plans", { item: row.id, tab: "edit" }),
        )}
        rowHref={(row) => href("Network", "tunnel_plans", { item: row.id })}
        rows={known ? shown : []}
        searchPlaceholder="Filter by tunnel, server, tag, address or status"
        storageKey="vpsman.network.tunnels"
        title="Tunnels"
        toolbarActions={
          <>
            <Segmented
              label="Show"
              onChange={choose}
              options={LIST_FILTERS.map((candidate) => ({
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
    <ToolbarSelect<string>
      label="Period"
      onChange={(next) => {
        const chosen = RANGE_OPTIONS.find((option) => option.value === next);
        if (chosen) setRange({ window: chosen.value });
      }}
      options={[
        ...(range.window === "custom"
          ? [{ label: "Range of the map", value: "custom" }]
          : []),
        ...RANGE_OPTIONS.map((option) => ({
          label: option.name,
          value: option.value as string,
        })),
      ]}
      value={range.window}
    />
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

/** What can be done with one tunnel, in every list that has it. */
export function tunnelRowActions(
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
    {
      expandRow: true,
      label: "Test",
      // The sheet it opens has the tests.
      onSelect: () => undefined,
      quick: Gauge,
    },
    change("Edit", edit, { quick: Pencil }),
    change("Send again", (row) => void actions.sendAgain(row.plan), {
      hidden: ([row]) => !row.status.resend,
    }),
    change("Turn on", (row) => void actions.turnOn([row.plan]), {
      hidden: ([row]) => row.plan.enabled,
      quick: Power,
    }),
    change("Turn off", (row) => void actions.turnOff([row.plan]), {
      hidden: ([row]) => !row.plan.enabled,
      quick: PowerOff,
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
    change("Delete", (row) => void actions.remove(row.plan), {
      tone: "danger",
    }),
  ];
}
