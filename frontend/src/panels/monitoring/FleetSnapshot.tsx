import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { useHistoryEntryState } from "../../historyEntryState";
import { JobTable } from "../jobs/JobTable";
import { Disclosure } from "../../ui/page";
import type { ChartRange } from "../../components/charts/range";
import {
  overviewGroupName,
  overviewPath,
  selectedScope,
  type OverviewScope,
} from "../../monitoring/fleetOverview";
import { useFleetOverview } from "../../monitoring/useFleetOverview";
import type { GroupBy } from "../../monitoring/ranking";
import type {
  DashboardOverviewRecord,
  DashboardGroupBy,
  DashboardResourceMetric,
} from "../../types";
import { saveBlob } from "../../saveBlob";
import { ServerNames } from "../../servers/ServerNames";
import { attentionRows, type ServerRow } from "../../servers/serverRow";
import {
  Button,
  Field,
  IconButton,
  SearchInput,
  Segmented,
  Select,
} from "../../ui/controls";
import {
  Empty,
  Facts,
  LoadingRows,
  Notice,
  Status,
  Time,
} from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { formatFullTime } from "../../utils";
import { ServerLink, useServers } from "../../console/navigation";

const GROUPS: Record<DashboardGroupBy, string> = {
  providers: "Provider",
  countries: "Country",
  tags: "Tag",
  status: "Status",
  clients: "Server",
  labels: "All tags",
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
  scope: baseScope,
  rows,
  pinnedIds,
  leftOut,
  expression,
  known,
  metric,
  range,
  maxPoints,
  onGroup,
  onClose,
}: {
  groupBy: string;
  scope: OverviewScope | null;
  /** The servers that match the fleet filter. */
  rows: readonly ServerRow[];
  pinnedIds: readonly string[];
  leftOut: (id: string) => boolean;
  expression: string;
  known: boolean;
  metric: DashboardResourceMetric;
  range: ChartRange;
  maxPoints: number;
  onGroup: (group: string) => void;
  onClose: () => void;
}) {
  const [basis, setBasis] = useHistoryEntryState<
    "pins" | "matches" | "eligible"
  >("snapshot.basis", pinnedIds.length ? "pins" : "matches");
  const [view, setView] = useHistoryEntryState<"summary" | "jobs" | "running">(
    "snapshot.view",
    "summary",
  );
  const ids = new Set(rows.map((row) => row.id));
  const pins = pinnedIds.filter((id) => ids.has(id));
  const eligible = [...ids].filter((id) => !leftOut(id));
  const current =
    basis === "pins"
      ? selectedScope(pins)
      : basis === "eligible"
        ? selectedScope(eligible)
        : baseScope;
  // A chart can refresh its list while the operator is inspecting jobs.
  // Never replace a reviewed set in the middle of the investigation.
  const [roster, setRoster] = useHistoryEntryState<{
    basis: typeof basis;
    scope: OverviewScope | null;
    expression: string;
  } | null>("snapshot.roster", null);
  const scope =
    roster?.basis === basis && roster.expression === expression
      ? roster.scope
      : current;
  const changed = JSON.stringify(scope) !== JSON.stringify(current);
  useEffect(() => {
    if (
      known &&
      (!roster || roster.basis !== basis || roster.expression !== expression)
    ) {
      setRoster({ basis, scope: current, expression });
    }
  }, [known, roster, basis, current, expression, setRoster]);
  const valid = Object.prototype.hasOwnProperty.call(GROUPS, groupBy);
  const { entry, refresh, busy } = useFleetOverview(
    known && scope && valid
      ? overviewPath({
          groupBy: groupBy as DashboardGroupBy,
          allGroups: true,
          scope,
          metric,
          range,
          maxPoints,
        })
      : null,
    null,
    scope?.kind === "clients" ? scope.ids : undefined,
  );
  const snapshot =
    entry.stale || !known || !scope || !valid ? null : entry.view;
  const canSearch = Boolean(snapshot?.scope.client_ids?.length);
  const searching = view !== "summary" && canSearch;
  return (
    <Sheet
      title="Fleet snapshot"
      open
      onClose={onClose}
      size={searching ? "xl" : "lg"}
      actions={
        <>
          <IconButton
            busy={busy}
            disabled={!known || (!scope && !changed) || !valid}
            icon={RefreshCw}
            label="Refresh"
            onClick={() => {
              if (changed) setRoster({ basis, scope: current, expression });
              else refresh();
            }}
          />
          <Button
            disabled={!snapshot}
            onClick={() => {
              if (!snapshot) return;
              saveBlob(
                new Blob(
                  [
                    JSON.stringify(
                      {
                        ...snapshot,
                        selection: { basis, expression: expression || null },
                        exported_at: new Date().toISOString(),
                      },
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
        <div className="snapshotChoices">
          <Field
            label="Servers to include"
            hint={
              basis === "eligible"
                ? "Applies chart exclusions before counting."
                : basis === "matches" && eligible.length < rows.length
                  ? "Includes servers hidden from charts."
                  : undefined
            }
          >
            <Select
              value={basis}
              onChange={(event) => setBasis(event.target.value as typeof basis)}
              options={[
                {
                  label: `${expression ? "Matching servers" : "All servers"} (${rows.length})`,
                  value: "matches",
                },
                ...(pinnedIds.length || basis === "pins"
                  ? [
                      {
                        label: `Pinned servers (${pins.length})`,
                        value: "pins",
                      },
                    ]
                  : []),
                ...(eligible.length < rows.length || basis === "eligible"
                  ? [
                      {
                        label: `After chart exclusions (${eligible.length})`,
                        value: "eligible",
                      },
                    ]
                  : []),
              ]}
            />
          </Field>
          {!searching && (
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
          )}
        </div>
        {changed && (
          <Notice tone="warn">
            The matching servers changed. Refresh to use the current membership.
          </Notice>
        )}
        {known && basis === "pins" && pins.length !== pinnedIds.length && (
          <Notice tone="warn">
            {pinnedIds.length - pins.length} pinned outside the current list.
            Only matching servers are included.
          </Notice>
        )}
        {!scope ? (
          known ? (
            <Notice tone="warn">
              No servers match. Change the selection or the fleet filter.
            </Notice>
          ) : (
            <LoadingRows label="Loading servers" />
          )
        ) : !valid ? (
          <Notice tone="warn">Choose a grouping for this snapshot.</Notice>
        ) : entry.error ? (
          <Notice tone="bad">
            {entry.error}{" "}
            {snapshot ? "The last successful snapshot is shown." : ""}
          </Notice>
        ) : (
          !snapshot && <LoadingRows label="Loading fleet snapshot" />
        )}
        {snapshot && (
          <>
            {canSearch && (
              <Segmented
                label="Snapshot evidence"
                value={view}
                onChange={setView}
                options={[
                  { label: "Summary", value: "summary" },
                  { label: "Jobs in range", value: "jobs" },
                  { label: "Running now", value: "running" },
                ]}
              />
            )}
            <NotCounted rows={rows} scope={snapshot.scope} />
            {searching ? (
              <SnapshotJobs snapshot={snapshot} running={view === "running"} />
            ) : (
              <SnapshotSummary
                expression={expression}
                rows={rows}
                snapshot={snapshot}
              />
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}

/** Servers that were asked for and that no number of the snapshot covers. */
function NotCounted({
  rows,
  scope,
}: {
  rows: readonly ServerRow[];
  scope: DashboardOverviewRecord["scope"];
}) {
  const { byId } = useServers();
  // The answer names the missing ones only where servers were named.
  const missing =
    scope.kind === "clients"
      ? (scope.missing_client_ids ?? [])
      : rows.flatMap((row) => (row.state.key === "suspended" ? [row.id] : []));
  const suspended = missing.filter((id) => byId.has(id));
  const gone = missing.filter((id) => !byId.has(id));
  return (
    <>
      {suspended.length > 0 && (
        <Notice
          title={`${suspended.length} suspended ${suspended.length === 1 ? "server is" : "servers are"} left out`}
        >
          Nothing is measured while a server is suspended:{" "}
          <ServerNames ids={suspended} />
        </Notice>
      )}
      {gone.length > 0 && (
        <Notice
          title={`${gone.length} deleted ${gone.length === 1 ? "server is" : "servers are"} left out`}
        >
          <ServerNames ids={gone} />
        </Notice>
      )}
    </>
  );
}

function SnapshotSummary({
  expression,
  rows,
  snapshot,
}: {
  expression: string;
  rows: readonly ServerRow[];
  snapshot: DashboardOverviewRecord;
}) {
  const { operations: ops, scope, summary } = snapshot;
  const counted = new Set(scope.client_ids);
  const attention = attentionRows(rows.filter((row) => counted.has(row.id)));
  return (
    <>
      <Facts
        items={[
          {
            label: "Scope",
            value:
              scope.kind === "all"
                ? "All servers"
                : scope.kind === "tag"
                  ? `With the tag ${scope.value}`
                  : "Selected servers",
          },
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
            value: `${summary.online} of ${summary.total} online · ${summary.offline} offline · ${summary.stale} not responding${summary.revoked ? ` · ${summary.revoked} with access revoked` : ""}`,
          },
          {
            label: "Open alerts triggered by range end",
            value: count(ops.active_alerts, ops.alerts_truncated),
          },
          {
            label: "Running now",
            value: count(ops.running_jobs, ops.running_jobs_truncated),
          },
          {
            label: "Backups in range",
            value: backupText(ops, ops.backups_truncated),
          },
        ]}
      />
      {(ops.alerts_truncated ||
        ops.running_jobs_truncated ||
        ops.backups_truncated ||
        snapshot.groups_truncated) && (
        <Notice tone="warn">
          Partial results for{" "}
          {[
            ops.alerts_truncated && "alerts",
            ops.running_jobs_truncated && "running jobs",
            ops.backups_truncated && "backups",
            snapshot.groups_truncated && "groups",
          ]
            .filter(Boolean)
            .join(", ")}
          . A + marks a lower bound.
        </Notice>
      )}
      <GroupTable snapshot={snapshot} />
      {attention.length > 0 && (
        <section>
          <h3>Needs attention now ({attention.length})</h3>
          <ul aria-label="Needs attention now" className="snapshotMembers">
            {attention.map(({ id, reasons: [first, ...others] }) => (
              <li key={id}>
                <ServerLink id={id} />
                <Status tone={first.tone}>
                  {first.text}
                  {others.length > 0 && ` and ${others.length} more`}
                </Status>
              </li>
            ))}
          </ul>
        </section>
      )}
      {ops.recent_alerts.length > 0 && (
        <section>
          <h3>
            Recent alerts
            {ops.recent_alerts.length < ops.active_alerts
              ? ` (latest ${ops.recent_alerts.length})`
              : ""}
          </h3>
          {ops.recent_alerts.map((alert) => (
            <p key={alert.id}>
              {alert.title}{" "}
              {alert.client_id && <ServerLink id={alert.client_id} />}
            </p>
          ))}
        </section>
      )}
      {scope.client_ids && (
        <ScopeMembers ids={scope.client_ids} expression={expression} />
      )}
    </>
  );
}

function count(value: number, truncated: boolean) {
  return value.toLocaleString() + (truncated ? "+" : "");
}

function backupText(
  record: Pick<
    DashboardOverviewRecord["operations"],
    "backup_completed" | "backup_pending" | "backup_failed" | "backup_canceled"
  >,
  truncated: boolean,
) {
  return [
    `${count(record.backup_completed, truncated)} completed`,
    `${count(record.backup_pending, truncated)} pending`,
    `${count(record.backup_failed, truncated)} failed`,
    record.backup_canceled != null &&
      (record.backup_canceled > 0 || truncated) &&
      `${count(record.backup_canceled, truncated)} canceled`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function ScopeMembers({
  ids,
  expression,
}: {
  ids: string[];
  expression: string;
}) {
  const [lookup, setLookup] = useState("");
  const { name } = useServers();
  const found = ids.filter((id) =>
    [id, name(id)].some((value) =>
      value.toLowerCase().includes(lookup.trim().toLowerCase()),
    ),
  );
  return (
    <Disclosure
      daily="snapshot.servers"
      label="Included servers"
      summary={ids.length.toLocaleString()}
    >
      {expression && (
        <p className="muted">
          Fleet filter <code>{expression}</code>
        </p>
      )}
      <SearchInput
        label="Find included servers"
        value={lookup}
        onChange={setLookup}
        placeholder="Name or server ID"
      />
      {found.length ? (
        <ul aria-label="Included servers" className="snapshotMembers">
          {found.map((id) => (
            <li key={id}>
              <ServerLink id={id} /> <code>{id}</code>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">No matching servers</p>
      )}
    </Disclosure>
  );
}

function GroupTable({ snapshot }: { snapshot: DashboardOverviewRecord }) {
  const date = snapshot.group_by === "date";
  const ops = snapshot.operations;
  if (!snapshot.label_clusters.length)
    return (
      <p className="muted">
        No groups in this range. Choose a different grouping to inspect these
        servers.
      </p>
    );
  return (
    <>
      {date && (
        <p className="muted">
          Dates show when backups and currently running jobs began and when
          active alerts opened.
        </p>
      )}
      {["providers", "countries", "tags", "labels"].includes(
        snapshot.group_by,
      ) && (
        <p className="muted">
          A server may have several matching tags or none. Each group counts a
          job once.
        </p>
      )}
      <div
        className="snapshotTable"
        role="region"
        aria-label="Snapshot groups"
        tabIndex={0}
      >
        <table aria-label="Group health">
          <thead>
            <tr>
              <th scope="col">{date ? "Period beginning" : "Group"}</th>
              <th scope="col">{date ? "Network samples" : "Online"}</th>
              <th scope="col">Alerts</th>
              <th scope="col">Running jobs</th>
              {date && <th scope="col">Backups</th>}
            </tr>
          </thead>
          <tbody>
            {snapshot.label_clusters.map((group) => {
              const activity = group.period_activity;
              return (
                <tr key={group.kind + "/" + group.label + "/" + group.query}>
                  <th scope="row">
                    {date ? (
                      formatFullTime(group.label)
                    ) : group.kind === "client" && group.query ? (
                      <ServerLink id={group.query.slice("id:".length)} />
                    ) : (
                      overviewGroupName(group, snapshot.group_by)
                    )}
                  </th>
                  <td>
                    {date
                      ? (activity?.network_samples.toLocaleString() ?? "–")
                      : `${group.online} / ${group.total}`}
                  </td>
                  <td>{count(group.warnings, ops.alerts_truncated)}</td>
                  <td>
                    {count(group.running_jobs, ops.running_jobs_truncated)}
                  </td>
                  {date && (
                    <td>
                      {activity
                        ? backupText(activity, ops.backups_truncated)
                        : "–"}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function SnapshotJobs({
  snapshot,
  running,
}: {
  snapshot: DashboardOverviewRecord;
  running: boolean;
}) {
  const { start_at, end_at } = snapshot.time_range;
  const ids = snapshot.scope.client_ids ?? [];
  const filter = running
    ? "status in [queued, running]"
    : `created_at >= "${start_at}" && created_at <= "${end_at}"`;
  return (
    <>
      <p>
        {running
          ? "Queued or running now"
          : `Created from ${formatFullTime(start_at)} to ${formatFullTime(end_at)}`}{" "}
        on any of {ids.length} servers. Includes background steps and jobs that
        also targeted other servers.
      </p>
      <div className="snapshotJobs">
        <JobTable
          condition={filter}
          targetClientIds={ids}
          everyStep
          empty={
            <Empty
              title={
                running
                  ? "No matching jobs are running"
                  : "No jobs in this period"
              }
            />
          }
          title="Snapshot jobs"
          storageKey="vpsman.grid.snapshot.jobs"
        />
      </div>
    </>
  );
}
