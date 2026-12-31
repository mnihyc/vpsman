import { useEffect, useState, type ReactNode } from "react";
import { buildGroups } from "../../agentUpdates/agentBuilds";
import { backupTime, fileOf } from "../../backups/protection";
import { PendingValue } from "../../components/monitoring/VitalsCard";
import { useConsole } from "../../console/ConsoleContext";
import { RouteLink } from "../../console/navigation";
import { useServerProtection } from "../../hooks/useServerBackups";
import { updatesState } from "../../osUpdates/packagePlans";
import { useByteCountFormatter } from "../../panelDisplay";
import type { AgentView, HostPackageUpdatePlanRecord } from "../../types";
import { followInApp } from "../../ui/controls";
import { Facts, Status, Time } from "../../ui/display";
import { Section } from "../../ui/page";
import type { ServerTabs } from "./serverTabs";

/** What has to be looked after now and then: backups, packages, the agent. */
export function Upkeep({
  server,
  tabs,
}: {
  server: AgentView;
  tabs: ServerTabs;
}) {
  const { permissions } = useConsole();
  return (
    <Section title="Backups and updates">
      <Facts
        items={[
          permissions.readBackups && {
            label: "Backup",
            value: <BackupState serverId={server.id} tabs={tabs} />,
          },
          permissions.readJobDetails && {
            label: "OS updates",
            value: <PackageState serverId={server.id} />,
          },
          { label: "Agent", value: <AgentBuild server={server} /> },
        ]}
      />
    </Section>
  );
}

function BackupState({
  serverId,
  tabs,
}: {
  serverId: string;
  tabs: ServerTabs;
}) {
  const bytes = useByteCountFormatter();
  const { error, protection, records } = useServerProtection(serverId);
  const link = (children: ReactNode) => (
    <a
      href={tabs.href("backups")}
      onClick={(event) => followInApp(event, () => tabs.open("backups"))}
    >
      {children}
    </a>
  );
  if (!protection) {
    return error ? link("Could not be loaded") : <PendingValue />;
  }
  const { lastGood } = protection;
  const file =
    lastGood &&
    fileOf(
      lastGood,
      new Map(records.artifacts.map((artifact) => [artifact.id, artifact])),
    );
  return (
    <span className="srvFact">
      {link(
        protection.code === "protected" ? (
          "Protected"
        ) : protection.code === "none" ? (
          // Nobody planned one either, so nothing went wrong.
          "None yet"
        ) : (
          <Status tone={protection.tone}>{protection.label}</Status>
        ),
      )}
      {lastGood && (
        <span className="muted">
          newest <Time value={backupTime(lastGood)} />
          {file && `, ${bytes(file.size_bytes)}`}
        </span>
      )}
    </span>
  );
}

/** The last list the package manager reported. Nothing is checked from here. */
function PackageState({ serverId }: { serverId: string }) {
  const { loadHostPackageUpdatePlan } = useConsole().dashboard;
  const [plan, setPlan] = useState<HostPackageUpdatePlanRecord | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    loadHostPackageUpdatePlan(serverId)
      .then((next) => {
        if (current) setPlan(next);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [loadHostPackageUpdatePlan, serverId]);
  if (!plan && !failed) return <PendingValue />;
  const state = plan && updatesState(plan);
  return (
    <span className="srvFact">
      <RouteLink item={serverId} subpage="os_updates" view="Automation">
        {!state ? (
          "Could not be loaded"
        ) : state.tone ? (
          <Status detail={state.detail} tone={state.tone}>
            {state.label}
          </Status>
        ) : (
          state.label
        )}
      </RouteLink>
      {plan?.observed_at && (
        <span className="muted">
          checked <Time value={plan.observed_at} />
        </span>
      )}
    </span>
  );
}

function AgentBuild({ server }: { server: AgentView }) {
  const { agents } = useConsole();
  const groups = buildGroups(agents);
  const own = groups.find((group) =>
    group.servers.some(({ id }) => id === server.id),
  );
  const newest = groups.find((group) => group.newest);
  return (
    <span className="srvFact">
      <RouteLink subpage="agent_updates" view="Automation">
        {own?.name ?? "Not reported"}
      </RouteLink>
      {own?.name && newest && !own.newest && (
        <span className="muted">others run {newest.name}</span>
      )}
    </span>
  );
}
