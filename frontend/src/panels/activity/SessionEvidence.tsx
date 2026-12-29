import { useEffect, useMemo } from "react";
import { auditText } from "../../auditMetadata";
import { presentAudit } from "../../auditPresentation";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import {
  JobLink,
  RouteButton,
  RouteLink,
  useServers,
} from "../../console/navigation";
import { useByteCountFormatter } from "../../panelDisplay";
import type { AuditLogRecord } from "../../types";
import { CopyValue, Empty, Facts, Notice, Time } from "../../ui/display";
import { PageActions, PageSummary } from "../../ui/page";
import { hasPermission } from "../access/permissions";
import { terminalStateLook } from "../remote/terminal/sessionModel";
import { useTerminalSessions } from "../remote/terminal/useTerminals";

export function SessionEvidence() {
  const { dashboard, permissions } = useConsole();
  return (
    <>
      <PageActions>
        <RouteButton view="Audit" subpage="events">
          Activity log
        </RouteButton>
        <RouteButton
          view="Access"
          subpage={permissions.admin ? "operators" : "account"}
          tab={permissions.admin ? "sessions" : null}
        >
          Sign-in sessions
        </RouteButton>
      </PageActions>
      {hasPermission(dashboard.operator?.scopes ?? [], "terminal:read") ? (
        <Terminals />
      ) : (
        <Empty title="Your account may not read terminal recordings" />
      )}
    </>
  );
}

function Terminals() {
  const { dashboard, permissions } = useConsole();
  const { name } = useServers();
  const bytes = useByteCountFormatter();
  const { sessions, loading, error } = useTerminalSessions(null);
  const {
    loadTeam,
    audits,
    jobs,
    operatorSessions,
    operatorAuthEvents,
    operators,
  } = dashboard;
  useEffect(() => {
    if (permissions.admin) void loadTeam();
  }, [permissions.admin, loadTeam]);

  const rows = useMemo(() => {
    const people = new Map(
      operators.map((person) => [person.id, person.username]),
    );
    const owners = new Map(jobs.map((job) => [job.id, job.actor_id]));
    const accounts = new Map(
      operatorSessions.map((session) => [session.id, session]),
    );
    const signIns = new Map(
      operatorAuthEvents
        .filter((event) => event.session_id && event.result === "success")
        .map((event) => [event.session_id, event]),
    );
    const byReference = new Map<string, AuditLogRecord[]>();
    for (const audit of audits) {
      for (const ref of presentAudit(audit).references) {
        if (ref.kind !== "terminal" && ref.kind !== "job") continue;
        const key = ref.kind + ":" + ref.id;
        const list = byReference.get(key) ?? [];
        list.push(audit);
        byReference.set(key, list);
      }
    }
    return sessions.map((record) => {
      const events = [
        ...new Set([
          ...(byReference.get("job:" + record.job_id) ?? []),
          ...(byReference.get("terminal:" + record.session_id) ?? []),
        ]),
      ];
      // Correlate through the opening job, never through an unrelated
      // operator who subsequently watched or closed this terminal.
      const owner = owners.get(record.job_id);
      const opening = events.find((a) => a.action === "job.dispatch_requested");
      const loginId = opening && auditText(opening, "operator_session_id");
      const account =
        loginId && permissions.admin ? accounts.get(loginId) : undefined;
      const signIn =
        loginId && permissions.admin ? signIns.get(loginId) : undefined;
      const actor =
        account?.operator_username ??
        signIn?.username ??
        (opening && auditText(opening, "operator_username")) ??
        (owner && (people.get(owner) ?? owner)) ??
        "Unknown";
      return {
        id: record.session_id,
        record,
        actor,
        events,
        account,
        signIn,
        loginId,
        server: name(record.client_id),
        state: terminalStateLook(record).label,
      };
    });
  }, [
    sessions,
    audits,
    jobs,
    operatorSessions,
    operatorAuthEvents,
    operators,
    permissions.admin,
    name,
  ]);
  type Row = (typeof rows)[number];
  const columns: ConsoleDataGridColumn<Row>[] = [
    {
      id: "server",
      header: "Server",
      cell: (r) => r.server,
      searchValue: (r) =>
        [r.server, r.record.client_id, r.id, r.record.job_id].join(" "),
      width: "grow",
    },
    {
      id: "actor",
      header: "Opened by",
      cell: (r) => r.actor,
      searchValue: (r) => [r.actor, r.signIn?.remote_ip, r.loginId].join(" "),
      width: "fit",
    },
    {
      id: "state",
      header: "State",
      cell: (r) => r.state,
      searchValue: (r) => r.state,
      width: "fit",
    },
    {
      id: "command",
      header: "Program",
      cell: (r) => r.record.argv.join(" "),
      searchValue: (r) => r.record.argv.join(" "),
      width: "grow",
    },
    {
      id: "recording",
      header: "Output kept",
      cell: (r) =>
        r.record.output_retained_bytes === null
          ? "–"
          : bytes(r.record.output_retained_bytes),
      sortValue: (r) => r.record.output_retained_bytes ?? 0,
      width: "fit",
    },
    {
      id: "events",
      header: "Events",
      cell: (r) => r.events.length,
      searchValue: (r) => r.events.flatMap((e) => [e.id, e.action]).join(" "),
      width: "fit",
    },
    {
      id: "last",
      header: "Last activity",
      cell: (r) => <Time value={r.record.observed_at} />,
      sortValue: (r) => r.record.observed_at,
      width: "fit",
    },
  ];
  return (
    <>
      <PageSummary>
        Terminal sessions · correlations use recent records
      </PageSummary>
      {(error || dashboard.auditError) && (
        <Notice tone="warn">{error || dashboard.auditError}</Notice>
      )}
      <ConsoleDataGrid
        fill
        selectable={false}
        title="Terminal session evidence"
        itemLabel="sessions"
        rows={rows}
        columns={columns}
        getRowId={(r) => r.record.client_id + ":" + r.id}
        defaultSorting={[{ id: "last", desc: true }]}
        storageKey="vpsman.activity.terminals"
        loading={loading && !sessions.length}
        rowsTruncated={dashboard.terminalSessionsTruncated}
        empty={<Empty title="No recorded terminals" />}
        searchPlaceholder="Server, operator, session, job or event"
        detailTitle={() => "Terminal session"}
        renderExpandedRow={({ id, record, actor, events, signIn, account }) => (
          <>
            <Facts
              items={[
                {
                  label: "Session",
                  value: <CopyValue label="terminal session ID" value={id} />,
                },
                { label: "Opening job", value: <JobLink id={record.job_id} /> },
                { label: "Opened by", value: actor },
                { label: "Opened", value: <Time value={record.opened_at} /> },
                account && {
                  label: "Sign-in session",
                  value: (
                    <CopyValue label="sign-in session ID" value={account.id} />
                  ),
                },
                signIn && {
                  label: "Sign-in",
                  value: (
                    <>
                      {signIn.remote_ip} · <Time value={signIn.created_at} />
                    </>
                  ),
                },
                {
                  label: "Output dropped",
                  value: bytes(record.output_dropped_bytes ?? 0),
                },
              ]}
            />
            <div className="btnRow">
              <RouteButton
                view="Remote Operations"
                subpage="terminal"
                item={record.client_id}
                tab={id}
              >
                Open terminal
              </RouteButton>
              <RouteButton view="Audit" subpage="events" tab={"session:" + id}>
                Find activity
              </RouteButton>
            </div>
            {events.map((audit) => (
              <p key={audit.id}>
                <RouteLink view="Audit" subpage="events" item={audit.id}>
                  {presentAudit(audit).what} · <Time value={audit.created_at} />
                </RouteLink>
              </p>
            ))}
          </>
        )}
      />
    </>
  );
}
