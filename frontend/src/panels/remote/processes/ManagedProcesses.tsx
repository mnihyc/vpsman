import { Plus, RotateCw, ScrollText, Square } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
  type ConsoleDataGridColumn,
} from "../../../components/ConsoleDataGrid";
import { useConsole } from "../../../console/ConsoleContext";
import { ServerLink, useServers } from "../../../console/navigation";
import { durationText } from "../../../jobLabels";
import { useListMemory, useTableMemory } from "../../../listMemory";
import { useByteCountFormatter } from "../../../panelDisplay";
import type { ProcessSupervisorInventoryRecord } from "../../../types";
import { Button, ToolbarSelect } from "../../../ui/controls";
import { Empty, Status, Time } from "../../../ui/display";
import { remotePermissionsOf, useServerAccess } from "../access";
import { ActionProblemNotice, ToolNotice } from "../ToolNotices";
import { useServerActions, type ServerAction } from "../useServerActions";
import { ManagedDetails } from "./ManagedDetails";
import {
  canStop,
  managedStateLook,
  managedStateNote,
  managedStateOrder,
  matchesManagedFilter,
  plausibleTime,
  processTiming,
  type ManagedFilter,
} from "./managedProcesses";
import { useManagedInventory } from "./useManagedInventory";
import { ReadStatesButton, useReadStates } from "./readStates";
import { StartProcessSheet } from "./StartProcessSheet";

type Row = ProcessSupervisorInventoryRecord;

const FILTERS: ReadonlyArray<{ label: string; value: ManagedFilter }> = [
  { label: "Any", value: "all" },
  { label: "Running", value: "running" },
  { label: "Crashed or lost", value: "attention" },
  { label: "Not running", value: "ended" },
];

const rowId = (row: Row) => `${row.client_id}:${row.name}`;

/** Programs that vpsman starts and watches, on one server or on all of them. */
export function ManagedProcesses({
  clientId,
  toolbar,
}: {
  /** Null shows every server in the current scope. */
  clientId: string | null;
  toolbar?: ReactNode;
}) {
  const { dashboard, permissions, scope } = useConsole();
  const { name } = useServers();
  const formatBytes = useByteCountFormatter();
  const {
    load,
    rows,
    observedAt,
    allChecked,
    loading,
    unavailable,
    error: loadError,
  } = useManagedInventory(clientId);
  const [filter, setFilter] = useListMemory<ManagedFilter>(
    "managed:state",
    "all",
  );
  // A name looked for among all processes is the same one here.
  const { onSearchChange, search } = useTableMemory("processes");
  const listed = rows.filter((row) => matchesManagedFilter(row, filter));
  const [starting, setStarting] = useState(false);
  const reading = useReadStates(clientId, load);
  const { clearProblem, problem, running, start } = useServerActions(load);
  const change = (row: Row, action: "restart" | "stop") =>
    void start(managedAction(row, action, name(row.client_id)));

  const columns = useMemo<ConsoleDataGridColumn<Row>[]>(
    () => [
      {
        cell: (row) => row.name,
        header: "Process",
        id: "name",
        searchValue: (row) => row.name,
        sortValue: (row) => row.name,
        width: "fit",
      },
      ...(clientId
        ? []
        : [
            {
              cell: (row: Row) => <ServerLink id={row.client_id} />,
              header: "Server",
              id: "server",
              searchValue: (row: Row) =>
                `${name(row.client_id)} ${row.client_id}`,
              sortValue: (row: Row) => name(row.client_id),
              width: "fit" as const,
            },
          ]),
      {
        cell: (row) => {
          const doing = running.get(rowId(row));
          if (doing) {
            return (
              <Status pulse tone="info">
                {doing}
              </Status>
            );
          }
          const look = managedStateLook(row);
          return (
            <>
              <Status pulse={look.active} tone={look.tone}>
                {look.label}
              </Status>{" "}
              <span className="muted">{managedStateNote(row)}</span>
            </>
          );
        },
        header: "State",
        id: "state",
        mobileState: true,
        searchValue: (row) =>
          `${managedStateLook(row).label} ${managedStateNote(row) ?? ""}`,
        sortValue: managedStateOrder,
        width: "fit",
      },
      {
        align: "end",
        cell: (row) =>
          row.cgroup_memory_current_bytes === null ? (
            <span className="muted">–</span>
          ) : (
            <strong className="num">
              {formatBytes(row.cgroup_memory_current_bytes)}
            </strong>
          ),
        header: "Memory",
        id: "memory",
        sortValue: (row) => row.cgroup_memory_current_bytes ?? -1,
        width: "fit",
      },
      {
        cell: (row) => {
          const { uptimeMs } = processTiming(row);
          return row.status === "running" && uptimeMs !== null ? (
            durationText(uptimeMs / 1_000)
          ) : (
            <span className="muted">–</span>
          );
        },
        header: "Running for",
        id: "uptime",
        sortValue: (row) => processTiming(row).uptimeMs ?? -1,
        width: "fit",
      },
      {
        align: "end",
        cell: (row) =>
          row.restart_attempts !== null ? (
            row.restart_attempts > 0 ? (
              <strong className="num">{row.restart_attempts}</strong>
            ) : (
              <span className="muted num">0</span>
            )
          ) : (
            <span className="muted">–</span>
          ),
        header: "Restarts",
        headerTitle: "How often it was started again automatically",
        hideBelow: 700,
        id: "restarts",
        sortValue: (row) => row.restart_attempts ?? -1,
        width: "fit",
      },
      {
        cell: (row) => <LastExit row={row} />,
        header: "Last exit",
        hideBelow: 820,
        id: "exit",
        searchValue: (row) =>
          row.last_exit_code === null ? "" : `code ${row.last_exit_code}`,
        sortValue: (row) => row.last_exit_unix ?? -1,
        width: "grow",
      },
      {
        align: "end",
        cell: (row) =>
          row.pid === null ? (
            <span className="muted">–</span>
          ) : (
            <span className="num">{row.pid}</span>
          ),
        header: "PID",
        hideBelow: 1040,
        id: "pid",
        searchValue: (row) => row.pid,
        sortValue: (row) => row.pid ?? -1,
        width: "fit",
      },
      {
        id: "seen",
        header: "Last read",
        cell: (row) => <Time value={row.observed_at} />,
        sortValue: (row) => Date.parse(row.observed_at),
        hideBelow: 940,
        width: "fit",
      },
    ],
    [clientId, formatBytes, name, running],
  );
  const rowActions: ConsoleDataGridAction<Row>[] = [
    {
      description: () => "This process is being changed right now",
      disabled: ([row]) => !row || running.has(rowId(row)),
      label: "Restart",
      onSelect: ([row]) => change(row, "restart"),
      quick: RotateCw,
    },
    {
      description: () => "This process is being changed right now",
      disabled: ([row]) => !row || running.has(rowId(row)),
      hidden: ([row]) => !row || !canStop(row),
      label: "Stop",
      onSelect: ([row]) => change(row, "stop"),
      quick: Square,
      tone: "danger",
    },
    {
      expandRow: true,
      label: "Show log",
      onSelect: () => undefined,
      quick: ScrollText,
      separatorBefore: true,
    },
  ];
  const operate = remotePermissionsOf(dashboard.operator).operate;

  return (
    <>
      {loadError && (
        <ToolNotice
          action={
            permissions.readJobDetails && (
              <Button onClick={() => void load()} size="sm">
                Try again
              </Button>
            )
          }
          title={
            rows.length
              ? "Could not refresh the list. Showing the last known states."
              : "Could not load the list"
          }
          tone="bad"
        >
          {loadError}
        </ToolNotice>
      )}
      {unavailable.length > 0 && (
        <ToolNotice
          tone="warn"
          title="Some process reports are unavailable"
          action={
            operate && (
              <Button
                onClick={() => reading.readMissing(unavailable)}
                busy={reading.busy}
                size="sm"
              >
                Refresh missing ({unavailable.length})
              </Button>
            )
          }
        >
          {unavailable
            .slice(0, 3)
            .map((id) => name(id))
            .join(", ")}
          {unavailable.length > 3 ? ` and ${unavailable.length - 3} more` : ""}.
          Only processes with readable results are listed.
        </ToolNotice>
      )}
      <ActionProblemNotice
        onDismiss={clearProblem}
        onRetry={(action) => void start(action)}
        problem={problem}
      />
      {reading.notice}
      <ConsoleDataGrid
        onSearchChange={onSearchChange}
        search={search}
        columns={columns}
        defaultSorting={[{ desc: false, id: "state" }]}
        detailTitle={(row) => row.name}
        empty={
          rows.length > 0 ? (
            <Empty
              actions={
                <Button
                  onClick={() => {
                    setFilter("all");
                    onSearchChange("");
                  }}
                >
                  Show all processes
                </Button>
              }
              title="No managed process is in this state"
            />
          ) : // The notice above says why there are none.
          loadError || unavailable.length ? null : (
            <Empty
              actions={
                clientId &&
                operate && (
                  <StartButton
                    clientId={clientId}
                    onClick={() => setStarting(true)}
                  />
                )
              }
              title={
                !clientId && !scope.agents.length
                  ? "No servers in this selection"
                  : !allChecked
                    ? "No managed processes reported yet"
                    : clientId
                      ? "No managed processes on this server"
                      : "No managed processes"
              }
            >
              {clientId
                ? allChecked
                  ? "Programs you start here are watched and keep their logs."
                  : operate && "Use Refresh to read the current processes."
                : scope.agents.length > 0 &&
                  `Choose a server to see what runs there. This list has the programs that vpsman keeps running, on all servers.${operate && !allChecked ? " Refresh asks each of them." : ""}`}
            </Empty>
          )
        }
        fill
        getRowId={rowId}
        itemLabel="processes"
        loading={rows.length === 0 && loading}
        pageResetKey={`${clientId}:${filter}`}
        renderExpandedRow={(row) => (
          <ManagedDetails
            key={rowId(row)}
            onRestart={() => change(row, "restart")}
            onStop={() => change(row, "stop")}
            row={row}
            running={running.has(rowId(row))}
          />
        )}
        rowActions={operate ? rowActions : []}
        rows={listed}
        storageKey={
          clientId ? "vpsman.remote.managed" : "vpsman.remote.managed.all"
        }
        title={
          clientId
            ? `Managed processes on ${name(clientId)}`
            : "Managed processes"
        }
        toolbarActions={
          <>
            {toolbar}
            <ToolbarSelect
              idle="all"
              label="State"
              onChange={setFilter}
              options={FILTERS.map((option) => ({
                ...option,
                count: rows.filter((row) =>
                  matchesManagedFilter(row, option.value),
                ).length,
              }))}
              value={filter}
            />
            {clientId && operate && (rows.length > 0 || loadError) && (
              <StartButton
                clientId={clientId}
                onClick={() => setStarting(true)}
              />
            )}
            <ReadStatesButton
              clientId={clientId}
              observedAt={observedAt}
              reading={reading}
            />
          </>
        }
      />
      {clientId && (
        <StartSheet
          clientId={clientId}
          onClose={() => setStarting(false)}
          onStarted={load}
          open={starting}
          runningNames={rows.filter(canStop).map((row) => row.name)}
        />
      )}
    </>
  );
}

function StartButton({
  clientId,
  onClick,
}: {
  clientId: string;
  onClick: () => void;
}) {
  const access = useServerAccess(clientId);
  return (
    <Button disabledReason={access.blocked} icon={Plus} onClick={onClick}>
      Start process
    </Button>
  );
}

function StartSheet(
  props: Omit<Parameters<typeof StartProcessSheet>[0], "access">,
) {
  return (
    <StartProcessSheet {...props} access={useServerAccess(props.clientId)} />
  );
}

function LastExit({ row }: { row: Row }) {
  if (row.last_exit_code === null) return <span className="muted">–</span>;
  const at = plausibleTime(row.last_exit_unix, row.observed_at);
  return (
    <>
      Code {row.last_exit_code}{" "}
      {at && (
        <span className="muted">
          <Time value={at} />
        </span>
      )}
    </>
  );
}

function managedAction(
  row: Row,
  action: "restart" | "stop",
  server: string,
): ServerAction {
  const restart = action === "restart";
  return {
    clientId: row.client_id,
    confirmation: {
      confirmLabel: `${restart ? "Restart" : "Stop"} ${row.name}`,
      detail: restart
        ? canStop(row)
          ? "Whatever it is doing now is interrupted."
          : "It is not running now and will be started."
        : "It is not started again automatically.",
      title: `${restart ? "Restart" : "Stop"} ${row.name} on ${server}?`,
      tone: restart ? "normal" : "danger",
    },
    doing: restart ? "Restarting" : "Stopping",
    done: `${row.name} ${restart ? "restarted" : "stopped"}`,
    failed: `Could not ${action} ${row.name}`,
    maxTimeoutSecs: 60,
    operation: {
      type: restart ? "process_restart" : "process_stop",
      name: row.name,
    },
    reason: `to ${action} ${row.name} on ${server}`,
    rowId: rowId(row),
  };
}
