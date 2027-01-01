import {
  ArrowRightLeft,
  Copy,
  Pencil,
  Plus,
  Power,
  PowerOff,
  RefreshCw,
} from "lucide-react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
} from "../../../components/ConsoleDataGrid";
import { useConsole } from "../../../console/ConsoleContext";
import { useNavigation, useServers } from "../../../console/navigation";
import { useAskedChoice, useTableMemory } from "../../../listMemory";
import type { PortForwardBulkAction } from "../../../types";
import { Button, IconButton, Segmented } from "../../../ui/controls";
import { Empty, Notice } from "../../../ui/display";
import { PageActions, PageSummary } from "../../../ui/page";
import { LoadNotice, NOT_LOADED } from "../LoadNotice";
import { plural } from "../networkText";
import { ScopeEmpty } from "../../../console/ScopeEmpty";
import { ReportNotice } from "../tunnelActions";
import { useNetworkAccess } from "../useNetworkAccess";
import {
  eligibleFor,
  useForwardActions,
  type ForwardActions,
} from "./forwardActions";
import { HIDDEN_FORWARD_COLUMNS, useForwardColumns } from "./forwardColumns";
import { ForwardSheets } from "./ForwardSheets";
import { useForwardRows, type ForwardRow } from "./useForwardRows";

/** Filters live in the URL, so a link can open "Problems" directly. */
const FILTERS: ReadonlyArray<{
  empty: string;
  groups: ReadonlyArray<ForwardRow["status"]["group"]> | null;
  label: string;
  tab: string | null;
}> = [
  { empty: "No forwarding rules yet", groups: null, label: "All", tab: null },
  {
    empty: "No rule has a problem",
    groups: ["problem"],
    label: "Problems",
    tab: "problems",
  },
  {
    empty: "No rule waits for a server",
    groups: ["waiting", "removing"],
    label: "Waiting",
    tab: "waiting",
  },
  { empty: "No rule is off", groups: ["off"], label: "Off", tab: "off" },
];

export function ForwardList() {
  const { dashboard } = useConsole();
  const { go, href, route, setTab } = useNavigation();
  const { writeReason } = useNetworkAccess();
  const actions = useForwardActions();
  const columns = useForwardColumns();
  const { damaged, error, inScope: rows, loaded, loadedAt, rows: everywhere } =
    useForwardRows();
  const table = useTableMemory("forwards");
  // While a rule or its form is open, the address names that one instead. The
  // list behind it stays as it is, and is there again afterwards.
  const asked = FILTERS.find(({ tab }) => tab === route.tab);
  const view = useAskedChoice<string | null>(
    "forwards:view",
    route.item ? undefined : asked?.tab,
    null,
  );
  const filter = FILTERS.find(({ tab }) => tab === view) ?? FILTERS[0];
  const matching = (candidate: (typeof FILTERS)[number]) =>
    rows.filter(
      ({ status }) =>
        !candidate.groups || candidate.groups.includes(status.group),
    );
  const problems = matching(FILTERS[1]).length;
  const create = (inHeader = false) => (
    <Button
      disabledReason={writeReason}
      icon={Plus}
      iconOnPhone={inHeader}
      onClick={() => go("Network", "port_forwards", { tab: "new" })}
      variant="primary"
    >
      Forward a port
    </Button>
  );
  return (
    <>
      <PageSummary>
        {loaded &&
          rows.length > 0 &&
          `${plural(rows.length, "rule")} on ${plural(new Set(rows.map(({ rule }) => rule.client_id)).size, "server")}${problems > 0 ? `, ${problems} with a problem` : ""}`}
      </PageSummary>
      <PageActions>
        <IconButton
          busy={dashboard.portForwardLoading && loaded}
          icon={RefreshCw}
          label="Refresh"
          onClick={() => void dashboard.loadPortForwardRules()}
        />
        {create(true)}
      </PageActions>
      {(actions.report || error || damaged.length > 0) && (
        <div className="netNotices">
          <ReportNotice
            onDismiss={actions.clearReport}
            report={actions.report}
          />
          <LoadNotice
            error={error}
            loadedAt={loadedAt}
            onRetry={() => void dashboard.loadPortForwardRules()}
            what="The forwarding rules"
          />
          <DamagedRules actions={actions} />
        </div>
      )}
      <ConsoleDataGrid
        {...table}
        actions={bulkActions(actions, writeReason)}
        columns={columns}
        defaultColumnVisibility={HIDDEN_FORWARD_COLUMNS}
        defaultPageSize={100}
        empty={
          !loaded ? (
            NOT_LOADED
          ) : rows.length === 0 && everywhere.length > 0 ? (
            <ScopeEmpty title="No forwarding rule on these servers" />
          ) : filter.groups ? (
            <Empty
              actions={
                <Button onClick={() => setTab(null, { fresh: true })}>
                  Show all rules
                </Button>
              }
              title={filter.empty}
            />
          ) : (
            <Empty actions={create()} icon={ArrowRightLeft} title={filter.empty}>
              A rule sends what arrives on a port of one server to another
              address, another port or your own script.
            </Empty>
          )
        }
        fill
        getRowId={(row) => row.id}
        itemLabel="rules"
        loading={!loaded && !error}
        onOpenRow={(row) => go("Network", "port_forwards", { item: row.id })}
        pageResetKey={filter.tab ?? "all"}
        rowActions={forwardRowActions(actions, writeReason, (row, tab) =>
          go("Network", "port_forwards", { item: row.id, tab }),
        )}
        rowHref={(row) => href("Network", "port_forwards", { item: row.id })}
        rows={matching(filter)}
        searchPlaceholder="Filter by rule, server, port, address or status"
        selectable={!writeReason}
        storageKey="vpsman.network.forwarding"
        title="Forwarding rules"
        toolbarActions={
          <Segmented
            label="Show"
            onChange={(next) =>
              go("Network", "port_forwards", {
                tab: next === "all" ? null : next,
              })
            }
            options={FILTERS.map((candidate) => ({
              count: loaded ? matching(candidate).length : undefined,
              label: candidate.label,
              value: candidate.tab ?? "all",
            }))}
            value={filter.tab ?? "all"}
          />
        }
      />
      <ForwardSheets actions={actions} listTab={filter.tab} />
    </>
  );
}

/** Saved rules the control plane cannot read. Only deleting helps here. */
function DamagedRules({ actions }: { actions: ForwardActions }) {
  const { damaged } = useForwardRows();
  const { name } = useServers();
  const { writeReason } = useNetworkAccess();
  return damaged.map((rule) => (
    <Notice
      action={
        !rule.deleted_at && (
          <Button
            disabledReason={writeReason}
            onClick={() => void actions.removeDamaged(rule)}
            size="sm"
          >
            Delete rule
          </Button>
        )
      }
      key={rule.id}
      title={`${rule.name} on ${name(rule.client_id)} cannot be read`}
      tone="bad"
    >
      {rule.configuration_error}
    </Notice>
  ));
}

/* Actions ------------------------------------------------------------------- */

type Action = ConsoleDataGridAction<ForwardRow>;

const rulesOf = (rows: readonly ForwardRow[]) => rows.map((row) => row.rule);

function bulkActions(
  actions: ForwardActions,
  writeReason: string | null,
): Action[] {
  const action = (
    id: PortForwardBulkAction,
    label: string,
    none: string,
    extra: Partial<Action> = {},
  ): Action => {
    const count = (rows: ForwardRow[]) => eligibleFor(id, rulesOf(rows)).length;
    return {
      description: (rows) => {
        if (writeReason) return writeReason;
        const eligible = count(rows);
        if (eligible === 0) return none;
        return eligible < rows.length
          ? `Applies to ${eligible} of the ${rows.length} selected rules`
          : "";
      },
      disabled: (rows) => Boolean(writeReason) || count(rows) === 0,
      label,
      onSelect: (rows) => void actions.run(id, rulesOf(rows)),
      ...extra,
    };
  };
  return [
    action("enable", "Turn on", "Already on or being removed"),
    action("disable", "Turn off", "Already off or being removed", {
      tone: "danger",
    }),
    action("reapply", "Send again", "Being removed"),
    action("delete", "Delete", "Being removed", {
      separatorBefore: true,
      tone: "danger",
    }),
  ];
}

/** What can be done with one rule, in every list that has it. */
export function forwardRowActions(
  actions: ForwardActions,
  writeReason: string | null,
  open: (row: ForwardRow, tab: "copy" | "edit") => void,
): Action[] {
  // A rule that is being removed takes no more changes.
  const change = (
    label: string,
    run: (row: ForwardRow) => void,
    extra: Omit<Partial<Action>, "hidden"> & {
      shown?: (row: ForwardRow) => boolean;
    } = {},
  ): Action => {
    const { shown, ...rest } = extra;
    return {
      description: () => writeReason ?? "",
      disabled: () => Boolean(writeReason),
      hidden: ([row]) =>
        Boolean(row.rule.deleted_at) || (shown ? !shown(row) : false),
      label,
      onSelect: ([row]) => run(row),
      ...rest,
    };
  };
  return [
    change("Edit", (row) => open(row, "edit"), { quick: Pencil }),
    change("Duplicate", (row) => open(row, "copy"), { quick: Copy }),
    change("Turn on", (row) => void actions.run("enable", [row.rule]), {
      quick: Power,
      separatorBefore: true,
      shown: (row) => !row.rule.enabled,
    }),
    change("Turn off", (row) => void actions.run("disable", [row.rule]), {
      quick: PowerOff,
      separatorBefore: true,
      shown: (row) => row.rule.enabled,
      tone: "danger",
    }),
    change("Send again", (row) => void actions.run("reapply", [row.rule])),
    change("Delete", (row) => void actions.run("delete", [row.rule]), {
      separatorBefore: true,
      tone: "danger",
    }),
  ];
}
