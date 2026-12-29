import { useMemo, type ReactNode } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../../components/ConsoleDataGrid";
import { useConsole } from "../../../console/ConsoleContext";
import { useByteCountFormatter } from "../../../panelDisplay";
import type { HostProcessRecord } from "../../../types";
import { Button } from "../../../ui/controls";
import { CodeBlock, Facts, Status, Time } from "../../../ui/display";
import type { ServerAccess } from "../access";
import { ToolLink } from "../ToolLink";
import { Freshness, SnapshotEmpty, SnapshotNotices } from "../ToolNotices";
import { useSnapshot } from "../useSnapshot";
import {
  parentOf,
  PROCESS_LIMIT,
  processCommand,
  processStateLook,
  processUser,
} from "./hostProcesses";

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
  const rows = data?.processes ?? [];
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
          <span className="num">{formatBytes(process.rss_kib * 1024)}</span>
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
    [formatBytes],
  );
  return (
    <>
      <SnapshotNotices
        access={access}
        observedAt={data?.observed_at}
        snapshot={snapshot}
      />
      <ConsoleDataGrid
        columns={columns}
        defaultPageSize={100}
        defaultSorting={[{ desc: true, id: "memory" }]}
        detailSize="md"
        detailTitle={(process) => process.name}
        empty={
          <SnapshotEmpty
            access={access}
            label="Read the processes"
            snapshot={snapshot}
          />
        }
        fill
        getRowId={(process) => String(process.pid)}
        itemLabel="processes"
        loading={rows.length === 0 && (snapshot.loading || snapshot.refreshing)}
        pageResetKey={clientId}
        renderExpandedRow={(process) => (
          <ProcessDetails
            all={rows}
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
            <Freshness
              access={access}
              observedAt={data?.observed_at}
              onRefresh={() => void snapshot.refresh()}
              refreshing={snapshot.refreshing}
            />
          </>
        }
        truncatedStatus={`The ${rows.length} processes with the most memory`}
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
  const { openRun } = useConsole();
  const formatBytes = useByteCountFormatter();
  const look = processStateLook(process.state);
  const parent = parentOf(process, all);
  return (
    <div className="remDetails">
      <div className="btnRow">
        <Button
          onClick={() =>
            openRun({
              operation: {
                type: "shell",
                argv: ["/bin/kill", String(process.pid)],
                pty: false,
              },
              selectorExpression: `id:${clientId}`,
              fixedClientIds: [clientId],
            })
          }
          tooltip={`Opens Run with kill ${process.pid} filled in. Nothing is sent yet.`}
        >
          Stop with a command…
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
