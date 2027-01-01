import { RefreshCw } from "lucide-react";
import { useState } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import { JobLink, ServerLink, useServers } from "../../console/navigation";
import { useHistoryEntryState } from "../../historyEntryState";
import type {
  GatewayOutputIssue as Issue,
  SystemDashboardGatewayEventsRecord,
} from "../../types";
import { Button, Checkbox, IconButton, Segmented } from "../../ui/controls";
import { CopyValue, Empty, Status, Time, type Tone } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { hasPermission } from "../access/permissions";

type Filter = "all" | "waiting" | "lost" | "recovered";
type Row = Issue & { server: string; key: string };

const GROUPS: ReadonlyArray<{ label: string; value: Filter }> = [
  { label: "All", value: "all" },
  { label: "Waiting", value: "waiting" },
  { label: "Lost", value: "lost" },
  { label: "Recovered", value: "recovered" },
];

const OUTCOMES: Record<
  Issue["outcome"],
  { title: string; tone: Tone; group: Filter }
> = {
  retrying: { title: "Retrying", tone: "warn", group: "waiting" },
  replaying: { title: "Replaying", tone: "info", group: "waiting" },
  recovered: { title: "Recovered", tone: "ok", group: "recovered" },
  refused: { title: "Refused", tone: "bad", group: "lost" },
  dropped: { title: "Dropped", tone: "bad", group: "lost" },
  expired: { title: "Expired", tone: "bad", group: "lost" },
};
const CAUSES: Record<Issue["cause"], string> = {
  connection: "No API response",
  api_response: "API request failed",
  session_ended: "Agent connection ended",
  invalid: "Invalid result",
  too_large: "Output too large",
  job_missing: "No such job for this server",
  target_inactive: "Job already over on this server",
  conflict: "Output conflicts with an earlier event",
  global_queue_full: "Gateway queue full",
  target_queue_full: "Server queue full",
  expired: "Delivery time limit reached",
  replay_failed: "Could not store the event for replay",
};

function nextAction(row: Issue): string {
  switch (row.outcome) {
    case "retrying":
      return "The gateway retries in order. Check the API connection if the delay grows.";
    case "replaying":
      return "The gateway is resending a retained copy.";
    case "recovered":
      return "Accepted after another attempt.";
  }
  switch (row.cause) {
    case "too_large":
      return "Check the output limit before requesting another result.";
    case "target_inactive":
      return "Check the job deadline and cancellation history.";
    case "job_missing":
      return "Check retention and the server identity.";
    case "conflict":
      return "Compare it with the output kept for the job.";
    case "invalid":
      return "Check agent and server versions and inspect the job.";
    case "global_queue_full":
    case "target_queue_full":
      return "Check queue capacity and verify the server state.";
    case "replay_failed":
      return "Check the event buffer of the gateway and its free disk space.";
    default:
      return "Check the actual server state before repeating work.";
  }
}
function source(row: Issue) {
  return (
    (row.kind === "command" ? "Command" : "Terminal") +
    (row.sequence === null ? "" : " · #" + row.sequence)
  );
}
function cause(row: Issue) {
  return (
    (CAUSES[row.cause] ?? "Unknown error") +
    (row.http_status ? " · HTTP " + row.http_status : "")
  );
}

const columns: ConsoleDataGridColumn<Row>[] = [
  {
    id: "server",
    header: "Server",
    size: 175,
    mobilePrimary: true,
    cell: (row) => <ServerLink id={row.client_id} />,
    searchValue: (row) => row.server + " " + row.client_id,
    sortValue: (row) => row.server,
    width: "fit",
  },
  {
    id: "status",
    header: "Delivery",
    mobileState: true,
    cell: (row) => (
      <Status tone={OUTCOMES[row.outcome]?.tone ?? "off"}>
        {OUTCOMES[row.outcome]?.title ?? "Unknown"}
      </Status>
    ),
    searchValue: (row) => row.outcome,
    sortValue: (row) => row.outcome,
    width: "fit",
  },
  {
    id: "event",
    header: "Output",
    cell: (row) => (
      <div className="setDeliveryEvent">
        {source(row)}
        {row.job_id &&
          (row.job_available ? (
            <JobLink id={row.job_id}>Open job {row.job_id.slice(0, 8)}</JobLink>
          ) : (
            <CopyValue label="unavailable job ID" value={row.job_id}>
              {row.job_id.slice(0, 8)}
            </CopyValue>
          ))}
      </div>
    ),
    searchValue: (row) => source(row) + " " + (row.job_id ?? ""),
    width: "fit",
  },
  {
    id: "cause",
    header: "Last failure",
    cell: (row) => (
      <>
        {cause(row)}
        <span className="setDeliveryHint">{nextAction(row)}</span>
      </>
    ),
    searchValue: (row) => cause(row) + " " + nextAction(row),
    width: "grow",
    minSize: 190,
  },
  {
    id: "attempts",
    header: "Failures",
    cell: (row) => row.failed_attempts,
    align: "end",
    sortValue: (row) => row.failed_attempts,
    width: "fit",
  },
  {
    id: "updated",
    header: "Updated",
    cell: (row) => (
      <Time value={new Date(row.updated_unix * 1000).toISOString()} />
    ),
    sortValue: (row) => row.updated_unix,
    width: "fit",
  },
  {
    id: "queued",
    header: "Queued",
    hideBelow: 960,
    cell: (row) => (
      <Time value={new Date(row.queued_unix * 1000).toISOString()} />
    ),
    sortValue: (row) => row.queued_unix,
    width: "fit",
  },
];

/** Counters beside the chart cover the selected range. Individual incidents
 * come from the gateway's current, bounded window and survive no restart. */
export function GatewayDelivery({
  events,
}: {
  events: SystemDashboardGatewayEventsRecord;
}) {
  const { dashboard, scope } = useConsole();
  const { name } = useServers();
  const [open, setOpen] = useHistoryEntryState("health.delivery.open", false);
  const [filter, setFilter] = useHistoryEntryState<Filter>(
    "health.delivery.filter",
    "all",
  );
  const [limit, setLimit] = useState(true);
  const history = events.output_history;
  if (!hasPermission(dashboard.operator?.scopes ?? [], "jobs:read"))
    return null;
  if (!history)
    return events.status === "unavailable" ? null : (
      <span className="muted">Recent output details were not reported.</span>
    );
  const servers =
    limit && scope.active
      ? new Set(scope.agents.map((agent) => agent.id))
      : null;
  const rows = history.issues.flatMap((entry, index): Row[] =>
    !servers || servers.has(entry.client_id)
      ? [
          {
            ...entry,
            server: name(entry.client_id),
            key: [
              entry.client_id,
              entry.job_id,
              entry.sequence,
              entry.queued_unix,
              index,
            ].join(":"),
          },
        ]
      : [],
  );
  const inGroup = (group: Filter) =>
    group === "all"
      ? rows
      : rows.filter((row) => OUTCOMES[row.outcome]?.group === group);
  return (
    <div>
      <Button onClick={() => setOpen(true)} size="sm">
        Output delivery · {history.issues.length} recent{" "}
        {history.issues.length === 1 ? "issue" : "issues"}
      </Button>
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        size="xl"
        title="Output delivery"
        actions={
          <IconButton
            busy={dashboard.systemDashboardLoading}
            icon={RefreshCw}
            label="Refresh"
            onClick={() => void dashboard.loadSystemDashboard()}
          />
        }
        description={`Up to ${history.capacity} recent issues since gateway startup, independent of the chart range. Recovery confirms delivery only.`}
      >
        <div className="setDelivery">
          {scope.active && (
            <Checkbox
              label="Only servers in the fleet filter"
              checked={limit}
              onChange={setLimit}
            />
          )}
          <Segmented
            label="Output delivery status"
            value={filter}
            onChange={setFilter}
            options={GROUPS.map((group) => ({
              ...group,
              count: inGroup(group.value).length,
            }))}
          />
          <ConsoleDataGrid
            columns={columns}
            getRowId={(row) => row.key}
            rows={inGroup(filter)}
            title="Delivery issues"
            itemLabel="events"
            empty={
              <Empty
                title={
                  filter === "all"
                    ? "No recent issues here"
                    : "No events in this state"
                }
              />
            }
            storageKey="vpsman.grid.health.output"
            searchPlaceholder="Find server, job or error"
          />
        </div>
      </Sheet>
    </div>
  );
}
