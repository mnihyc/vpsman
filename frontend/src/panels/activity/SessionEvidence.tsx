import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { apiGet } from "../../api";
import { commandLine } from "../../operationText";
import { errorText } from "../../errorText";
import { useEvidenceSearch } from "../../hooks/useEvidenceSearch";
import { useTableMemory } from "../../listMemory";
import type { TerminalSessionRecord } from "../../typesTerminal";
import { Button, IconButton } from "../../ui/controls";
import { presentAudit } from "../../auditPresentation";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import {
  JobLink,
  ServerLink,
  RouteButton,
  RouteLink,
  useServers,
} from "../../console/navigation";
import { useByteCountFormatter } from "../../panelDisplay";
import type { AuditLogRecord } from "../../types";
import {
  CopyValue,
  Empty,
  Facts,
  Notice,
  Status,
  Time,
  LoadingRows,
} from "../../ui/display";
import { hasPermission } from "../access/permissions";
import {
  terminalEndText,
  terminalStateLook,
} from "../remote/terminal/sessionModel";

/** Every terminal on record, with who used it and what was kept of it. */
export function SessionEvidence() {
  const { dashboard } = useConsole();
  return hasPermission(dashboard.operator?.scopes ?? [], "terminal:read") ? (
    <Terminals />
  ) : (
    <Empty title="Your account may not read terminal recordings" />
  );
}

type Row = {
  session: TerminalSessionRecord;
  actor: string | null;
  actor_id: string | null;
  opening_id: string | null;
  login_id: string | null;
  sign_in_at: string | null;
  remote_ip: string | null;
  events: number;
};

function Terminals() {
  const { permissions } = useConsole();
  const { name } = useServers();
  const { onSearchChange, search } = useTableMemory("activity:sessions");
  const bytes = useByteCountFormatter();
  const { rows, remote, refresh } = useEvidenceSearch<Row>(
    "/api/v1/terminal-sessions/search",
    "Search retained terminals by server, operator, session, job or event. Try state = closed && opened >= now-7d, or dropped > 0.",
  );
  const columns: ConsoleDataGridColumn<Row>[] = [
    {
      id: "server",
      header: "Server",
      cell: (r) => name(r.session.client_id),
      searchValue: (r) => `${name(r.session.client_id)} ${r.session.client_id}`,
      sortValue: (r) => name(r.session.client_id),
      width: "grow",
    },
    {
      id: "actor",
      header: "Opened by",
      cell: (r) => r.actor ?? "Unknown",
      sortValue: (r) => r.actor ?? "",
      width: "fit",
    },
    {
      id: "state",
      header: "State",
      cell: (r) => {
        const look = terminalStateLook(r.session);
        return (
          <Status pulse={look.active} tone={look.tone ?? "off"}>
            {look.label}
          </Status>
        );
      },
      sortValue: (r) => r.session.state,
      width: "fit",
      mobileState: true,
    },
    {
      id: "opened",
      header: "Opened",
      cell: (r) => <Time value={r.session.opened_at ?? undefined} />,
      hideBelow: 1100,
      sortValue: (r) => r.session.opened_at,
      width: "fit",
    },
    ...(permissions.admin
      ? [
          {
            id: "origin",
            header: "From",
            cell: (r: Row) => r.remote_ip ?? "–",
            hideBelow: 1200,
            sortValue: (r: Row) => r.remote_ip ?? "",
            width: "fit" as const,
          },
        ]
      : []),
    {
      id: "command",
      header: "Program",
      cell: (r) => commandLine(r.session.argv),
      sortValue: (r) => r.session.argv.join(" "),
      width: "grow",
    },
    {
      id: "recording",
      header: "Output kept",
      cell: (r) =>
        r.session.output_retained_bytes === null
          ? "–"
          : bytes(r.session.output_retained_bytes),
      sortValue: (r) => r.session.output_retained_bytes ?? -1,
      width: "fit",
    },
    {
      id: "events",
      header: "Events",
      cell: (r) => r.events,
      sortValue: (r) => r.events,
      width: "fit",
    },
    {
      id: "last",
      header: "Last activity",
      cell: (r) => <Time value={r.session.observed_at} />,
      sortValue: (r) => r.session.observed_at,
      width: "fit",
    },
  ];
  return (
    <>
      {remote.error && !remote.queryError && (
        <Notice tone="bad" action={<Button onClick={refresh}>Try again</Button>}>
          {remote.error}
        </Notice>
      )}
      <ConsoleDataGrid
        fill
        selectable={false}
        title="Terminal session evidence"
        itemLabel="sessions"
        rows={rows}
        columns={columns}
        onSearchChange={onSearchChange}
        remote={remote}
        search={search}
        getRowId={(r) => r.session.client_id + ":" + r.session.session_id}
        defaultSorting={[{ id: "last", desc: true }]}
        storageKey="vpsman.activity.terminals"
        empty={<Empty title="No recorded terminals" />}
        searchPlaceholder="Server, operator, session, job or event"
        toolbarActions={
          <IconButton
            busy={remote.loading}
            icon={RefreshCw}
            label="Refresh"
            onClick={refresh}
          />
        }
        detailTitle={() => "Terminal session"}
        renderExpandedRow={(row) => (
          <SessionDetails key={row.session.job_id} row={row} />
        )}
      />
    </>
  );
}

function SessionDetails({ row }: { row: Row }) {
  const { dashboard, permissions } = useConsole();
  const bytes = useByteCountFormatter();
  const {
    session: record,
    actor,
    opening_id,
    remote_ip,
    sign_in_at,
    login_id,
  } = row;
  const id = record.session_id;
  const ended = terminalEndText(record);
  const readJobs = hasPermission(
    dashboard.operator?.scopes ?? [],
    "fleet:read",
  );
  return (
    <div className="stack">
      <Facts
        items={[
          { label: "Server", value: <ServerLink id={record.client_id} /> },
          {
            label: "Session",
            value: <CopyValue label="terminal session ID" value={id} />,
          },
          {
            label: "Opening job",
            value: readJobs ? (
              <JobLink id={record.job_id} />
            ) : (
              <CopyValue label="job ID" value={record.job_id} />
            ),
          },
          { label: "Opened by", value: actor ?? "Unknown" },
          {
            label: "Opened",
            value: record.opened_at ? (
              <Time value={record.opened_at} />
            ) : (
              "Unknown"
            ),
          },
          { label: "Program", value: <code>{commandLine(record.argv)}</code> },
          ended ? { label: "How it ended", value: ended } : null,
          !!opening_id && {
            label: "Opening event",
            value: (
              <RouteLink view="Audit" subpage="events" item={opening_id}>
                View dispatch
              </RouteLink>
            ),
          },
          permissions.admin &&
            !!login_id && {
              label: "Sign-in session",
              value: <CopyValue label="sign-in session ID" value={login_id} />,
            },
          permissions.admin &&
            !!sign_in_at && {
              label: "Sign-in",
              value: (
                <>
                  {remote_ip ?? "Address unknown"} · <Time value={sign_in_at} />
                </>
              ),
            },
          {
            label: "Output kept",
            value:
              record.output_retained_bytes == null
                ? "Unknown"
                : bytes(record.output_retained_bytes),
          },
          {
            label: "Output dropped",
            value:
              record.output_dropped_bytes == null
                ? "Unknown"
                : bytes(record.output_dropped_bytes),
          },
        ]}
      />
      {!opening_id && (
        <p className="muted">
          No matching dispatch event is retained. The opening sign-in is
          unknown.
        </p>
      )}
      {permissions.admin && opening_id && !sign_in_at && (
        <p className="muted">No matching successful sign-in was found.</p>
      )}
      <div className="btnRow">
        <RouteButton
          view="Remote Operations"
          subpage="terminal"
          item={record.client_id}
          tab={id}
        >
          Open terminal
        </RouteButton>
        <RouteButton view="Audit" subpage="events" tab={`terminal:${id}:${record.client_id}`}>
          Find activity
        </RouteButton>
      </div>
      <JobEvents id={record.job_id} total={row.events} />
    </div>
  );
}

// Keep event bodies out of the list and page only the selected job.
const EVENTS_PER_PAGE = 50;
function JobEvents({ id, total }: { id: string; total: number }) {
  const { apiToken } = useConsole().dashboard;
  const [events, setEvents] = useState<AuditLogRecord[]>([]);
  const [older, setOlder] = useState(false);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    if (!apiToken || !total) return;
    let current = true;
    setBusy(true);
    setError(null);
    apiGet<AuditLogRecord[]>(
      `/api/v1/jobs/${encodeURIComponent(id)}/audit?offset=${offset}&limit=${EVENTS_PER_PAGE + 1}`,
      apiToken,
    )
      .then((next) => {
        if (!current) return;
        setEvents((known) => [
          ...new Map(
            [...(offset ? known : []), ...next.slice(0, EVENTS_PER_PAGE)].map(
              (event) => [event.id, event],
            ),
          ).values(),
        ]);
        setOlder(next.length > EVENTS_PER_PAGE);
      })
      .catch((cause) => {
        if (current) setError(errorText(cause));
      })
      .finally(() => {
        if (current) setBusy(false);
      });
    return () => {
      current = false;
    };
  }, [apiToken, id, total, offset, revision]);
  return (
    <section className="stack">
      <h3>Events for this job ({total})</h3>
      {error && (
        <Notice
          tone="bad"
          action={
            <Button onClick={() => setRevision((n) => n + 1)}>Try again</Button>
          }
        >
          {error}
        </Notice>
      )}
      {busy && <LoadingRows label="Loading events" rows={3} />}
      {events.map((audit) => (
        <p key={audit.id}>
          <RouteLink view="Audit" subpage="events" item={audit.id}>
            {presentAudit(audit).what} · <Time value={audit.created_at} />
          </RouteLink>
        </p>
      ))}
      {older && !error && (
        <Button
          disabled={busy}
          onClick={() => setOffset((n) => n + EVENTS_PER_PAGE)}
        >
          Show older events
        </Button>
      )}
    </section>
  );
}
