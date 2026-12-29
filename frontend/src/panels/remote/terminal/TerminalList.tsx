import { useMemo, type ReactNode } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../../components/ConsoleDataGrid";
import { ServerLink, useServers } from "../../../console/navigation";
import type { TerminalSessionRecord } from "../../../typesTerminal";
import { Status, Time } from "../../../ui/display";
import {
  isOpenTerminal,
  terminalCommandText,
  terminalEndText,
  terminalKey,
  terminalStart,
  terminalStateLook,
} from "./sessionModel";

/** Terminals in a list: the past ones of a server, or those of all servers. */
export function TerminalList({
  allServers,
  empty,
  loading,
  onOpen,
  past,
  sessions,
  title,
  toolbar,
  truncated,
}: {
  allServers: boolean;
  empty: ReactNode;
  loading: boolean;
  onOpen: (session: TerminalSessionRecord) => void;
  /** Says why they ended instead of where they started. */
  past: boolean;
  sessions: TerminalSessionRecord[];
  title: string;
  toolbar?: ReactNode;
  truncated: boolean;
}) {
  const { name } = useServers();
  const columns = useMemo<ConsoleDataGridColumn<TerminalSessionRecord>[]>(
    () => [
      ...(allServers
        ? [
            {
              cell: (session: TerminalSessionRecord) => (
                <ServerLink id={session.client_id} />
              ),
              header: "Server",
              id: "server",
              searchValue: (session: TerminalSessionRecord) =>
                `${name(session.client_id)} ${session.client_id}`,
              size: 100,
              sortValue: (session: TerminalSessionRecord) =>
                name(session.client_id),
              width: "fit" as const,
            },
          ]
        : []),
      {
        cell: (session) => terminalCommandText(session),
        header: "Terminal",
        id: "command",
        searchValue: (session) => [session.session_id, session.job_id, ...session.argv].join(" "),
        size: 100,
        width: "fit",
      },
      {
        cell: (session) => {
          const look = terminalStateLook(session);
          return (
            <Status pulse={look.active} tone={look.tone}>
              {look.label}
            </Status>
          );
        },
        header: "State",
        id: "state",
        mobileState: true,
        searchValue: (session) => terminalStateLook(session).label,
        sortValue: (session) => (isOpenTerminal(session) ? 0 : 1),
        width: "fit",
      },
      {
        cell: (session) => <Time value={terminalStart(session)} />,
        header: "Opened",
        id: "opened",
        sortValue: terminalStart,
        width: "fit",
      },
      {
        cell: (session) => <Time value={session.observed_at} />,
        header: "Last activity",
        hideBelow: 700,
        id: "activity",
        sortValue: (session) => session.observed_at,
        width: "fit",
      },
      past
        ? {
            cell: (session) => endOf(session),
            header: "What happened",
            hideBelow: 700,
            id: "end",
            searchValue: endOf,
            size: 300,
            width: "grow",
          }
        : {
            cell: (session) =>
              session.cwd ? (
                <span className="code">{session.cwd}</span>
              ) : (
                <span className="muted">–</span>
              ),
            header: "Started in",
            hideBelow: 700,
            id: "folder",
            searchValue: (session) => session.cwd,
            size: 300,
            width: "grow",
          },
    ],
    [allServers, name, past],
  );
  return (
    <ConsoleDataGrid
      columns={columns}
      defaultSorting={[{ desc: true, id: "activity" }]}
      empty={empty}
      fill
      getRowId={terminalKey}
      itemLabel="terminals"
      loading={loading}
      onOpenRow={onOpen}
      rows={sessions}
      rowsTruncated={truncated}
      storageKey={
        past
          ? "vpsman.remote.terminals.past"
          : "vpsman.remote.terminals.open"
      }
      title={title}
      toolbarActions={toolbar}
      truncatedStatus={`The latest ${sessions.length}`}
    />
  );
}

/** Among past terminals, an open one is somebody else's. */
function endOf(session: TerminalSessionRecord): string {
  return (terminalEndText(session) ?? "Opened by another operator").replace(
    /\.$/,
    "",
  );
}
