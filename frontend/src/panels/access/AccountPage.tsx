import { LogOut, RefreshCw } from "lucide-react";
import { useState } from "react";
import { LoadProblem } from "../../components/LoadProblem";
import { useConfirm } from "../../console/confirm";
import { useConsole } from "../../console/ConsoleContext";
import type { OperatorView } from "../../types";
import { Button, IconButton } from "../../ui/controls";
import {
  Facts,
  LoadingRows,
  Notice,
  Status,
  Time,
  toast,
} from "../../ui/display";
import { ListRow, PageActions, PageSummary, Section } from "../../ui/page";
import { clearPrivilegeVault, hasPrivilegeVault } from "../../vault";
import {
  EVERYTHING,
  hasDefaultPermissions,
  PERMISSION_AREAS,
  roleLabel,
  ROLES,
  unnamedPermissions,
} from "./permissions";
import {
  accessByOperator,
  sessionOrigin,
  sessionState,
  signInOrigin,
  signInsBySession,
} from "./sessions";
import { TwoStepOffDialog, TwoStepSetupDialog } from "./TwoStepDialogs";
import { useTeamActions } from "./useTeamActions";

/** Everything about the person who is signed in. Open to every role. */
export function AccountPage() {
  const { dashboard, signOut } = useConsole();
  const operator = dashboard.operator;
  const loading = dashboard.accessLoading;
  const refresh = () => void dashboard.loadAccount();
  return (
    <>
      <PageSummary>
        {operator && `${operator.username}, ${roleLabel(operator.role)}`}
      </PageSummary>
      <PageActions>
        <IconButton
          busy={loading}
          icon={RefreshCw}
          label="Refresh"
          onClick={refresh}
        />
        <Button icon={LogOut} onClick={signOut}>
          Sign out
        </Button>
      </PageActions>
      <LoadProblem
        error={dashboard.accessError}
        busy={loading}
        onRetry={refresh}
      />
      {operator ? (
        <>
          <TwoStepSection key={operator.id} operator={operator} />
          <UnlockSection />
          <SessionsSection operator={operator} />
          <PermissionsSection operator={operator} />
        </>
      ) : (
        loading && <LoadingRows label="Loading your account" />
      )}
    </>
  );
}

function TwoStepSection({ operator }: { operator: OperatorView }) {
  const [open, setOpen] = useState(false);
  const on = operator.totp_enabled;
  const close = () => setOpen(false);
  return (
    <Section
      actions={
        <Button
          onClick={() => setOpen(true)}
          variant={on || operator.role !== "admin" ? "default" : "primary"}
        >
          {on ? "Turn off" : "Set up"}
        </Button>
      }
      description={
        on
          ? "Signing in needs your password and a code from your phone."
          : operator.role === "admin"
            ? "Off. Recommended for admins: signing in then also needs a code from your phone."
            : "Off. Signing in can also ask for a code from your phone."
      }
      reading
      title="Two-step sign-in"
    >
      {open &&
        (on ? (
          <TwoStepOffDialog onClose={close} />
        ) : (
          <TwoStepSetupDialog onClose={close} />
        ))}
    </Section>
  );
}

function UnlockSection() {
  const { privilege } = useConsole();
  const confirm = useConfirm();
  // Saving happens in the unlock dialog, which also changes the material.
  const [removed, setRemoved] = useState(0);
  const saved = hasPrivilegeVault();
  const unlocked = privilege.material !== null;

  function lock() {
    void confirm({
      confirmLabel: "Lock",
      detail: saved
        ? "To unlock again you need your passphrase, or the super password and salt."
        : "To unlock again you need the super password and salt.",
      run: privilege.lock,
      title: "Lock sensitive actions?",
    });
  }

  function remove() {
    void confirm({
      confirmLabel: "Remove saved unlock",
      detail:
        "This also locks the console. Unlocking on this browser then needs the super password and salt again.",
      run: async () => {
        clearPrivilegeVault();
        await privilege.setMaterial(null);
        setRemoved(removed + 1);
        toast({ title: "Saved unlock removed" });
      },
      title: "Remove the saved unlock from this browser?",
      tone: "danger",
    });
  }

  return (
    <Section
      actions={
        <div className="btnRow">
          {saved && <Button onClick={remove}>Remove saved unlock</Button>}
          <Button onClick={unlocked ? lock : privilege.openUnlock}>
            {unlocked ? "Lock" : "Unlock"}
          </Button>
        </div>
      }
      description={
        unlocked
          ? "Unlocked on this browser until you lock it or sign out."
          : "Locked. Running jobs and changing servers, keys or the team asks for the super password first."
      }
      reading
      title="Sensitive actions"
    >
      {saved && (
        <p className="muted">
          The super password is saved on this browser, protected by your
          passphrase.
        </p>
      )}
    </Section>
  );
}

function SessionsSection({ operator }: { operator: OperatorView }) {
  const { dashboard, permissions } = useConsole();
  const actions = useTeamActions();
  const access = accessByOperator(
    [operator],
    dashboard.operatorSessions,
    dashboard.operatorAuthEvents,
  ).get(operator.id);
  const sessions = access?.sessions ?? [];
  const origins = signInsBySession(dashboard.operatorAuthEvents);
  const others = sessions.filter((session) => !session.current);
  return (
    <Section
      actions={
        others.length > 1 &&
        !dashboard.operatorSessionsError && (
          <Button onClick={() => actions.endSessions(others)}>
            End all others
          </Button>
        )
      }
      description={
        permissions.admin
          ? "Where you are signed in. A session renews itself while it is used."
          : "You are signed in on this browser. Admins can see and end your other sessions."
      }
      reading
      title="Sessions"
    >
      {actions.problem && (
        <Notice
          onDismiss={actions.dismissProblem}
          title={actions.problem.title}
          tone="bad"
        >
          {actions.problem.lines.join(" ")}
        </Notice>
      )}
      {sessions.length === 0 &&
        permissions.admin &&
        dashboard.accessLoading && (
          <LoadingRows label="Loading your sessions" rows={2} />
        )}
      {permissions.admin &&
        !dashboard.accessLoading &&
        !dashboard.operatorSessionsError &&
        !sessions.some((session) => session.current) && (
          <p className="muted">
            This browser is signed in. Refresh to see the current session.
          </p>
        )}
      {sessions.length > 0 && (
        <div className="listRows">
          {sessions.map((session) => {
            const state = sessionState(session);
            return (
              <ListRow
                detail={
                  signInOrigin(sessionOrigin(session, origins)) ??
                  "Sign-in details unavailable"
                }
                key={session.id}
                meta={<Time value={session.created_at} />}
                title={
                  state.tone ? (
                    <Status tone={state.tone}>{state.label}</Status>
                  ) : (
                    state.label
                  )
                }
                trailing={
                  !session.current && (
                    <Button
                      onClick={() => actions.endSessions([session])}
                      size="sm"
                    >
                      End
                    </Button>
                  )
                }
              />
            );
          })}
        </div>
      )}
      {actions.prompt}
    </Section>
  );
}

function PermissionsSection({ operator }: { operator: OperatorView }) {
  const role = ROLES.find((option) => option.value === operator.role);
  const standard = hasDefaultPermissions(operator.role, operator.scopes);
  const everything = operator.scopes.includes(EVERYTHING);
  const areas = (kind: "change" | "view") =>
    PERMISSION_AREAS.filter((area) => {
      const scope = area[kind];
      return scope !== null && operator.scopes.includes(scope);
    })
      .map((area) => area.label)
      .join(", ") || "Nothing";
  const others = unnamedPermissions(operator.scopes);
  return (
    <Section
      description={role?.description}
      reading
      title={`You are ${operator.role === "viewer" ? "a" : "an"} ${roleLabel(operator.role).toLowerCase()}`}
    >
      {!standard && !everything && (
        <Facts
          items={[
            { label: "You can see", value: areas("view") },
            { label: "You can change", value: areas("change") },
            others.length > 0 && { label: "Also", value: others.join(", ") },
          ]}
        />
      )}
    </Section>
  );
}
