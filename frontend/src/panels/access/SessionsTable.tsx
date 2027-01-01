import { LogOut } from "lucide-react";
import { useMemo } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useEvidenceSearch } from "../../hooks/useEvidenceSearch";
import { useNavigation } from "../../console/navigation";
import { LoadProblem, NotLoaded } from "../../components/LoadProblem";
import { useConsole } from "../../console/ConsoleContext";
import { useListMemory, useTableMemory } from "../../listMemory";
import type { OperatorSessionRecord } from "../../types";
import { Button, Checkbox } from "../../ui/controls";
import { CopyValue, Empty, Facts, Status, Time } from "../../ui/display";
import { PageSummary } from "../../ui/page";
import {
  compareTimes,
  isSessionUsable,
  sessionState,
  sessionOrigin,
  signInOrigin,
  signInsBySession,
} from "./sessions";
import { useSelectionAfter, type FinishedAction } from "./useTeamActions";

/** Every open session of the team, and on request the ended ones. */
export function SessionsTable({
  loading,
  onEnd,
  finished,
  ownerId,
}: {
  loading: boolean;
  onEnd: (sessions: OperatorSessionRecord[]) => void;
  finished: FinishedAction | null;
  ownerId: string | null;
}) {
  const { dashboard } = useConsole();
  const [showEnded, setShowEnded] = useListMemory("team:ended", false);
  // The people are searched by the same names.
  const { onSearchChange, search } = useTableMemory("team");
  const [selection, setSelection] = useSelectionAfter("sessions", finished);
  const all = dashboard.operatorSessions;
  const origins = useMemo(
    () => signInsBySession(dashboard.operatorAuthEvents),
    [dashboard.operatorAuthEvents],
  );
  const { setTab } = useNavigation();
  const operator = dashboard.operators.find((row) => row.id === ownerId);
  const history = useEvidenceSearch<OperatorSessionRecord>(
    "/api/v1/operator-sessions/search",
    "Search retained sessions by name, address or ID. Try state = ended or renewed >= now-7d.",
    ownerId ? "operator = " + JSON.stringify(ownerId) : null,
    { enabled: showEnded, accountHistory: true, source: all },
  );
  const open = useMemo(
    () =>
      all
        .filter(
          (session) =>
            (!ownerId || session.operator_id === ownerId) &&
            isSessionUsable(session),
        )
        .sort((left, right) => compareTimes(right.created_at, left.created_at)),
    [all, ownerId],
  );
  const rows = showEnded ? history.rows : open;
  const remote = showEnded ? history.remote : undefined;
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
    sameAs: "End session",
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
        headerTitle:
          "A session renews itself about once a day while it is used",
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
          signInOrigin(sessionOrigin(session, origins)) ?? (
            <span className="muted">Sign-in details unavailable</span>
          ),
        header: "Signed in from",
        id: "origin",
        searchValue: (session) =>
          signInOrigin(sessionOrigin(session, origins)) ?? "",
        width: "grow",
        sortValue: (session) =>
          sessionOrigin(session, origins)?.remote_ip ?? "",
      },
    ],
    [origins],
  );

  return (
    <>
      <PageSummary>
        {!loading && !dashboard.operatorSessionsError && `${open.length} open`}
      </PageSummary>
      {remote && (
        <LoadProblem
          available={history.available}
          error={remote.queryError ? null : remote.error}
          what="session history"
          onRetry={history.refresh}
        />
      )}
      <ConsoleDataGrid
        pageResetKey={JSON.stringify([ownerId, showEnded])}
        defaultSorting={[{ id: "renewed", desc: true }]}
        actions={[end]}
        columns={columns}
        detailSize="md"
        detailTitle={(session) => session.operator_username}
        empty={
          (
            showEnded ? history.remote.error : dashboard.operatorSessionsError
          ) ? (
            <NotLoaded />
          ) : (
            <Empty
              title={showEnded ? "No sessions on record" : "No open sessions"}
            >
              {showEnded
                ? "No sign-ins have been retained for this selection."
                : "Ended sessions can be shown with the filter above."}
            </Empty>
          )
        }
        fill
        getRowId={(session) => session.id}
        itemLabel="sessions"
        loading={
          showEnded ? !history.available && !history.remote.error : loading
        }
        onSearchChange={onSearchChange}
        onSelectedIdsChange={setSelection}
        renderExpandedRow={(session) => (
          <SessionDetails
            origin={sessionOrigin(session, origins)}
            session={session}
          />
        )}
        rowActions={[
          {
            ...end,
            hidden: ([session]) => !isSessionUsable(session),
            label: "End session",
            quick: LogOut,
          },
        ]}
        rows={rows}
        remote={remote}
        search={search}
        selectedIds={selection}
        storageKey="vpsman.audit.operatorSessions"
        title="Sessions"
        toolbarActions={
          <>
            {ownerId && (
              <Button onClick={() => setTab("sessions")} size="sm">
                {operator?.username ?? ownerId} · Show everyone
              </Button>
            )}
            <Checkbox
              checked={showEnded}
              label="Show ended"
              onChange={(value) => {
                setSelection([]);
                setShowEnded(value);
              }}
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
  origin,
  session,
}: {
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
              "No sign-in details retained for this session. A renewal can have a different session ID.",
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
      {session.current && (
        <p className="muted">
          This is the browser you use now. To end it, sign out.
        </p>
      )}
    </div>
  );
}
