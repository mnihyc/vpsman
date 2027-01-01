import { Pencil } from "lucide-react";
import { useMemo, useState } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { LoadProblem } from "../../components/LoadProblem";
import { TrafficReadProblem } from "./TrafficCalculation";
import { useTrafficTime } from "../../servers/useTrafficTime";
import { useConsole } from "../../console/ConsoleContext";
import { NoServers } from "../../console/NoServers";
import { useNavigation, useServers } from "../../console/navigation";
import { useDiscard } from "../../hooks/useDiscard";
import { useAskedChoice, useTableMemory } from "../../listMemory";
import { useByteCountFormatter } from "../../panelDisplay";
import { serverCount } from "../../runTargets";
import { exactServerExpression } from "../../serverChoice";
import { serverTraffic, type ServerTraffic } from "../../servers/serverTraffic";
import { Button, Segmented } from "../../ui/controls";
import {
  MeterCell,
  Notice,
  quotaTone,
  Status,
  Time,
} from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { PageActions, PageSummary } from "../../ui/page";
import { ChangeLink, NO_CHANGE, useMayChange } from "./mayChange";
import { ServerTrafficForm, unsavedTraffic } from "./ServerTraffic";
import { FootProvider } from "./ReviewFoot";
import { renewalDate } from "./factParts";
import { factsByServer, type ServerFacts } from "./trafficFacts";
import { factText, trafficLook, trafficNeedsFixing } from "./trafficLook";
import { TrafficManyForm } from "./TrafficManyForm";
import { useServerFacts } from "./useServerFacts";

type TrafficRow = {
  facts: ServerFacts;
  id: string;
  name: string;
  traffic: ServerTraffic;
  renewal: string | null;
};

const FILTERS = {
  empty: (row: TrafficRow) => row.traffic.state === "not_set_up",
  fix: (row: TrafficRow) => trafficNeedsFixing(row.traffic),
} as const;

type Filter = "all" | keyof typeof FILTERS;

const NOTHING: Record<Exclude<Filter, "all">, string> = {
  empty: "Every server is set up",
  fix: "No server needs fixing",
};

/**
 * What follows in the address is a server, or a filter such as
 * "#/config/traffic/fix" as long as no server has that very id.
 */
function readAddress(
  item: string | null,
  isServer: (id: string) => boolean,
): { filter: Filter; serverId: string | null } {
  return item && item in FILTERS && !isServer(item)
    ? { filter: item as Filter, serverId: null }
    : { filter: "all", serverId: item };
}

/** Plans, quotas and use of every server, one line each. */
export function TrafficPage() {
  const { agents, dashboard, scope } = useConsole();
  const { go, href, leave, openServer, route } = useNavigation();
  const { byId, name } = useServers();
  const bytes = useByteCountFormatter();
  const mayChange = useMayChange();
  const [several, setSeveral] = useState<string[] | null>(null);
  // Whoever looked for a server under Servers finds it here as well.
  const memory = useTableMemory("config:servers");
  const address = readAddress(route.item, (id) => byId.has(id));
  // An open server takes the place of the filter in the address, not on screen.
  const filter = useAskedChoice<Filter>(
    "traffic:view",
    address.serverId ? undefined : address.filter,
    "all",
  );

  const now = useTrafficTime({ records: dashboard.trafficAccounting });
  const rows = useMemo(() => {
    const facts = factsByServer(dashboard.vpsRuleValues);
    const traffic = new Map(
      dashboard.trafficAccounting.map((row) => [row.client_id, row]),
    );
    return scope.agents.map(
      (agent): TrafficRow => ({
        facts: facts.get(agent.id) ?? {},
        id: agent.id,
        name: name(agent.id),
        renewal: renewalDate(
          facts.get(agent.id)?.["billing.price"]?.value_raw ?? null,
          facts.get(agent.id)?.["billing.cycle"]?.value_raw ?? "",
        ),
        traffic: serverTraffic(traffic.get(agent.id), now),
      }),
    );
  }, [
    dashboard.trafficAccounting,
    dashboard.vpsRuleValues,
    name,
    now,
    scope.agents,
  ]);
  const columns = useMemo(() => trafficColumns(bytes), [bytes]);
  const fix = rows.filter(FILTERS.fix).length;
  const listed = dashboard.fleetCoreEvidenceAvailable || agents.length > 0;
  const readings = dashboard.fleetListReads["traffic accounting"];
  const settings = dashboard.fleetListReads["VPS rules"];
  // Traffic is not followed while a server is suspended, so nothing is missing.
  const missing = rows.filter(
    ({ id, traffic }) =>
      (traffic.state === "unknown" || traffic.state === "period_ended") &&
      byId.get(id)?.status !== "suspended",
  ).length;
  // A clean bill requires every server in scope and a successful current read.
  const counted =
    dashboard.fleetCoreEvidenceAvailable &&
    readings?.error === null &&
    missing === 0;
  const known = (amount: number) => (counted ? amount : undefined);

  return (
    <>
      <PageSummary>
        {rows.length > 0 &&
          [
            fix > 0 &&
              `${serverCount(fix)} ${fix === 1 ? "needs" : "need"} fixing`,
            missing > 0 &&
              readings?.error === null &&
              `Traffic is unknown for ${serverCount(missing)}`,
            counted && !fix && "Kept here only. Nothing is sent to servers",
          ]
            .filter(Boolean)
            .join(" · ")}
      </PageSummary>
      <PageActions>
        <ChangeLink
          subpage="bulk_patch"
          tab="traffic"
          variant="primary"
          view="Config"
        >
          Change several servers
        </ChangeLink>
      </PageActions>
      {!address.serverId && <TrafficReadProblem />}
      <LoadProblem
        what="traffic and billing settings"
        available={!!settings?.known}
        error={settings?.error ?? null}
        onRetry={() => dashboard.loadFleet(true)}
      />
      {!dashboard.vpsRuleEvidenceAvailable &&
        !settings?.error &&
        rows.length > 0 && (
          <div className="pageNotice">
            <Notice title="Prices and quotas are not loaded yet" tone="warn">
              Missing values may still exist. They appear as soon as the control
              plane answers.
            </Notice>
          </div>
        )}
      <ConsoleDataGrid
        {...memory}
        actions={
          mayChange
            ? [
                {
                  label: "Change values",
                  onSelect: (chosen) =>
                    chosen.length === 1
                      ? go("Config", "rules", { item: chosen[0].id })
                      : setSeveral(chosen.map((row) => row.id)),
                },
              ]
            : []
        }
        columns={columns}
        defaultColumnVisibility={{ interfaces: false, rate: false }}
        defaultSorting={[{ desc: false, id: "state" }]}
        empty={
          <NoServers
            filtered={
              filter === "all"
                ? null
                : {
                    onShowAll: () => go("Config", "rules", { fresh: true }),
                    title: counted
                      ? NOTHING[filter]
                      : "Some traffic readings are unavailable",
                  }
            }
          />
        }
        fill
        getRowId={(row) => row.id}
        itemLabel="servers"
        loading={
          !dashboard.fleetCoreEvidenceAvailable && dashboard.apiError === null
        }
        onOpenRow={(row) => go("Config", "rules", { item: row.id })}
        rowActions={[
          {
            label: mayChange ? "Change values" : "Show values",
            onSelect: ([row]) => go("Config", "rules", { item: row.id }),
            quick: mayChange ? Pencil : undefined,
          },
          { label: "Open server", onSelect: ([row]) => openServer(row.id) },
        ]}
        rowHref={(row) => href("Config", "rules", { item: row.id })}
        rows={filter === "all" ? rows : rows.filter(FILTERS[filter])}
        storageKey="vpsman.grid.config.traffic"
        title="Traffic & billing"
        toolbarActions={
          <Segmented
            label="Show"
            onChange={(next) =>
              go("Config", "rules", {
                item: next === "all" ? null : next,
                replace: true,
              })
            }
            options={[
              {
                count: listed ? rows.length : undefined,
                label: "All",
                value: "all",
              },
              { count: known(fix), label: "Needs fixing", value: "fix" },
              {
                count: known(rows.filter(FILTERS.empty).length),
                label: "Not set up",
                value: "empty",
              },
            ]}
            value={filter}
          />
        }
      />
      {address.serverId && (
        <ServerTrafficSheet
          clientId={address.serverId}
          key={address.serverId}
          onClose={() =>
            leave("Config", "rules", { item: filter === "all" ? null : filter })
          }
        />
      )}
      {several && (
        <SeveralServersSheet
          clientIds={several}
          onClose={() => setSeveral(null)}
        />
      )}
    </>
  );
}

function SeveralServersSheet({
  clientIds,
  onClose,
}: {
  clientIds: readonly string[];
  onClose: () => void;
}) {
  const [foot, setFoot] = useState<HTMLElement | null>(null);
  const [draft, setDraft] = useState(false);
  const discard = useDiscard({
    dirty: draft,
    title: "Discard these values?",
    unsaved: "The new traffic & billing values are not saved.",
  });
  const close = () => void discard(onClose);

  return (
    <Sheet
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <div className="cfgSheetFoot" ref={setFoot} />
        </>
      }
      keepOnOutsideClick
      onClose={close}
      open
      size="lg"
      title={`Traffic & billing of ${serverCount(clientIds.length)}`}
    >
      <FootProvider value={foot}>
        <div className="cfgStep">
          <TrafficManyForm
            expression={exactServerExpression([...clientIds])}
            onDraft={setDraft}
            onSaved={onClose}
            servers={clientIds.length}
            serversReady={() => true}
          />
        </div>
      </FootProvider>
    </Sheet>
  );
}

function ServerTrafficSheet({
  clientId,
  onClose,
}: {
  clientId: string;
  onClose: () => void;
}) {
  const { dashboard } = useConsole();
  const { byId, name } = useServers();
  const mayChange = useMayChange();
  const form = useServerFacts(clientId);
  const gone = dashboard.fleetCoreEvidenceAvailable && !byId.has(clientId);
  const changed = lastChanged(form.saved);
  const discard = useDiscard({
    dirty: form.changed,
    title: "Discard these values?",
    unsaved: unsavedTraffic(name(clientId)),
  });
  const close = () => void discard(onClose);
  return (
    <Sheet
      closeDisabled={form.saving}
      description={
        changed && (
          <>
            Changed <Time value={changed} />
          </>
        )
      }
      footer={
        <>
          <Button disabled={form.saving} onClick={close}>
            {mayChange ? "Cancel" : "Close"}
          </Button>
          <Button
            busy={form.saving}
            disabledReason={
              !mayChange
                ? NO_CHANGE
                : form.changed
                  ? null
                  : "Nothing has changed"
            }
            onClick={() => {
              void form.save().then((saved) => saved && onClose());
            }}
            variant="primary"
          >
            Save changes
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={close}
      open
      size="xl"
      title={gone ? "This server is gone" : name(clientId)}
    >
      <ServerTrafficForm clientId={clientId} form={form} />
    </Sheet>
  );
}

function trafficColumns(
  bytes: (value: number | null | undefined) => string,
): ConsoleDataGridColumn<TrafficRow>[] {
  const fact = (
    id: string,
    header: string,
    key: keyof ServerFacts,
    extra: Partial<ConsoleDataGridColumn<TrafficRow>> = {},
  ): ConsoleDataGridColumn<TrafficRow> => ({
    cell: ({ facts: { [key]: saved } }) =>
      saved ? factText(key, saved.value_raw) : <span className="muted">–</span>,
    header,
    id,
    searchValue: (row) => row.facts[key]?.value_raw,
    width: "fit",
    ...extra,
  });
  return [
    {
      cell: (row) => row.name,
      header: "Server",
      id: "server",
      searchValue: (row) => `${row.name} ${row.id}`,
      sortValue: (row) => row.name,
      width: "fit",
    },
    {
      cell: (row) => {
        const look = trafficLook(row.traffic);
        return (
          <Status detail={row.traffic.problem ?? undefined} tone={look.tone}>
            {look.label}
          </Status>
        );
      },
      header: "Traffic",
      id: "state",
      mobileState: true,
      searchValue: (row) =>
        `${trafficLook(row.traffic).label} ${row.traffic.problem ?? ""}`,
      sortValue: (row) => `${stateRank(row.traffic)} ${row.name}`,
      width: "fit",
    },
    {
      align: "end",
      cell: (row) => <UsedCell bytes={bytes} traffic={row.traffic} />,
      header: "Used",
      id: "used",
      sortValue: (row) => row.traffic.percent ?? -1,
      width: "fit",
    },
    fact("quota", "Quota", "traffic.quota.total", {
      align: "end",
      hideBelow: 668,
      mobileValue: true,
      cell: (row) => quotaText(row, bytes) ?? <span className="muted">–</span>,
      searchValue: (row) =>
        [quotaText(row, bytes), row.facts["traffic.quota.total"]?.value_raw]
          .filter(Boolean)
          .join(" "),
      sortValue: (row) => row.traffic.quotaBytes,
    }),
    fact("resets", "Resets on", "traffic.reset_day", { hideBelow: 760 }),
    fact("product", "Product", "product.name", {
      hideBelow: 700,
      width: "grow",
    }),
    fact("price", "Price", "billing.price", { align: "end", hideBelow: 860 }),
    fact("renews", "Next renewal (UTC)", "billing.cycle", {
      hideBelow: 960,
      cell: (row) => row.renewal ?? <span className="muted">–</span>,
      sortValue: (row) => row.renewal,
      searchValue: (row) =>
        [row.renewal, row.facts["billing.cycle"]?.value_raw]
          .filter(Boolean)
          .join(" "),
    }),
    fact("speed", "Port speed", "network.port_speed", {
      align: "end",
      hideBelow: 1120,
    }),
    fact("counted", "Counted interfaces", "traffic.selectors", {
      hideBelow: 1300,
    }),
    fact("interfaces", "Interfaces to use", "network.interfaces"),
    fact("rate", "Interfaces for live speed", "network.rate.interfaces"),
    fact("rx", "Receive quota", "traffic.quota.rx", {
      align: "end",
      hideBelow: 1500,
    }),
    fact("tx", "Send quota", "traffic.quota.tx", {
      align: "end",
      hideBelow: 1500,
    }),
    {
      align: "end",
      cell: (row) => <Time empty="–" value={lastChanged(row.facts)} />,
      header: "Changed",
      hideBelow: 1400,
      id: "updated",
      sortValue: (row) => lastChanged(row.facts),
      width: "fit",
    },
  ];
}

function UsedCell({
  bytes,
  traffic,
}: {
  bytes: (value: number | null | undefined) => string;
  traffic: ServerTraffic;
}) {
  if (traffic.usedBytes === null) return <span className="muted">–</span>;
  if (traffic.percent === null) return <>{bytes(traffic.usedBytes)}</>;
  return (
    <MeterCell
      label="Share of the quota"
      text={bytes(traffic.usedBytes)}
      tone={quotaTone(traffic.percent)}
      value={traffic.percent}
    />
  );
}

function quotaText(
  { facts, traffic }: TrafficRow,
  bytes: (n: number) => string,
): string | null {
  // The numerator in the adjacent meter belongs to this exact limit.
  if (traffic.quotaBytes !== null || traffic.unlimited) {
    const limit =
      traffic.quotaBytes === null ? "Unlimited" : bytes(traffic.quotaBytes);
    return traffic.direction === "RX"
      ? `${limit} received`
      : traffic.direction === "TX"
        ? `${limit} sent`
        : limit;
  }
  const total = facts["traffic.quota.total"]?.value_raw;
  if (total) return factText("traffic.quota.total", total);
  const received = facts["traffic.quota.rx"]?.value_raw;
  const sent = facts["traffic.quota.tx"]?.value_raw;
  const parts = [
    received &&
      received !== "-1" &&
      `${factText("traffic.quota.rx", received)} received`,
    sent && sent !== "-1" && `${factText("traffic.quota.tx", sent)} sent`,
  ].filter(Boolean);
  if (parts.length > 0) return parts.join(", ");
  return (received ?? sent) ? "Unlimited" : null;
}

function stateRank(traffic: ServerTraffic): number {
  if (traffic.over) return 0;
  if (trafficNeedsFixing(traffic)) return 1;
  return traffic.state === "counting" ? 2 : 3;
}

function lastChanged(facts: ServerFacts): string | null {
  return Object.values(facts).reduce<string | null>(
    (latest, row) =>
      latest === null || row.updated_at > latest ? row.updated_at : latest,
    null,
  );
}
