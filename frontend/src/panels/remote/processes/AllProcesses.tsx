import { Square, SquareTerminal } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
  type ConsoleDataGridColumn,
} from "../../../components/ConsoleDataGrid";
import { useConsole } from "../../../console/ConsoleContext";
import { useListMemory, useTableMemory } from "../../../listMemory";
import { useByteCountFormatter } from "../../../panelDisplay";
import type { HostProcessRecord } from "../../../types";
import { Button, ToolbarSelect } from "../../../ui/controls";
import {
  CodeBlock,
  Empty,
  Facts,
  Status,
  Time,
  useCopy,
} from "../../../ui/display";
import type { ServerAccess } from "../access";
import { counted } from "../text";
import { ToolLink, useOpenTool } from "../ToolLink";
import {
  Freshness,
  SnapshotEmpty,
  SnapshotNotices,
  ToolSummary,
} from "../ToolNotices";
import { useSnapshot } from "../useSnapshot";
import {
  matchesProcessFilter,
  parentOf,
  PROCESS_LIMIT,
  processCommand,
  processStateLook,
  processUser,
  type ProcessFilter,
} from "./hostProcesses";

const FILTERS: ReadonlyArray<{ label: string; value: ProcessFilter }> = [
  { label: "All processes", value: "all" },
  { label: "Run as root", value: "root" },
  { label: "Other users", value: "others" },
  { label: "Stuck or ended", value: "attention" },
];

/** Opens the form with a kill command. Nothing is sent before its review. */
function useStopWithCommand(clientId: string) {
  const { openRun } = useConsole();
  return ({ pid }: HostProcessRecord, force = false) =>
    openRun({
      operation: {
        type: "shell",
        argv: ["/bin/kill", ...(force ? ["-KILL"] : []), String(pid)],
        pty: false,
      },
      selectorExpression: `id:${clientId}`,
      fixedClientIds: [clientId],
    });
}

/** Everything that runs on one server, the most memory first. */
export function AllProcesses({
  access,
  clientId,
  toolbar,
}: {
  access: ServerAccess;
  clientId: string;
  toolbar: ReactNode;
}) {
  const { dashboard } = useConsole();
  const formatBytes = useByteCountFormatter();
  const snapshot = useSnapshot({
    access,
    clientId,
    load: (id) => dashboard.loadHostProcessInventory(id, PROCESS_LIMIT),
    maxAgeSecs: 30,
    maxTimeoutSecs: 45,
    operation: () => ({ type: "process_list", limit: PROCESS_LIMIT }),
  });
  const { data } = snapshot;
  const all = useMemo(() => data?.processes ?? [], [data]);
  const [filter, setFilter] = useListMemory<ProcessFilter>(
    "processes:only",
    "all",
  );
  // The managed ones are listed apart, but looked for by the same names.
  const { onSearchChange, search } = useTableMemory("processes");
  const rows = useMemo(
    () => all.filter((process) => matchesProcessFilter(process, filter)),
    [all, filter],
  );
  const stop = useStopWithCommand(clientId);
  const tools = useOpenTool(clientId);
  const [, copy] = useCopy();
  const columns = useMemo<ConsoleDataGridColumn<HostProcessRecord>[]>(
    () => [
      {
        cell: (process) => process.name,
        header: "Process",
        id: "name",
        searchValue: (process) => process.name,
        size: 60,
        sortValue: (process) => process.name,
        width: "fit",
      },
      {
        align: "end",
        cell: (process) => (
          <strong className="num">{formatBytes(process.rss_kib * 1024)}</strong>
        ),
        header: "Memory",
        headerTitle: "Memory in use now (resident set size)",
        id: "memory",
        mobileState: true,
        sortValue: (process) => process.rss_kib,
        width: "fit",
      },
      {
        align: "end",
        cell: (process) => <span className="num">{process.pid}</span>,
        header: "PID",
        id: "pid",
        searchValue: (process) => process.pid,
        sortValue: (process) => process.pid,
        width: "fit",
      },
      {
        cell: (process) => processUser(process.uid),
        header: "User",
        id: "user",
        searchValue: (process) => `${processUser(process.uid)} ${process.uid}`,
        sortValue: (process) => process.uid,
        width: "fit",
      },
      {
        cell: (process) => {
          const parent = parentOf(process, all);
          return parent ? (
            <>
              {parent.name} <span className="muted num">{process.ppid}</span>
            </>
          ) : (
            <span className="muted num">{process.ppid}</span>
          );
        },
        header: "Started by",
        hideBelow: 1040,
        id: "parent",
        searchValue: (process) => process.ppid,
        sortValue: (process) => process.ppid,
        width: "fit",
      },
      {
        cell: (process) => {
          const look = processStateLook(process.state);
          return look.tone === "warn" ? (
            <Status tone="warn">{look.label}</Status>
          ) : (
            <span className="muted">{look.label}</span>
          );
        },
        header: "State",
        hideBelow: 700,
        id: "state",
        searchValue: (process) => processStateLook(process.state).label,
        sortValue: (process) =>
          processStateLook(process.state).tone === "warn" ? 0 : 1,
        width: "fit",
      },
      {
        cell: (process) => (
          <span className="code">{processCommand(process)}</span>
        ),
        header: "Command",
        id: "command",
        searchValue: (process) => process.command,
        size: 480,
        width: "grow",
      },
    ],
    [all, formatBytes],
  );
  const rowActions: ConsoleDataGridAction<HostProcessRecord>[] = [
    {
      label: "Stop with a command",
      onSelect: ([process]) => stop(process),
      quick: Square,
    },
    {
      label: "Force it to stop with a command",
      onSelect: ([process]) => stop(process, true),
    },
    {
      label: "Open terminal",
      onSelect: () => tools.open("terminal"),
      quick: SquareTerminal,
      separatorBefore: true,
    },
    {
      label: "Copy PID",
      onSelect: ([process]) => void copy(String(process.pid)),
    },
  ];
  const memory = all.reduce((sum, process) => sum + process.rss_kib, 0);
  return (
    <>
      {all.length > 0 && (
        <ToolSummary>
          {counted(all.length, "process", "processes")},{" "}
          {formatBytes(memory * 1024)} memory
        </ToolSummary>
      )}
      <SnapshotNotices
        access={access}
        observedAt={data?.observed_at}
        snapshot={snapshot}
      />
      <ConsoleDataGrid
        columns={columns}
        onSearchChange={onSearchChange}
        search={search}
        defaultPageSize={100}
        defaultSorting={[{ desc: true, id: "memory" }]}
        detailSize="md"
        detailTitle={(process) => process.name}
        empty={
          all.length > 0 ? (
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
              title="No process is in this group"
            />
          ) : (
            <SnapshotEmpty
              access={access}
              label="Read the processes"
              snapshot={snapshot}
            />
          )
        }
        fill
        getRowId={(process) => String(process.pid)}
        itemLabel="processes"
        loading={all.length === 0 && (snapshot.loading || snapshot.refreshing)}
        pageResetKey={`${clientId}:${filter}`}
        rowActions={rowActions}
        selectable={false}
        renderExpandedRow={(process) => (
          <ProcessDetails
            all={all}
            clientId={clientId}
            observedAt={data?.observed_at ?? null}
            process={process}
          />
        )}
        rows={rows}
        rowsTruncated={data?.truncated ?? false}
        searchPlaceholder="Name, command or PID"
        storageKey="vpsman.remote.processes"
        title={`Processes on ${access.name}`}
        toolbarActions={
          <>
            {toolbar}
            <ToolbarSelect
              idle="all"
              label="Only"
              onChange={setFilter}
              options={FILTERS.map((option) => ({
                ...option,
                count: data?.observed_at
                  ? all.filter((process) =>
                      matchesProcessFilter(process, option.value),
                    ).length
                  : undefined,
              }))}
              value={filter}
            />
            <Freshness
              access={access}
              observedAt={data?.observed_at}
              onRefresh={() => void snapshot.refresh()}
              refreshing={snapshot.refreshing}
            />
          </>
        }
        truncatedStatus={`The ${all.length} processes with the most memory`}
      />
    </>
  );
}

function ProcessDetails({
  all,
  clientId,
  observedAt,
  process,
}: {
  all: readonly HostProcessRecord[];
  clientId: string;
  observedAt: string | null;
  process: HostProcessRecord;
}) {
  const stop = useStopWithCommand(clientId);
  const formatBytes = useByteCountFormatter();
  const look = processStateLook(process.state);
  const parent = parentOf(process, all);
  return (
    <div className="remDetails">
      <div className="btnRow">
        <Button
          onClick={() => stop(process)}
          tooltip={`Opens Run with kill ${process.pid} filled in. Nothing is sent yet.`}
        >
          Stop with a command
        </Button>
        <ToolLink clientId={clientId} tool="terminal">
          Open terminal
        </ToolLink>
      </div>
      <Facts
        items={[
          { label: "PID", value: <span className="num">{process.pid}</span> },
          {
            label: "Started by",
            value: parent
              ? `${parent.name} (${parent.pid})`
              : `Process ${process.ppid}`,
          },
          { label: "User", value: processUser(process.uid) },
          { label: "Memory", value: formatBytes(process.rss_kib * 1024) },
          {
            label: "State",
            value:
              look.tone === "warn" ? (
                <Status tone="warn">{look.label}</Status>
              ) : (
                look.label
              ),
          },
          { label: "Seen", value: <Time value={observedAt} /> },
        ]}
      />
      <CodeBlock copyLabel="Copy command" wrap>
        {process.command || process.name}
      </CodeBlock>
    </div>
  );
}
