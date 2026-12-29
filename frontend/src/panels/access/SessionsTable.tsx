import { useMemo, useState, type ReactNode } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { NotLoaded } from "../../components/LoadProblem";
import { useConsole } from "../../console/ConsoleContext";
import type { OperatorSessionRecord } from "../../types";
import { Button, Checkbox } from "../../ui/controls";
import {
  CopyValue,
  Empty,
  Facts,
  Status,
  Time,
} from "../../ui/display";
import { PageSummary } from "../../ui/page";
import {
  compareTimes,
  isSessionUsable,
  sessionState,
  signInOrigin,
  signInsBySession,
} from "./sessions";
import { useSelectionAfter, type FinishedAction } from "./useTeamActions";

/** Every open session of the team, and on request the ended ones. */
export function SessionsTable({
  loading,
  onEnd,
  finished,
  tabs,
}: {
  loading: boolean;
  onEnd: (sessions: OperatorSessionRecord[]) => void;
  finished: FinishedAction | null;
  tabs: ReactNode;
}) {
  const { dashboard } = useConsole();
  const [showEnded, setShowEnded] = useState(false);
  const [selection, setSelection] = useSelectionAfter(finished);
  const all = dashboard.operatorSessions;
  const origins = useMemo(
    () => signInsBySession(dashboard.operatorAuthEvents),
    [dashboard.operatorAuthEvents],
  );
  const rows = useMemo(
    () =>
      [...all]
        .filter((session) => showEnded || isSessionUsable(session))
        .sort((left, right) => compareTimes(right.created_at, left.created_at)),
    [all, showEnded],
  );
  const canEnd = (session: OperatorSessionRecord) =>
    !session.current && isSessionUsable(session);
  const end: ConsoleDataGridAction<OperatorSessionRecord> = {
    description: (sessions) =>
      sessions.every((session) => session.current)
        ? "This is the browser you use now. Sign out instead."
        : "Already ended.",
    disabled: (sessions) => !sessions.some(canEnd),
    label: "End sessions",
    onSelect: (sessions) => onEnd(sessions.filter(canEnd)),
    tone: "danger",
  };

  const columns = useMemo<ConsoleDataGridColumn<OperatorSessionRecord>[]>(
    () => [
      {
        cell: (session) => session.operator_username,
        header: "Name",
        id: "name",
        searchValue: (session) => `${session.operator_username} ${session.id}`,
        sortValue: (session) => session.operator_username,
        width: "fit",
      },
      {
        cell: (session) => <SessionStatus session={session} />,
        header: "State",
        id: "state",
        mobileState: true,
        searchValue: (session) => sessionState(session).label,
        width: "fit",
      },
      {
        cell: (session) => <Time value={session.created_at} />,
        header: "Last renewed",
        headerTitle: "A session renews itself about once a day while it is used",
        id: "renewed",
        sortValue: (session) => session.created_at,
        width: "fit",
      },
      {
        cell: (session) => <Time value={session.refresh_expires_at} />,
        header: "Ends when unused",
        id: "ends",
        sortValue: (session) => session.refresh_expires_at,
        width: "fit",
      },
      {
        cell: (session) =>
          signInOrigin(origins.get(session.id)) ?? (
            <span className="muted">Renewed since the sign-in</span>
          ),
        header: "Signed in from",
        id: "origin",
        searchValue: (session) => signInOrigin(origins.get(session.id)) ?? "",
        width: "grow",
      },
    ],
    [origins],
  );

  return (
    <>
      <PageSummary>
        {rows.length > 0 &&
          `${rows.filter((session) => isSessionUsable(session)).length}${dashboard.operatorSessionsTruncated ? "+" : ""} open`}
      </PageSummary>
      <ConsoleDataGrid
        actions={[end]}
        columns={columns}
        detailSize="md"
        detailTitle={(session) => session.operator_username}
        empty={
          dashboard.accessError ? (
            <NotLoaded />
          ) : (
            <Empty title="No open sessions">
              {showEnded
                ? "Nobody has signed in yet."
                : "Ended sessions can be shown with the filter above."}
            </Empty>
          )
        }
        fill
        getRowId={(session) => session.id}
        itemLabel="sessions"
        loading={loading}
        onSelectedIdsChange={setSelection}
        renderExpandedRow={(session) => (
          <SessionDetails
            onEnd={canEnd(session) ? () => onEnd([session]) : null}
            origin={origins.get(session.id)}
            session={session}
          />
        )}
        rowActions={[{ ...end, label: "End session" }]}
        rows={rows}
        rowsTruncated={dashboard.operatorSessionsTruncated}
        selectedIds={selection}
        storageKey="vpsman.audit.operatorSessions"
        title="Sessions"
        toolbarActions={
          <>
            {tabs}
            <Checkbox
              checked={showEnded}
              label="Show ended"
              onChange={setShowEnded}
            />
          </>
        }
      />
    </>
  );
}

function SessionStatus({ session }: { session: OperatorSessionRecord }) {
  const state = sessionState(session);
  if (!state.tone) return <span title={state.detail}>{state.label}</span>;
  return (
    <Status detail={state.detail} tone={state.tone}>
      {state.label}
    </Status>
  );
}

function SessionDetails({
  onEnd,
  origin,
  session,
}: {
  onEnd: (() => void) | null;
  origin: Parameters<typeof signInOrigin>[0];
  session: OperatorSessionRecord;
}) {
  return (
    <div className="stack">
      <Facts
        items={[
          { label: "State", value: <SessionStatus session={session} /> },
          {
            label: "Signed in from",
            value:
              signInOrigin(origin) ??
              "Not known. It is recorded at the sign-in, and this session has renewed itself since.",
          },
          origin?.user_agent
            ? { label: "Browser reports", value: origin.user_agent }
            : null,
          {
            label: "Last renewed",
            value: <Time value={session.created_at} />,
          },
          session.revoked_at
            ? { label: "Ended", value: <Time value={session.revoked_at} /> }
            : {
                label: "Ends when unused",
                value: <Time value={session.refresh_expires_at} />,
              },
          {
            label: "Session ID",
            value: <CopyValue label="session ID" value={session.id} />,
          },
        ]}
      />
      {onEnd && (
        <div className="btnRow">
          <Button onClick={onEnd}>End session</Button>
        </div>
      )}
      {session.current && (
        <p className="muted">
          This is the browser you use now. To end it, sign out.
        </p>
      )}
    </div>
  );
}
