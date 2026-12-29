import type { ChartRange } from "../../components/charts/range";
import {
  overviewPath,
  type OverviewScope,
} from "../../monitoring/fleetOverview";
import { useFleetOverview } from "../../monitoring/useFleetOverview";
import type { GroupBy } from "../../monitoring/ranking";
import type { DashboardGroupBy, DashboardResourceMetric } from "../../types";
import { saveBlob } from "../../saveBlob";
import { Button, Field, Select } from "../../ui/controls";
import { Facts, LoadingRows, Notice, Time } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { formatFullTime } from "../../utils";
import { ServerLink } from "../../console/navigation";

const GROUPS: Record<DashboardGroupBy, string> = {
  providers: "Provider",
  countries: "Country",
  tags: "Tag",
  status: "Status",
  clients: "Server",
  labels: "Labels",
  date: "Date",
};
export function snapshotGroup(group: GroupBy): DashboardGroupBy {
  return group === "country"
    ? "countries"
    : group === "tag"
      ? "tags"
      : group === "status"
        ? "status"
        : "providers";
}

/** Fetch only while open. All displayed counts and the export come from one
 * response. Never fall back to an unscoped request for a complex filter. */
export function FleetSnapshot({
  groupBy,
  scope,
  metric,
  range,
  maxPoints,
  onGroup,
  onClose,
}: {
  groupBy: string;
  scope: OverviewScope | null;
  metric: DashboardResourceMetric;
  range: ChartRange;
  maxPoints: number;
  onGroup: (group: string) => void;
  onClose: () => void;
}) {
  const valid = Object.prototype.hasOwnProperty.call(GROUPS, groupBy);
  const { entry, refresh, busy } = useFleetOverview(
    scope && valid
      ? overviewPath({
          groupBy: groupBy as DashboardGroupBy,
          scope,
          metric,
          range,
          maxPoints,
        })
      : null,
    null,
  );
  const snapshot = entry.stale || !scope || !valid ? null : entry.view;
  const ops = snapshot?.operations;
  const summary = snapshot?.summary;
  const count = (value: number, truncated: boolean) =>
    value.toLocaleString() + (truncated ? "+" : "");
  return (
    <Sheet
      title="Fleet snapshot"
      open
      onClose={onClose}
      size="lg"
      actions={
        <>
          <Button busy={busy} disabled={!scope || !valid} onClick={refresh}>
            Refresh
          </Button>
          <Button
            disabled={!snapshot}
            onClick={() => {
              if (!snapshot) return;
              saveBlob(
                new Blob(
                  [
                    JSON.stringify(
                      { ...snapshot, exported_at: new Date().toISOString() },
                      null,
                      2,
                    ),
                  ],
                  { type: "application/json" },
                ),
                "vpsman-fleet-snapshot.json",
              );
            }}
          >
            Export JSON
          </Button>
        </>
      }
    >
      <div className="fleetSnapshot">
        <Field label="Group by">
          <Select
            value={groupBy}
            onChange={(event) => onGroup(event.target.value)}
            options={Object.entries(GROUPS).map(([value, label]) => ({
              value,
              label,
            }))}
          />
        </Field>
        {!scope ? (
          <Notice tone="warn">
            This filter cannot be summarized. Choose one unambiguous server or
            tag, or all servers.
          </Notice>
        ) : !valid ? (
          <Notice tone="warn">Choose a grouping for this snapshot.</Notice>
        ) : entry.error ? (
          <Notice tone="bad">{entry.error}</Notice>
        ) : (
          !snapshot && <LoadingRows label="Loading fleet snapshot" />
        )}
        {snapshot && summary && ops && (
          <>
            <Facts
              items={[
                { label: "Scope", value: snapshot.scope.label },
                {
                  label: "Range",
                  value: (
                    <>
                      {formatFullTime(snapshot.time_range.start_at)} –{" "}
                      {formatFullTime(snapshot.time_range.end_at)}
                    </>
                  ),
                },
                {
                  label: "As of",
                  value: <Time value={snapshot.generated_at} />,
                },
                {
                  label: "Servers",
                  value: `${summary.online} of ${summary.total} online · ${summary.offline} offline · ${summary.stale} stale`,
                },
                {
                  label: "Active alerts",
                  value: count(ops.active_alerts, ops.alerts_truncated),
                },
                {
                  label: "Running jobs",
                  value: count(ops.running_jobs, ops.running_jobs_truncated),
                },
                {
                  label: "Backups",
                  value: `${count(ops.backup_completed, ops.backups_truncated)} completed · ${count(ops.backup_pending, ops.backups_truncated)} pending · ${count(ops.backup_failed, ops.backups_truncated)} failed`,
                },
              ]}
            />
            <div className="snapshotTable">
              <table aria-label="Group health">
                <thead>
                  <tr>
                    <th>Group</th>
                    <th>Online</th>
                    <th>Alerts</th>
                    <th>Running jobs</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.label_clusters.map((group) => (
                    <tr key={group.kind + "/" + group.label}>
                      <th>{group.label}</th>
                      <td>
                        {group.online} / {group.total}
                      </td>
                      <td>{count(group.warnings, group.counts_truncated)}</td>
                      <td>
                        {count(group.running_jobs, group.counts_truncated)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {ops.degraded_agents.length > 0 && (
              <section>
                <h3>Servers needing attention</h3>
                {ops.degraded_agents.map((agent) => (
                  <p key={agent.client_id}>
                    <ServerLink id={agent.client_id} /> · {agent.status}
                  </p>
                ))}
              </section>
            )}
            {ops.recent_alerts.length > 0 && (
              <section>
                <h3>Recent alerts</h3>
                {ops.recent_alerts.map((alert) => (
                  <p key={alert.id}>
                    {alert.title}{" "}
                    {alert.client_id && <ServerLink id={alert.client_id} />}
                  </p>
                ))}
              </section>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}
