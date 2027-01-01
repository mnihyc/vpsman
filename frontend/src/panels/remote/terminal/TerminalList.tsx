import { X } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
  type ConsoleDataGridColumn,
} from "../../../components/ConsoleDataGrid";
import { useConsole } from "../../../console/ConsoleContext";
import { useEvidenceSearch } from "../../../hooks/useEvidenceSearch";
import { durationText } from "../../../jobLabels";
import { useTableMemory } from "../../../listMemory";
import { useByteCountFormatter } from "../../../panelDisplay";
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
import { useTerminalOwners } from "./useTerminals";

const NONE: TerminalSessionRecord[] = [];

/** Terminals in a list: the past ones of a server, or those of all servers. */
export function TerminalList({
  allServers,
  clientId,
  empty,
  loading,
  onClose,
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
  /** Ends one of the open terminals without going to its server. */
  onClose?: (session: TerminalSessionRecord) => void;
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
  const formatBytes = useByteCountFormatter();
  // Looking at the past ones instead of the open ones keeps the search.
  const { onSearchChange, search } = useTableMemory(
    allServers ? "terminals" : "terminals:server",
  );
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
      {
        cell: (session) =>
          session.cwd ? (
            <span className="code">{session.cwd}</span>
          ) : (
            <span className="muted">–</span>
          ),
        header: "Started in",
        hideBelow: past ? 1000 : 700,
        id: "folder",
        searchValue: (session) => session.cwd,
        size: 160,
        sortValue: (session) => session.cwd,
        width: past ? "fit" : "grow",
      },
      {
        align: "end",
        cell: (session) => <KeptOutput session={session} text={formatBytes} />,
        header: "Output kept",
        headerTitle: "What can be read again later",
        hideBelow: 760,
        id: "output",
        sortValue: (session) => session.output_retained_bytes ?? -1,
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
              session.idle_timeout_secs ? (
                durationText(session.idle_timeout_secs)
              ) : (
                <span className="muted">–</span>
              ),
            header: "Closes after",
            headerTitle: "Time without typing",
            hideBelow: 840,
            id: "idle",
            sortValue: (session) => session.idle_timeout_secs ?? -1,
            width: "fit",
          },
    ],
    [allServers, formatBytes, name, past],
  );
  const shown = truncated ? rows : sessions;
  const { isMine } = useTerminalOwners(onClose ? shown : NONE);
  const rowActions: ConsoleDataGridAction<TerminalSessionRecord>[] = onClose
    ? [
        {
          description: ([session]) =>
            isMine(session) ? "" : "Only whoever opened it can close it",
          disabled: ([session]) => !isOpenTerminal(session) || !isMine(session),
          label: "Close terminal",
          onSelect: ([session]) => onClose(session),
          quick: X,
          tone: "danger",
        },
      ]
    : [];
  return (
    <>
      {truncated && remote.error && !remote.queryError && (
        <ToolNotice
          tone="bad"
          title="Could not read the terminal history"
          action={
            <Button onClick={refresh} size="sm">
              Try again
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
        onSearchChange={onSearchChange}
        rowActions={rowActions}
        rows={shown}
        remote={truncated ? remote : undefined}
        search={search}
        storageKey={
          past ? "vpsman.remote.terminals.past" : "vpsman.remote.terminals.open"
        }
        title={title}
        toolbarActions={toolbar}
      />
    </>
  );
}

/** How much can be read again, and whether the beginning is gone. */
function KeptOutput({
  session,
  text,
}: {
  session: TerminalSessionRecord;
  text: (bytes: number) => string;
}) {
  const { output_dropped_bytes: dropped, output_retained_bytes: kept } = session;
  if (kept === null) return <span className="muted">–</span>;
  return (
    <span className="num">
      {text(kept)}
      {Boolean(dropped) && (
        <span className="remBeside muted">older is gone</span>
      )}
    </span>
  );
}

/** A live session may belong to another operator or a read-only account. */
function endOf(session: TerminalSessionRecord): string {
  return (terminalEndText(session) ?? "Read only").replace(
    /\.$/,
    "",
  );
}
