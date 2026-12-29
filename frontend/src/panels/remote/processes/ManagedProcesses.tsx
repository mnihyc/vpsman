import { Plus } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
  type ConsoleDataGridColumn,
} from "../../../components/ConsoleDataGrid";
import { useConsole } from "../../../console/ConsoleContext";
import { ServerLink, useServers } from "../../../console/navigation";
import { durationText } from "../../../jobLabels";
import { useByteCountFormatter } from "../../../panelDisplay";
import type { ProcessSupervisorInventoryRecord } from "../../../types";
import { Button } from "../../../ui/controls";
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
  plausibleTime,
  processTiming,
} from "./managedProcesses";
import { ReadStatesButton, useReadStates } from "./readStates";
import { StartProcessSheet } from "./StartProcessSheet";

type Row = ProcessSupervisorInventoryRecord;

const SOURCE = ["processSupervisorInventory"] as const;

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
  const { agents, dashboard, scope } = useConsole();
  const { name } = useServers();
  const formatBytes = useByteCountFormatter();
  const { loadProcessSupervisorInventory } = dashboard;
  const loadError = dashboard.jobSourcesError(SOURCE);
  const [starting, setStarting] = useState(false);
  const reading = useReadStates(clientId);

  useEffect(() => {
    void loadProcessSupervisorInventory();
  }, [loadProcessSupervisorInventory]);

  const rows = useMemo(() => {
    const servers = clientId ? agents : scope.agents;
    const shown = new Set(servers.map((server) => server.id));
    return dashboard.processSupervisorInventory.filter(
      (row) =>
        shown.has(row.client_id) && (!clientId || row.client_id === clientId),
    );
  }, [agents, clientId, dashboard.processSupervisorInventory, scope.agents]);
  const observedAt = rows.reduce<string | null>(
    (latest, row) =>
      latest === null || row.observed_at > latest ? row.observed_at : latest,
    null,
  );
  const { clearProblem, problem, running, start } = useServerActions(() =>
    loadProcessSupervisorInventory(),
  );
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
            <span className="num">
              {formatBytes(row.cgroup_memory_current_bytes)}
            </span>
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
          row.restart_attempts ? (
            <span className="num">{row.restart_attempts}</span>
          ) : (
            <span className="muted">0</span>
          ),
        header: "Restarts",
        headerTitle: "How often it was started again automatically",
        hideBelow: 700,
        id: "restarts",
        sortValue: (row) => row.restart_attempts ?? 0,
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
    ],
    [clientId, formatBytes, name, running],
  );
  const rowActions: ConsoleDataGridAction<Row>[] = [
    {
      description: () => "This process is being changed right now",
      disabled: ([row]) => !row || running.has(rowId(row)),
      label: "Restart",
      onSelect: ([row]) => change(row, "restart"),
    },
    {
      description: () => "This process is being changed right now",
      disabled: ([row]) => !row || running.has(rowId(row)),
      hidden: ([row]) => !row || !canStop(row),
      label: "Stop",
      onSelect: ([row]) => change(row, "stop"),
      tone: "danger",
    },
  ];
  const operate = remotePermissionsOf(dashboard.operator).operate;

  return (
    <>
      {loadError && (
        <ToolNotice
          action={
            <Button
              onClick={() => void loadProcessSupervisorInventory()}
              size="sm"
            >
              Retry
            </Button>
          }
          title="Could not load the list"
          tone="bad"
        >
          {loadError}
        </ToolNotice>
      )}
      <ActionProblemNotice
        onDismiss={clearProblem}
        onRetry={(action) => void start(action)}
        problem={problem}
      />
      {reading.notice}
      <ConsoleDataGrid
        columns={columns}
        defaultSorting={[{ desc: false, id: "state" }]}
        detailTitle={(row) => row.name}
        empty={
          // The notice above says why there are none.
          loadError ? null : (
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
                clientId
                  ? "No managed processes on this server"
                  : "No managed processes"
              }
            >
              Programs you start here are watched, restarted when you want
              that, and keep their log.
            </Empty>
          )
        }
        fill
        getRowId={rowId}
        itemLabel="processes"
        loading={rows.length === 0 && dashboard.jobSourcesLoading(SOURCE)}
        pageResetKey={clientId}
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
        rows={rows}
        rowsTruncated={dashboard.processSupervisorInventoryTruncated}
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
          onStarted={loadProcessSupervisorInventory}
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
