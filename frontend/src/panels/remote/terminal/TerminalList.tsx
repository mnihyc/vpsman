import { useMemo, type ReactNode } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../../components/ConsoleDataGrid";
import { useConsole } from "../../../console/ConsoleContext";
import { useEvidenceSearch } from "../../../hooks/useEvidenceSearch";
import { Button } from "../../../ui/controls";
import { ToolNotice } from "../ToolNotices";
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
  clientId,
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
  clientId?: string;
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
  const { dashboard } = useConsole();
  // On one server the Past tab doubles as the reader for another
  // operator's open shells. Such IDs come from that server alone.
  const other =
    clientId && past
      ? sessions
          .filter(isOpenTerminal)
          .map((session) => JSON.stringify(session.session_id))
      : [];
  const previous = "state not in [open, opening]";
  const condition = !past
    ? "state in [open, opening]"
    : other.length
      ? `(${previous}) || id in [${other.join(",")}]`
      : previous;
  const { remote, rows, refresh } = useEvidenceSearch<TerminalSessionRecord>(
    "/api/v1/terminal-sessions/history",
    "Find terminals by program, server, session or job. Try opened >= now-7d.",
    condition,
    {
      clientId,
      enabled: truncated,
      source: dashboard.terminalSessions,
      queryText: (value) =>
        value.trim().startsWith("/") ? JSON.stringify(value.trim()) : value,
    },
  );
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
    <>
      {truncated && remote.error && !remote.queryError && (
        <ToolNotice
          tone="bad"
          title="Could not read the terminal history"
          action={
            <Button onClick={refresh} size="sm">
              Retry
            </Button>
          }
        >
          {remote.error}
        </ToolNotice>
      )}
      <ConsoleDataGrid
        columns={columns}
        defaultSorting={[{ desc: true, id: "activity" }]}
        empty={empty}
        fill
        getRowId={terminalKey}
        itemLabel="terminals"
        loading={loading}
        onOpenRow={onOpen}
        rows={truncated ? rows : sessions}
        remote={truncated ? remote : undefined}
        storageKey={
          past ? "vpsman.remote.terminals.past" : "vpsman.remote.terminals.open"
        }
        title={title}
        toolbarActions={toolbar}
      />
    </>
  );
}

/** A live session may belong to another operator or a read-only account. */
function endOf(session: TerminalSessionRecord): string {
  return (terminalEndText(session) ?? "Read only").replace(
    /\.$/,
    "",
  );
}
