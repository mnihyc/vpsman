import { Plus, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { LoadProblem, NotLoaded } from "../../components/LoadProblem";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation } from "../../console/navigation";
import { useListMemory, useTableMemory } from "../../listMemory";
import type { OperatorView } from "../../types";
import { Button, Checkbox, IconButton } from "../../ui/controls";
import { Empty, Notice, Status, Time } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { PageActions, PageSummary } from "../../ui/page";
import { AddOperatorSheet } from "./AddOperatorSheet";
import { OperatorSheet, TwoStepState } from "./OperatorSheet";
import { hasDefaultPermissions, roleLabel } from "./permissions";
import { ResetPasswordDialog } from "./ResetPasswordDialog";
import { accessByOperator, signInOrigin, type OperatorAccess } from "./sessions";
import { SessionsTable } from "./SessionsTable";
import { useRouteItem } from "./useRouteItem";
import {
  useSelectionAfter,
  useTeamActions,
  type FinishedAction,
} from "./useTeamActions";

/** The people, or where they are signed in: two pages with the same actions. */
export function TeamPage() {
  const { dashboard, permissions } = useConsole();
  const { route } = useNavigation();
  const item = useRouteItem("Access", "operators", route.tab);
  const actions = useTeamActions();
  const [adding, setAdding] = useState(false);
  const [resetting, setResetting] = useState<OperatorView | null>(null);
  const { operatorAuthEvents, operators, operatorSessions } = dashboard;
  const access = useMemo(
    () => accessByOperator(operators, operatorSessions, operatorAuthEvents),
    [operatorAuthEvents, operatorSessions, operators],
  );
  if (!permissions.admin) {
    return (
      <Empty title="Only admins can see the team">
        Your own sessions and two-step sign-in are under My account.
      </Empty>
    );
  }

  const loading = dashboard.accessLoading;
  const refresh = () => void dashboard.loadTeam();
  const sessionOwner = route.tab?.startsWith("sessions-")
    ? route.tab.slice("sessions-".length)
    : null;
  const people = route.tab !== "sessions" && sessionOwner === null;
  const rowActions = teamRowActions({
    access,
    actions,
    onOpen: item.open,
    onResetPassword: setResetting,
  });
  const open = item.id
    ? operators.find((operator) => operator.id === item.id)
    : undefined;

  return (
    <>
      <PageActions>
        <IconButton
          busy={loading}
          icon={RefreshCw}
          label="Refresh"
          onClick={refresh}
        />
        {people && (
          <Button
            icon={Plus}
            iconOnPhone
            onClick={() => setAdding(true)}
            variant="primary"
          >
            Add operator
          </Button>
        )}
      </PageActions>
      <LoadProblem
        error={dashboard.accessError}
        busy={loading}
        onRetry={refresh}
      />
      {actions.problem && (
        <div className="pageNotice">
          <Notice
            onDismiss={actions.dismissProblem}
            title={actions.problem.title}
            tone="bad"
          >
            {actions.problem.lines.join(" ")}
          </Notice>
        </div>
      )}
      {people ? (
        <PeopleTable
          access={access}
          loading={loading}
          onOpen={item.open}
          finished={actions.finished}
          rowActions={rowActions}
        />
      ) : (
        <SessionsTable
          ownerId={sessionOwner}
          loading={loading}
          onEnd={actions.endSessions}
          finished={actions.finished}
        />
      )}
      {open && (
        <OperatorSheet
          access={access.get(open.id)}
          actions={actions}
          key={open.id}
          onClose={item.close}
          onResetPassword={() => setResetting(open)}
          operator={open}
          own={open.id === dashboard.operator?.id}
          signInsUnavailable={!!dashboard.operatorSignInsError}
        />
      )}
      {item.id && !open && operators.length > 0 && (
        <Sheet onClose={item.close} open title="Account">
          <Empty title="This account does not exist">
            The link is wrong, or it belongs to another control plane.
          </Empty>
        </Sheet>
      )}
      {resetting && (
        <ResetPasswordDialog
          onClose={() => setResetting(null)}
          operator={resetting}
        />
      )}
      {actions.prompt}
      <AddOperatorSheet onClose={() => setAdding(false)} open={adding} />
    </>
  );
}

function teamRowActions({
  access,
  actions,
  onOpen,
  onResetPassword,
}: {
  access: ReadonlyMap<string, OperatorAccess>;
  actions: ReturnType<typeof useTeamActions>;
  onOpen: (id: string) => void;
  onResetPassword: (operator: OperatorView) => void;
}): ConsoleDataGridAction<OperatorView>[] {
  const endable = (rows: OperatorView[]) =>
    rows.flatMap(
      (operator) =>
        access
          .get(operator.id)
          ?.sessions.filter((session) => !session.current) ?? [],
    );
  const gone = (rows: OperatorView[]) =>
    rows.every((operator) => operator.status === "deleted");
  return [
    { label: "Open", onSelect: ([operator]) => onOpen(operator.id) },
    {
      hidden: gone,
      label: "Reset password",
      onSelect: ([operator]) => onResetPassword(operator),
    },
    {
      hidden: (rows) =>
        gone(rows) || !rows.some((operator) => operator.totp_enabled),
      label: "Reset two-step sign-in",
      onSelect: (rows) => actions.resetTwoStep(rows),
    },
    {
      hidden: (rows) => endable(rows).length === 0,
      label: "End all sessions",
      onSelect: (rows) => actions.endSessions(endable(rows)),
    },
    {
      hidden: (rows) => !rows.some((row) => row.status === "disabled"),
      label: "Enable",
      onSelect: (rows) =>
        actions.changeStatus(
          rows.filter((row) => row.status === "disabled"),
          "active",
        ),
      separatorBefore: true,
    },
    {
      hidden: (rows) => !rows.some((row) => row.status === "active"),
      label: "Disable",
      onSelect: (rows) =>
        actions.changeStatus(
          rows.filter((row) => row.status === "active"),
          "disabled",
        ),
      separatorBefore: true,
      tone: "danger",
    },
    {
      hidden: gone,
      label: "Delete",
      onSelect: (rows) => actions.changeStatus(rows, "deleted"),
      tone: "danger",
    },
  ];
}

const SINGLE_ONLY = new Set(["Open", "Reset password"]);

function PeopleTable({
  access,
  loading,
  onOpen,
  finished,
  rowActions,
}: {
  access: ReadonlyMap<string, OperatorAccess>;
  loading: boolean;
  onOpen: (id: string) => void;
  finished: FinishedAction | null;
  rowActions: ConsoleDataGridAction<OperatorView>[];
}) {
  const { dashboard } = useConsole();
  const { href } = useNavigation();
  const [showDeleted, setShowDeleted] = useListMemory("team:deleted", false);
  // The sessions are searched by the same names.
  const { onSearchChange, search } = useTableMemory("team");
  const [selection, setSelection] = useSelectionAfter("team", finished);
  const ownId = dashboard.operator?.id;
  const signInsUnavailable = !!dashboard.operatorSignInsError;
  const sessionsUnavailable = !!dashboard.operatorSessionsError;
  const all = dashboard.operators;
  const deleted = all.filter(
    (operator) => operator.status === "deleted",
  ).length;
  const rows = useMemo(
    () =>
      showDeleted
        ? all
        : all.filter((operator) => operator.status !== "deleted"),
    [all, showDeleted],
  );

  const columns = useMemo<ConsoleDataGridColumn<OperatorView>[]>(
    () => [
      {
        cell: (operator) => (
          <>
            {operator.username}
            {operator.id === ownId && <span className="muted"> you</span>}
          </>
        ),
        header: "Name",
        id: "name",
        searchValue: (operator) => `${operator.username} ${operator.id}`,
        sortValue: (operator) => operator.username,
        width: "fit",
      },
      {
        cell: (operator) => (
          <>
            {roleLabel(operator.role)}
            {!hasDefaultPermissions(operator.role, operator.scopes) && (
              <span className="muted"> own permissions</span>
            )}
          </>
        ),
        header: "Role",
        id: "role",
        searchValue: (operator) =>
          `${roleLabel(operator.role)} ${operator.scopes.join(" ")}`,
        sortValue: (operator) => operator.role,
        width: "fit",
      },
      {
        cell: (operator) => <TwoStepState operator={operator} />,
        header: "Two-step sign-in",
        hideBelow: 672,
        id: "two_step",
        mobileValue: true,
        searchValue: (operator) => (operator.totp_enabled ? "On" : "Off"),
        width: "fit",
      },
      {
        align: "end",
        cell: (operator) => {
          if (sessionsUnavailable)
            return <span className="muted">Unknown</span>;
          return access.get(operator.id)?.sessions.length ?? 0;
        },
        header: "Sessions",
        headerTitle: "Browsers where this person is signed in",
        hideBelow: 877,
        id: "sessions",
        mobileValue: true,
        sortValue: (operator) => access.get(operator.id)?.sessions.length ?? 0,
        width: "fit",
      },
      {
        cell: (operator) => {
          const last = access.get(operator.id)?.lastSignIn;
          if (last) return <Time value={last.created_at} />;
          return (
            <span className="muted">
              {signInsUnavailable ? "Unknown" : "No sign-in on record"}
            </span>
          );
        },
        header: "Last sign-in",
        hideBelow: 809,
        id: "last_sign_in",
        mobileValue: true,
        sortValue: (operator) =>
          access.get(operator.id)?.lastSignIn?.created_at ?? "",
        width: "fit",
      },
      {
        cell: (operator) =>
          signInOrigin(access.get(operator.id)?.lastSignIn ?? undefined) ?? (
            <span className="muted">–</span>
          ),
        header: "Signed in from",
        hideBelow: 900,
        id: "origin",
        searchValue: (operator) =>
          signInOrigin(access.get(operator.id)?.lastSignIn ?? undefined) ?? "",
        width: "grow",
      },
      {
        cell: (operator) => <Time value={operator.created_at} />,
        header: "Added",
        hideBelow: 1300,
        id: "added",
        sortValue: (operator) => operator.created_at,
        width: "fit",
      },
      {
        cell: (operator) =>
          operator.status === "active" ? (
            <Status tone="ok">Active</Status>
          ) : (
            <Status tone="off">
              {operator.status === "disabled" ? "Disabled" : "Deleted"}
            </Status>
          ),
        header: "State",
        id: "state",
        mobileState: true,
        searchValue: (operator) => operator.status,
        width: "fit",
      },
    ],
    [access, ownId, sessionsUnavailable, signInsUnavailable],
  );

  return (
    <>
      <PageSummary>
        {rows.length > 0 &&
          `${rows.length} ${rows.length === 1 ? "person" : "people"}`}
      </PageSummary>
      <ConsoleDataGrid
        actions={rowActions.filter((action) => !SINGLE_ONLY.has(action.label))}
        columns={columns}
        empty={dashboard.accessError ? <NotLoaded /> : undefined}
        fill
        getRowId={(operator) => operator.id}
        itemLabel="people"
        loading={loading}
        onOpenRow={(operator) => onOpen(operator.id)}
        onSearchChange={onSearchChange}
        onSelectedIdsChange={setSelection}
        rowActions={rowActions}
        rowHref={(operator) =>
          href("Access", "operators", { item: operator.id })
        }
        rows={rows}
        search={search}
        selectedIds={selection}
        storageKey="vpsman.system.users"
        title="Team"
        toolbarActions={
          deleted > 0 && (
            <Checkbox
              checked={showDeleted}
              label={`Show ${deleted} deleted`}
              onChange={setShowDeleted}
            />
          )
        }
      />
    </>
  );
}
