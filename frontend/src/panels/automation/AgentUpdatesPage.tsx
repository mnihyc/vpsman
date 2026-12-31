import { ChevronDown, Plus } from "lucide-react";
import { useMemo } from "react";
import { agentDisplayState, type ServerState } from "../../agentDisplayState";
import {
  buildGroups,
  buildLabel,
  buildOf,
  buildSummary,
  rollBackRun,
  updateAgentsRun,
} from "../../agentUpdates/agentBuilds";
import { registrationRule } from "../../agentUpdates/releaseDraft";
import { useAgentUpdate } from "../../agentUpdates/useAgentUpdate";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useRecordById } from "../../hooks/useRecordById";
import { useConsole } from "../../console/ConsoleContext";
import { NoServers } from "../../console/NoServers";
import { useNavigation, useServers } from "../../console/navigation";
import { agentMay, serverCount } from "../../runTargets";
import { formatByteCount } from "../../telemetryMetrics";
import type { AgentUpdateReleaseRecord, AgentView } from "../../types";
import {
  Button,
  ButtonGroup,
  IconButton,
  Menu,
  Segmented,
} from "../../ui/controls";
import { Empty, LoadingRows, Notice, Status, Time } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { PageActions, PageSummary } from "../../ui/page";
import "../../ui/pages/automation.css";
import { LoadProblem } from "../../components/LoadProblem";
import { RecentRuns } from "./RecentRuns";
import { RegisterRelease } from "./RegisterRelease";
import { ReleaseSheet } from "./ReleaseSheet";

const NO_RUN = "Your account may not run jobs";

/** Which agent versions are running, and the builds that are registered. */
export function AgentUpdatesPage() {
  const { route } = useNavigation();
  return route.tab === null || route.tab === "jobs" ? (
    <AgentBuilds />
  ) : (
    <Releases />
  );
}

function ViewSwitch({ value }: { value: "releases" | "servers" }) {
  const { setTab } = useNavigation();
  return (
    <Segmented
      label="Show"
      onChange={(next) => setTab(next === "servers" ? null : next)}
      options={[
        { label: "Servers", value: "servers" },
        { label: "Registered builds", value: "releases" },
      ]}
      value={value}
    />
  );
}

/* Servers by version ----------------------------------------------------------- */

function AgentBuilds() {
  const { dashboard, openRun, permissions, scope } = useConsole();
  const { openServer, route, serverHref, setTab } = useNavigation();
  const { name } = useServers();
  const { updateAgents, dialog } = useAgentUpdate();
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
      ? "Register a build with a rollback file under Registered builds."
      : null;
  const actions: ConsoleDataGridAction<AgentView>[] = [
    {
      description: () => (permissions.runJobs ? "" : NO_RUN),
      disabled: () => !permissions.runJobs,
      label: "Update agents",
      onSelect: updateAgents,
    },
    {
      description: () => rollbackReason ?? "Puts the previous build back",
      disabled: () => !!rollbackReason,
      label: "Roll back agents",
      onSelect: (chosen) => openRun(rollBackRun(chosen, pinned)),
    },
  ];
  const rowActions = actions.map((action) => ({
    ...action,
    hidden: (chosen: AgentView[]) => chosen.length !== 1,
    label:
      action.label === "Update agents" ? "Update agent" : "Roll back agent",
  }));

  function renderActions(matching: AgentView[], selected: AgentView[]) {
    const chosen = selected.length ? selected : matching;
    const all =
      !selected.length &&
      !scope.active &&
      matching.length === scope.agents.length;
    const targets = all ? undefined : chosen.map((server) => server.id);
    const reason = !permissions.runJobs
      ? NO_RUN
      : !chosen.length && "No matching servers";
    return (
      <>
        <PageActions>
          <Button onClick={() => setTab("jobs")}>Recent updates</Button>
          <ButtonGroup label="Agent updates">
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
            <Menu
              label="More update options"
              items={[
                {
                  label: "Update options",
                  description: `Change the source, restart or order on ${serverCount(chosen.length)}`,
                  disabledReason: reason || null,
                  onSelect: () => openRun(updateAgentsRun(chosen)),
                },
                {
                  label: "Choose servers in Run",
                  description: "Start with a different selection or expression",
                  disabledReason: permissions.runJobs ? null : NO_RUN,
                  onSelect: () => updateAgents([]),
                },
              ]}
              trigger={
                <IconButton
                  icon={ChevronDown}
                  label="More update options"
                  variant="primary"
                />
              }
            />
          </ButtonGroup>
        </PageActions>
        <Sheet
          onClose={() => setTab(null)}
          open={route.tab === "jobs"}
          title={
            all
              ? "Recent updates"
              : `Recent updates on ${serverCount(chosen.length)}`
          }
        >
          <RecentRuns
            empty={
              all
                ? "No agent update jobs yet."
                : "No updates on these servers yet."
            }
            query="type in [agent_update, agent_update_activate, agent_update_check, agent_update_rollback, scheduled_agent_update, scheduled_agent_update_activate, scheduled_agent_update_check, scheduled_agent_update_rollback]"
            showType
            targetClientIds={targets}
          />
        </Sheet>
      </>
    );
  }

  return (
    <>
      {dialog}
      <PageSummary>{buildSummary(groups)}</PageSummary>
      <ConsoleDataGrid
        actions={actions.map((action) => ({
          ...action,
          hidden: (servers) => servers.length === 1,
        }))}
        columns={serverColumns(name, (server) => groupOf.get(server.id)?.name)}
        defaultSorting={[{ desc: false, id: "server" }]}
        empty={<NoServers />}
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
        renderMatchingActions={renderActions}
        rowActions={rowActions}
        rowHref={(server) => serverHref(server.id)}
        rows={groups.flatMap((group) => group.servers)}
        searchPlaceholder="Filter by server or version"
        storageKey="vpsman.automation.agentBuilds"
        title="Agent versions"
        toolbarActions={<ViewSwitch value="servers" />}
      />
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
      cell: (server) => <Connection state={agentDisplayState(server)} />,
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
      id: "self",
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

function Releases() {
  const { dashboard, permissions } = useConsole();
  const { href, go, route, setTab } = useNavigation();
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
  const open = (release: AgentUpdateReleaseRecord | null) =>
    go("Automation", "agent_updates", {
      force: true,
      tab: release?.id ?? "releases",
    });
  if (dashboard.operator && !permissions.readReleases) {
    return (
      <>
        {permissions.manageReleases && <PageActions>{register}</PageActions>}
        <div className="toolbar">
          <ViewSwitch value="releases" />
        </div>
        <Empty title="Your account may not read registered builds">
          You can still enter a known hash in Run.
        </Empty>
        {permissions.manageReleases && registering && (
          <RegisterRelease onClose={() => open(null)} />
        )}
      </>
    );
  }
  return (
    <>
      <PageSummary>
        {[
          releases.length > 0 &&
            `${releases.length} registered ${releases.length === 1 ? "build" : "builds"}`,
          rule,
        ]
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
          columns={RELEASE_COLUMNS}
          defaultColumnVisibility={{ hash: false }}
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
          onOpenRow={open}
          rowHref={(release) =>
            href("Automation", "agent_updates", { tab: release.id })
          }
          rows={releases}
          searchPlaceholder="Filter by version, channel or SHA-256"
          storageKey="vpsman.automation.agentUpdateReleases"
          title="Registered builds"
          toolbarActions={<ViewSwitch value="releases" />}
        />
      </LoadProblem>
      {remote.loading && (
        <LoadingRows label="Loading the registered build" rows={2} />
      )}
      {remote.error && (
        <Notice
          tone="bad"
          action={<Button onClick={remote.retry}>Retry</Button>}
        >
          {remote.error}
        </Notice>
      )}
      <ReleaseSheet onClose={() => open(null)} release={opened} />
      {registering && <RegisterRelease onClose={() => open(null)} />}
    </>
  );
}

const RELEASE_COLUMNS: ConsoleDataGridColumn<AgentUpdateReleaseRecord>[] = [
  {
    cell: (release) => `${release.name} ${release.version}`,
    header: "Build",
    id: "release",
    sortValue: (release) => `${release.name} ${release.version}`,
    width: "fit",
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
    header: "Has a roll-back file",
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
    id: "hash",
    searchValue: (release) => release.artifact_sha256_hex,
    sortValue: (release) => release.artifact_sha256_hex,
    width: "grow",
  },
];
