import { useConsole } from "../../../console/ConsoleContext";
import { JobLink, RouteLink, useServers } from "../../../console/navigation";
import { Button } from "../../../ui/controls";
import { Notice, Status } from "../../../ui/display";
import { Disclosure } from "../../../ui/page";
import { hasPermission } from "../../access/permissions";
import { useApplyProgress } from "../../config/useApplyProgress";
import { confirmationJob } from "../../config/syncState";
import { plural } from "../networkText";
import type { AdapterRollout } from "./AdapterEditor";

/** A successful save schedules reconciliation. Only the server's report
 * for that revision can establish that the settings have been applied. */
export function RolloutNotice({
  onDismiss,
  rollout,
}: {
  onDismiss: () => void;
  rollout: AdapterRollout;
}) {
  const { dashboard } = useConsole();
  const { name } = useServers();
  const { looks } = useApplyProgress(rollout);
  const mayRead = hasPermission(
    dashboard.operator?.scopes ?? [],
    "config:read",
  );
  const canReadJobs = hasPermission(
    dashboard.operator?.scopes ?? [],
    "jobs:read",
  );
  const current = new Map(
    dashboard.runtimeConfigApplyStates.map((row) => [row.client_id, row]),
  );
  const outcomes = new Map(
    rollout.outcomes.map((outcome) => [outcome.client_id, outcome]),
  );
  const rows = rollout.clientIds.map((id) => {
    const saved = outcomes.get(id);
    const report = mayRead ? current.get(id) : undefined;
    const look = looks.get(id)!;
    const waiting =
      saved?.status === "queued" &&
      (!mayRead ||
        !saved.desired_revision ||
        (look.state === "sending" &&
          report?.reconciled_revision !== saved.desired_revision));
    return { id, saved, look, waiting, job: confirmationJob(saved, report) };
  });
  const needs = rows.filter((row) => !row.waiting && row.look.attention);
  const applied = rows.filter(
    (row) => !row.waiting && row.look.state === "synced",
  ).length;
  const count = rows.length;
  const unreadable = mayRead && dashboard.runtimeConfigApplyError;
  const title =
    applied === count
      ? `Settings confirmed on ${plural(count, "server")}`
      : needs.length
        ? `${plural(needs.length, "server")} ${needs.length === 1 ? "needs" : "need"} attention`
        : `Queued for ${plural(count, "server")} · ${applied} confirmed`;
  const entries = (
    <ul className="netAffected" aria-label="Adapter application by server">
      {rows.map(({ id, saved, waiting, job, look }) => (
        <li key={id}>
          <div className="btnRow">
            {mayRead ? (
              <RouteLink view="Config" subpage="per_vps" item={id}>
                {name(id)}
              </RouteLink>
            ) : (
              <strong>{name(id)}</strong>
            )}
            {waiting ? (
              <Status tone="info">Queued</Status>
            ) : (
              <Status tone={look.tone}>{look.label}</Status>
            )}
            {saved?.desired_revision && (
              <span className="muted">Revision {saved.desired_revision}</span>
            )}
            {canReadJobs && job && <JobLink id={job}>Open job</JobLink>}
          </div>
          {!waiting && look.detail && <span>{look.detail}</span>}
          {waiting && !job && mayRead && (
            <span>
              {saved?.desired_revision
                ? "Waiting for the control plane to assign the work."
                : "No revision was returned. Check the current server settings."}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
  return (
    <Notice
      onDismiss={onDismiss}
      title={`${rollout.adapterName} · ${title}`}
      tone={
        needs.length || unreadable ? "warn" : applied === count ? "ok" : "info"
      }
    >
      {mayRead ? (
        <div className="btnRow">
          <Button
            size="sm"
            onClick={() => void dashboard.loadRuntimeConfigApplyStates()}
          >
            Check application
          </Button>
          {unreadable && (
            <span>Application reports could not be refreshed.</span>
          )}
        </div>
      ) : (
        <span>Application reports need permission to read configuration.</span>
      )}
      {count > 3 ? (
        <Disclosure
          daily="adapter.rollout"
          label="Server results"
          summary={`${count} servers`}
          needed={needs.length}
        >
          {entries}
        </Disclosure>
      ) : (
        entries
      )}
    </Notice>
  );
}
