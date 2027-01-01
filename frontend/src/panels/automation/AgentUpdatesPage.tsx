import {
  ArrowLeftRight,
  CircleArrowUp,
  Download,
  History,
  Plus,
  SlidersHorizontal,
  Undo2,
} from "lucide-react";
import { useMemo } from "react";
import {
  agentDisplayState,
  lastContactAt,
  type ServerState,
} from "../../agentDisplayState";
import {
  buildGroups,
  buildLabel,
  buildOf,
  buildSummary,
  downloadBuildRun,
  rollBackRun,
  switchBuildRun,
  updateAgentsRun,
} from "../../agentUpdates/agentBuilds";
import { registrationRule } from "../../agentUpdates/releaseDraft";
import { useAgentUpdate } from "../../agentUpdates/useAgentUpdate";
import {
  ConsoleDataGrid,
  searchRows,
  type ConsoleDataGridAction,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useMediaQuery } from "../../components/dataGrid/gridState";
import { useRecordById } from "../../hooks/useRecordById";
import { useSettled } from "../../hooks/useSettled";
import { useConsole } from "../../console/ConsoleContext";
import { NoServers } from "../../console/NoServers";
import { useNavigation, useServers } from "../../console/navigation";
import { useListMemory, useTableMemory } from "../../listMemory";
import { agentMay, serverCount } from "../../runTargets";
import { formatByteCount } from "../../telemetryMetrics";
import type { AgentUpdateReleaseRecord, AgentView } from "../../types";
import { Button, ToolbarSelect } from "../../ui/controls";
import {
  Empty,
  LoadingRows,
  Notice,
  Status,
  Time,
  TwoLines,
} from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { PageActions, PageSummary } from "../../ui/page";
import "../../ui/pages/automation.css";
import { LoadProblem } from "../../components/LoadProblem";
import { RecentRuns } from "./RecentRuns";
import { RegisterRelease } from "./RegisterRelease";
import { ReleaseSheet } from "./ReleaseSheet";

const NO_RUN = "Your account may not run jobs";
const NO_ROLLBACK = "No roll-back file is registered for this build";

const UPDATE_JOBS =
  "type in [agent_update, agent_update_activate, agent_update_check, agent_update_rollback, scheduled_agent_update, scheduled_agent_update_activate, scheduled_agent_update_check, scheduled_agent_update_rollback]";

/** Which agent versions are running, and on its own page what is registered. */
export function AgentUpdatesPage() {
  const { route } = useNavigation();
  return route.tab === null || route.tab === "jobs" ? (
    <AgentBuilds />
  ) : (
    <Releases />
  );
}

/* Servers by version ----------------------------------------------------------- */

type Only = "" | "older" | "silent" | "stuck";

function AgentBuilds() {
  const { dashboard, openRun, permissions, scope } = useConsole();
  const { leave, openServer, route, serverHref, setTab } = useNavigation();
  const { name } = useServers();
  const { updateAgents, dialog } = useAgentUpdate();
  const table = useTableMemory("agents");
  const [only, setOnly] = useListMemory<Only>("agents:only", "");
  /** The recent updates stand beside the servers when there is room. */
  const wide = useMediaQuery("(min-width: 1400px)");
  const groups = useMemo(() => buildGroups(scope.agents), [scope.agents]);
  const groupOf = useMemo(
    () =>
      new Map(
        groups.flatMap((group) =>
          group.servers.map((server) => [server.id, group] as const),
        ),
      ),
    [groups],
  );
  // A release's position in the registry says nothing about which
  // binary a server kept. Only prefill an unambiguous required hash.
  const rollbacks = new Set(
    dashboard.agentUpdateReleases.flatMap((release) =>
      release.rollback_artifact_sha256_hex
        ? [release.rollback_artifact_sha256_hex]
        : [],
    ),
  );
  const pinned =
    dashboard.registeredUpdatesRequired &&
    rollbacks.size === 1 &&
    dashboard.agentUpdateReleasesKnown
      ? [...rollbacks][0]
      : null;
  const rollbackReason = !permissions.runJobs
    ? NO_RUN
    : dashboard.registeredUpdatesRequired &&
        !rollbacks.size &&
        dashboard.agentUpdateReleasesKnown
      ? "Register a build with a rollback file under Agent builds."
      : null;
  const isOnly = (server: AgentView, value: Only) => {
    const group = groupOf.get(server.id);
    switch (value) {
      case "older":
        return group !== undefined && group.name !== null && !group.newest;
      case "silent":
        return group?.name === null;
      case "stuck":
        return !agentMay(server, "update-agent");
      default:
        return true;
    }
  };
  const servers = groups.flatMap((group) => group.servers);
  const countOf = (value: Only) =>
    servers.filter((server) => isOnly(server, value)).length;
  const actions: ConsoleDataGridAction<AgentView>[] = [
    {
      description: () => (permissions.runJobs ? "" : NO_RUN),
      disabled: () => !permissions.runJobs,
      label: "Update agents",
      onSelect: updateAgents,
      quick: CircleArrowUp,
      sameAs: "Update agent",
    },
    {
      description: () => rollbackReason ?? "Puts the previous build back",
      disabled: () => !!rollbackReason,
      label: "Roll back agents",
      onSelect: (chosen) => openRun(rollBackRun(chosen, pinned)),
      sameAs: "Roll back agent",
    },
  ];
  const rowActions = actions.map((action) => ({
    ...action,
    label: action.sameAs ?? action.label,
  }));

  function renderActions(matching: AgentView[], selected: AgentView[]) {
    const chosen = selected.length ? selected : matching;
    const reason = !permissions.runJobs
      ? NO_RUN
      : !chosen.length && "No matching servers";
    return (
      <PageActions>
        {!wide && (
          <Button icon={History} iconOnPhone onClick={() => setTab("jobs")}>
            Recent updates
          </Button>
        )}
        <Button
          disabledReason={reason}
          icon={SlidersHorizontal}
          iconOnPhone
          onClick={() => openRun(updateAgentsRun(chosen))}
          tooltip={`Change the source, restart or order on ${serverCount(chosen.length)}`}
        >
          Update options
        </Button>
        <Button
          disabledReason={reason}
          onClick={() => updateAgents(chosen)}
          tooltip={
            !selected.length && "Review every match, including other pages"
          }
          variant="primary"
        >
          {selected.length
            ? "Update selected"
            : `Update agents (${chosen.length} ${chosen.length === 1 ? "match" : "matches"})`}
        </Button>
      </PageActions>
    );
  }

  const columns = useMemo(
    () => serverColumns(name, (server) => groupOf.get(server.id)?.name),
    [groupOf, name],
  );
  const listed = servers.filter((server) => isOnly(server, only));
  // The jobs of the ticked servers, or of all that are listed.
  const found = searchRows(listed, columns, table.search);
  const shown = found.error ? listed : found.items;
  const chosen = table.selectedIds.length
    ? table.selectedIds
    : shown.length > 0 && (scope.active || shown.length < servers.length)
      ? shown.map((server) => server.id)
      : undefined;
  const about = useSettled(chosen, chosen?.join("\n") ?? "all");
  const recentTitle = about
    ? `Recent updates on ${serverCount(about.length)}`
    : "Recent updates";
  const recent = (
    <RecentRuns
      empty={
        about ? "No updates on these servers yet." : "No agent update jobs yet."
      }
      query={UPDATE_JOBS}
      showType
      targetClientIds={about}
    />
  );
  return (
    <>
      {dialog}
      <PageSummary>
        {[
          buildSummary(groups),
          dashboard.registeredUpdatesRequired &&
            dashboard.agentUpdateReleasesKnown &&
            `${registeredText(dashboard.agentUpdateReleases.length)}, nothing else can be installed`,
        ]
          .filter(Boolean)
          .join(". ")}
      </PageSummary>
      <div className="autoBeside">
        <ConsoleDataGrid
          {...table}
          actions={actions}
          columns={columns}
          defaultSorting={[{ desc: false, id: "server" }]}
          empty={
            only ? (
              <Empty
                actions={
                  <Button onClick={() => setTab(null, { fresh: true })}>
                    Show all servers
                  </Button>
                }
                title="No server matches this filter"
              />
            ) : (
              <NoServers />
            )
          }
          fill
          getRowId={(server) => server.id}
          groupBy={
            groups.length > 1
              ? (server) => {
                  const group = groupOf.get(server.id);
                  return group
                    ? {
                        id: group.name ?? "",
                        label: buildLabel(group),
                        order: groups.indexOf(group),
                      }
                    : null;
                }
              : undefined
          }
          itemLabel="servers"
          loading={!dashboard.fleetCoreEvidenceAvailable}
          onOpenRow={(server) => openServer(server.id)}
          pageResetKey={only}
          renderMatchingActions={renderActions}
          rowActions={rowActions}
          rowHref={(server) => serverHref(server.id)}
          rows={listed}
          searchPlaceholder="Filter by server or version"
          storageKey="vpsman.automation.agentBuilds"
          title="Agent versions"
          toolbarActions={
            <ToolbarSelect
              idle=""
              label="Only"
              onChange={setOnly}
              options={[
                { count: servers.length, label: "All servers", value: "" },
                {
                  count: countOf("older"),
                  label: "Older versions",
                  value: "older",
                },
                {
                  count: countOf("silent"),
                  label: "Version not reported",
                  value: "silent",
                },
                {
                  count: countOf("stuck"),
                  label: "Cannot update itself",
                  value: "stuck",
                },
              ]}
              value={only}
            />
          }
        />
        {wide && (
          <section aria-label={recentTitle} className="autoAside">
            <h2>{recentTitle}</h2>
            {recent}
          </section>
        )}
      </div>
      <Sheet
        onClose={() => leave("Automation", "agent_updates")}
        open={!wide && route.tab === "jobs"}
        title={recentTitle}
      >
        {recent}
      </Sheet>
    </>
  );
}

function serverColumns(
  name: (clientId: string) => string,
  version: (server: AgentView) => string | null | undefined,
): ConsoleDataGridColumn<AgentView>[] {
  return [
    {
      cell: (server) => name(server.id),
      header: "Server",
      id: "server",
      searchValue: (server) =>
        `${name(server.id)} ${server.id} ${server.tags.join(" ")}`,
      sortValue: (server) => name(server.id).toLowerCase(),
      width: "fit",
    },
    {
      cell: (server) =>
        version(server) ?? <span className="muted">Not reported</span>,
      header: "Version",
      id: "version",
      searchValue: (server) => buildOf(server) || "not reported",
      sortValue: buildOf,
      width: "fit",
    },
    {
      cell: (server) => {
        const state = agentDisplayState(server);
        const contact = lastContactAt(server);
        return (
          <TwoLines
            below={
              state.key !== "online" &&
              contact && (
                <>
                  last seen <Time value={contact} />
                </>
              )
            }
          >
            <Connection state={state} />
          </TwoLines>
        );
      },
      header: "Connection",
      id: "connection",
      mobileState: true,
      sortValue: (server) => agentDisplayState(server).label,
      width: "fit",
    },
    {
      cell: (server) =>
        agentMay(server, "update-agent") ? (
          <span className="muted">Yes</span>
        ) : (
          <Status detail={server.capabilities.unprivileged_hint} tone="warn">
            No, it runs without root
          </Status>
        ),
      header: "Can update itself",
      hideBelow: 668,
      id: "self",
      mobileValue: true,
      searchValue: (server) =>
        agentMay(server, "update-agent") ? "" : "runs without root",
      sortValue: (server) => Number(agentMay(server, "update-agent")),
      width: "grow",
    },
  ];
}

function Connection({ state }: { state: ServerState }) {
  if (state.key === "online") return <>Online</>;
  return (
    <Status detail={state.detail} tone={state.tone}>
      {state.label}
    </Status>
  );
}

/* Registered builds -------------------------------------------------------------- */

function registeredText(count: number): string {
  return `${count} registered ${count === 1 ? "build" : "builds"}`;
}

function Releases() {
  const { dashboard, openRun, permissions } = useConsole();
  const table = useTableMemory("agent-builds");
  const { href, leave, route, setTab } = useNavigation();
  const { agentUpdateReleases: releases } = dashboard;
  const registering = route.tab === "new";
  const listed = releases.find((release) => release.id === route.tab);
  const remote = useRecordById<AgentUpdateReleaseRecord>(
    "/api/v1/agent-update-releases",
    !permissions.readReleases ||
      listed ||
      registering ||
      route.tab === "releases"
      ? null
      : route.tab,
  );
  const opened = listed ?? remote.value;
  const rule = registrationRule(
    dashboard.registeredUpdatesRequired,
    dashboard.suiteConfigError,
  );
  const register = (
    <Button
      disabledReason={
        !permissions.manageReleases && "Your account may not register builds"
      }
      icon={Plus}
      onClick={() => setTab("new")}
      variant="primary"
    >
      Register build
    </Button>
  );
  const close = () => leave("Automation", "agent_updates", { tab: "releases" });
  const denied = permissions.runJobs ? null : NO_RUN;
  const buildActions: ConsoleDataGridAction<AgentUpdateReleaseRecord>[] = [
    {
      description: () => denied ?? "",
      disabled: () => denied !== null,
      label: "Download to servers",
      onSelect: ([release]) => openRun(downloadBuildRun(release)),
      quick: Download,
    },
    {
      description: () => denied ?? "",
      disabled: () => denied !== null,
      label: "Switch servers to it",
      onSelect: ([release]) => openRun(switchBuildRun(release)),
      quick: ArrowLeftRight,
    },
    {
      description: ([release]) =>
        denied ?? (release.rollback_artifact_sha256_hex ? "" : NO_ROLLBACK),
      disabled: ([release]) =>
        denied !== null || !release.rollback_artifact_sha256_hex,
      label: "Roll servers back from it",
      onSelect: ([release]) =>
        openRun(rollBackRun([], release.rollback_artifact_sha256_hex)),
      quick: Undo2,
    },
  ];
  if (dashboard.operator && !permissions.readReleases) {
    return (
      <>
        {permissions.manageReleases && <PageActions>{register}</PageActions>}
        <Empty title="Your account may not read registered builds">
          You can still enter a known hash in Run.
        </Empty>
        {permissions.manageReleases && registering && (
          <RegisterRelease onClose={close} />
        )}
      </>
    );
  }
  return (
    <>
      <PageSummary>
        {[releases.length > 0 && registeredText(releases.length), rule]
          .filter(Boolean)
          .join(". ")}
      </PageSummary>
      <PageActions>{register}</PageActions>
      <LoadProblem
        available={releases.length > 0}
        error={dashboard.jobsError}
        onRetry={dashboard.loadAgentUpdateReleases}
        what="registered builds"
      >
        <ConsoleDataGrid
          {...table}
          columns={RELEASE_COLUMNS}
          defaultSorting={[{ desc: true, id: "created" }]}
          empty={
            <Empty actions={register} title="No registered builds">
              Servers find new releases by themselves. Register a build to pin
              exactly which file they may install.
            </Empty>
          }
          fill
          getRowId={(release) => release.id}
          itemLabel="builds"
          loading={
            releases.length === 0 &&
            !dashboard.agentUpdateReleasesKnown &&
            !dashboard.jobsError
          }
          onOpenRow={(release) => setTab(release.id)}
          rowActions={buildActions}
          selectable={false}
          rowHref={(release) =>
            href("Automation", "agent_updates", { tab: release.id })
          }
          rows={releases}
          searchPlaceholder="Filter by version, channel or SHA-256"
          storageKey="vpsman.automation.agentUpdateReleases"
          title="Registered builds"
        />
      </LoadProblem>
      {remote.loading && (
        <LoadingRows label="Loading the registered build" rows={2} />
      )}
      {remote.error && (
        <Notice
          tone="bad"
          action={<Button onClick={remote.retry}>Try again</Button>}
        >
          {remote.error}
        </Notice>
      )}
      <ReleaseSheet onClose={close} release={opened} />
      {registering && <RegisterRelease onClose={close} />}
    </>
  );
}

const RELEASE_COLUMNS: ConsoleDataGridColumn<AgentUpdateReleaseRecord>[] = [
  {
    cell: (release) => (
      <TwoLines below={release.notes}>
        {release.name} {release.version}
      </TwoLines>
    ),
    header: "Build",
    id: "release",
    minSize: 180,
    searchValue: (release) =>
      `${release.name} ${release.version} ${release.notes ?? ""}`,
    size: 220,
    sortValue: (release) => `${release.name} ${release.version}`,
    width: "grow",
  },
  {
    cell: (release) => release.channel,
    header: "Channel",
    id: "channel",
    sortValue: (release) => release.channel,
    width: "fit",
  },
  {
    cell: (release) =>
      release.rollback_artifact_sha256_hex ? (
        "Yes"
      ) : (
        <span className="muted">No</span>
      ),
    header: "Roll back",
    headerTitle: "Whether a roll-back file is registered with it",
    id: "rollback",
    searchValue: (release) => release.rollback_artifact_sha256_hex ?? "",
    sortValue: (release) =>
      Number(Boolean(release.rollback_artifact_sha256_hex)),
    width: "fit",
  },
  {
    align: "end",
    cell: (release) =>
      release.size_bytes === null ? (
        <span className="muted">–</span>
      ) : (
        formatByteCount(release.size_bytes)
      ),
    header: "Size",
    id: "size",
    sortValue: (release) => release.size_bytes ?? -1,
    width: "fit",
  },
  {
    cell: (release) => <Time value={release.created_at} />,
    header: "Registered",
    id: "created",
    sortValue: (release) => Date.parse(release.created_at),
    width: "fit",
  },
  {
    cell: (release) => <code>{release.artifact_sha256_hex}</code>,
    header: "SHA-256",
    hideBelow: 1040,
    id: "hash",
    minSize: 140,
    size: 480,
    searchValue: (release) => release.artifact_sha256_hex,
    sortValue: (release) => release.artifact_sha256_hex,
    width: "grow",
  },
];
