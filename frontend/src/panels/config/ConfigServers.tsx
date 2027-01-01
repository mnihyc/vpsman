import { Pencil, RotateCw } from "lucide-react";
import { useEffect, useMemo } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import { NoServers } from "../../console/NoServers";
import { useNavigation, useServers } from "../../console/navigation";
import { useListMemory, useTableMemory } from "../../listMemory";
import { exactServerExpression } from "../../serverChoice";
import { serverCount } from "../../runTargets";
import type { ConfigurationSourceView, RuntimeRetryTarget } from "../../types";
import { Button, Segmented } from "../../ui/controls";
import { Notice, Status, Time } from "../../ui/display";
import { PageActions, PageSummary } from "../../ui/page";
import { hasPermission } from "../access/permissions";
import { openChangeFlow } from "./changeFlowStart";
import { ChangeLink, useMayChange } from "./mayChange";
import { behaviorLabel } from "./presetDefinitions";
import { retryTarget, syncRank, type SyncLook } from "./syncState";
import { useRetrySettings } from "./useRetrySettings";
import { useSyncLooks } from "./useSyncLooks";

type ServerRow = {
  id: string;
  job: string | null;
  retry: RuntimeRetryTarget | null;
  lastSent: string | null;
  look: SyncLook;
  name: string;
  /** Null while it is not known. */
  presets: string | null;
};

const FILTERS = {
  attention: (look: SyncLook) => look.attention,
  sending: (look: SyncLook) => look.state === "sending",
  waiting: (look: SyncLook) =>
    look.state === "offline" || look.state === "paused",
} as const;

type Filter = "all" | keyof typeof FILTERS;

const NOTHING: Record<Exclude<Filter, "all">, string> = {
  attention: "No server needs attention",
  sending: "No server is being changed",
  waiting: "Every server is connected",
};

/** Which servers run what is saved for them, and why the others do not. */
export function ConfigServers() {
  const { agents, dashboard, scope } = useConsole();
  const navigation = useNavigation();
  const { name } = useServers();
  const lookOf = useSyncLooks();
  const mayChange = useMayChange();
  const recovery = useRetrySettings();
  const canReadJobs = hasPermission(
    dashboard.operator?.scopes ?? [],
    "jobs:read",
  );
  const filter: Filter =
    navigation.route.tab && navigation.route.tab in FILTERS
      ? (navigation.route.tab as Filter)
      : "all";
  // Both lists of this area show servers: one search and one selection.
  const memory = useTableMemory("config:servers");
  const [, rememberView] = useListMemory<string | null>("config:view", null);
  useEffect(
    () => rememberView(filter === "all" ? null : filter),
    [filter, rememberView],
  );

  const listed = dashboard.fleetCoreEvidenceAvailable || agents.length > 0;
  const compared = listed && Boolean(dashboard.configurationSourcesLoadedAt);
  const rows = useMemo(() => {
    const applied = new Map(
      dashboard.runtimeConfigApplyStates.map((state) => [
        state.client_id,
        state,
      ]),
    );
    const own = ownPresets(dashboard.configurationSources);
    return scope.agents.map((agent): ServerRow => {
      const record = applied.get(agent.id);
      const look = lookOf(agent.id);
      return {
        id: agent.id,
        job:
          canReadJobs &&
          look.state === "failed" &&
          record?.pending_status === "failed"
            ? (record.pending_job_id ?? null)
            : null,
        retry: look.state === "failed" ? retryTarget(record) : null,
        lastSent: record?.applied_at ?? null,
        look,
        name: name(agent.id),
        presets: compared ? (own.get(agent.id) ?? "") : null,
      };
    });
  }, [
    compared,
    canReadJobs,
    dashboard.configurationSources,
    dashboard.runtimeConfigApplyStates,
    lookOf,
    name,
    scope.agents,
  ]);

  const count = (id: keyof typeof FILTERS) =>
    rows.filter((row) => FILTERS[id](row.look)).length;
  const attention = count("attention");
  // Nought would claim that all is well before anything has been compared.
  const known = (amount: number) => (compared ? amount : undefined);
  // An empty list says that nothing is wrong, so it has to wait for the answer.
  const unsure = filter === "attention" && !compared;
  const error =
    dashboard.configurationSourcesError ?? dashboard.runtimeConfigApplyError;

  const targets = (chosen: ServerRow[]) =>
    chosen.flatMap((row) => (row.retry ? [row.retry] : []));
  const retry = {
    label: "Retry failed",
    quick: RotateCw,
    hidden: (chosen: ServerRow[]) =>
      !recovery.canChange || !chosen.some((row) => row.retry),
    description: (chosen: ServerRow[]) =>
      recovery.unavailable(targets(chosen)) ??
      "Retry only failed applications for the saved revision",
    disabled: (chosen: ServerRow[]) =>
      Boolean(recovery.unavailable(targets(chosen))),
    onSelect: (chosen: ServerRow[]) =>
      void recovery.retry(targets(chosen), reload),
  };
  function reload() {
    void dashboard.loadConfigurationSources(true);
    void dashboard.loadRuntimeConfigApplyStates();
  }

  return (
    <>
      <PageSummary>
        {rows.length > 0 &&
          (compared
            ? comparisonSummary(rows)
            : !error && "Comparing the servers with what is saved")}
      </PageSummary>
      <PageActions>
        <ChangeLink subpage="bulk_patch" variant="primary" view="Config">
          Change settings
        </ChangeLink>
      </PageActions>
      {error && (
        <div className="pageNotice">
          <Notice
            action={
              <Button
                busy={dashboard.configurationSourcesLoading}
                onClick={reload}
                size="sm"
              >
                Try again
              </Button>
            }
            title={
              compared
                ? "Could not refresh. You see the last known state."
                : "The state of the servers cannot be checked"
            }
            tone={compared ? "warn" : "bad"}
          >
            {error}
          </Notice>
        </div>
      )}
      <ConsoleDataGrid
        {...memory}
        actions={
          mayChange
            ? [
                {
                  label: "Change settings",
                  onSelect: (chosen) =>
                    openChangeFlow(
                      navigation,
                      exactServerExpression(chosen.map((row) => row.id)),
                    ),
                },
                retry,
              ]
            : []
        }
        columns={COLUMNS}
        defaultSorting={[{ desc: false, id: "state" }]}
        empty={
          <NoServers
            filtered={
              filter === "all"
                ? null
                : {
                    onShowAll: () => navigation.setTab(null, { fresh: true }),
                    title: unsure
                      ? "The servers could not be compared"
                      : NOTHING[filter],
                  }
            }
          />
        }
        fill
        getRowId={(row) => row.id}
        itemLabel="servers"
        loading={
          (!dashboard.fleetCoreEvidenceAvailable &&
            dashboard.apiError === null) ||
          (unsure && !error)
        }
        onOpenRow={(row) =>
          navigation.go("Config", "per_vps", { item: row.id })
        }
        rowActions={[
          {
            label: "Open settings",
            onSelect: ([row]) =>
              navigation.go("Config", "per_vps", { item: row.id }),
            quick: Pencil,
          },
          retry,
          {
            hidden: ([row]) => !row.job,
            label: "Open failed job",
            onSelect: ([row]) => row.job && navigation.openJob(row.job),
          },
          {
            label: "Open server",
            onSelect: ([row]) => navigation.openServer(row.id),
          },
        ]}
        rowHref={(row) =>
          navigation.href("Config", "per_vps", { item: row.id })
        }
        rows={
          filter === "all"
            ? rows
            : rows.filter((row) => FILTERS[filter](row.look))
        }
        storageKey="vpsman.grid.config.servers"
        title="Servers and their settings"
        toolbarActions={
          <Segmented
            label="Show"
            onChange={(next) =>
              navigation.setTab(next === "all" ? null : next, { replace: true })
            }
            options={[
              {
                count: listed ? rows.length : undefined,
                label: "All",
                value: "all",
              },
              {
                count: known(attention),
                label: "Needs attention",
                value: "attention",
              },
              {
                count: known(count("sending")),
                label: "Being applied",
                value: "sending",
              },
              {
                count: known(count("waiting")),
                label: "Not connected",
                value: "waiting",
              },
            ]}
            value={filter}
          />
        }
      />
    </>
  );
}

/** Claims that all is well only when every server was compared. */
function comparisonSummary(rows: readonly ServerRow[]): string {
  const attention = rows.filter((row) => row.look.attention).length;
  if (attention > 0) {
    return `${serverCount(attention)} ${attention === 1 ? "needs" : "need"} attention`;
  }
  const unknown = rows.filter((row) => row.look.state === "checking").length;
  return unknown > 0
    ? `The state of ${serverCount(unknown)} is not known`
    : `${serverCount(rows.length)}, none needs attention`;
}

const COLUMNS: ConsoleDataGridColumn<ServerRow>[] = [
  {
    cell: (row) => row.name,
    header: "Server",
    id: "server",
    searchValue: (row) => `${row.name} ${row.id}`,
    sortValue: (row) => row.name,
    width: "fit",
  },
  {
    cell: (row) => (
      <Status pulse={row.look.state === "sending"} tone={row.look.tone}>
        {row.look.label}
      </Status>
    ),
    header: "State",
    id: "state",
    mobileState: true,
    searchValue: (row) => row.look.label,
    sortValue: (row) => `${syncRank(row.look.state)} ${row.name}`,
    width: "fit",
  },
  {
    cell: (row) => row.look.detail ?? <span className="muted">–</span>,
    header: "Details",
    id: "detail",
    minSize: 160,
    searchValue: (row) => row.look.detail,
    size: 420,
    width: "grow",
  },
  {
    cell: (row) =>
      row.presets === "" ? <span className="muted">–</span> : row.presets,
    header: "Own presets",
    headerTitle: "Behaviors where this server does not use the default preset",
    hideBelow: 900,
    id: "presets",
    searchValue: (row) => row.presets,
    size: 200,
    width: "grow",
  },
  {
    align: "end",
    cell: (row) => <Time empty="–" value={row.lastSent} />,
    header: "Last sent",
    hideBelow: 700,
    id: "sent",
    sortValue: (row) => row.lastSent,
    width: "fit",
  },
];

/** "OSPF cost: birdc, Process list: ps" for servers with presets of their own. */
function ownPresets(
  sources: readonly ConfigurationSourceView[],
): ReadonlyMap<string, string> {
  const own = new Map<string, string[]>();
  for (const source of sources) {
    if (source.selection_origin !== "explicit_override") continue;
    const labels = own.get(source.client_id) ?? [];
    labels.push(
      `${behaviorLabel(source.behavior)}: ${source.effective_preset_name}`,
    );
    own.set(source.client_id, labels);
  }
  return new Map([...own].map(([id, labels]) => [id, labels.join(", ")]));
}
