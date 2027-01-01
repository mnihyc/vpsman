import { Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { RouteButton, RouteLink } from "../../console/navigation";
import { useDiscard } from "../../hooks/useDiscard";
import type { OperatorView } from "../../types";
import { Button, IconButton } from "../../ui/controls";
import { Facts, Notice, Status, Time, type Fact } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { ListRow } from "../../ui/page";
import {
  accessChange,
  accessDraftOf,
  accessProblems,
  sameAccess,
  type AccessDraft,
  type AccessProblems,
} from "./accessDraft";
import { AccessEditor } from "./AccessEditor";
import { describePermissions, roleLabel, secsToDays } from "./permissions";
import {
  groupSignIns,
  sessionState,
  sessionOrigin,
  signInOrigin,
  signInResult,
  signInsBySession,
  type OperatorAccess,
} from "./sessions";
import type { useTeamActions } from "./useTeamActions";

const SHOWN = 5;

export function OperatorSheet({
  access,
  actions,
  onClose,
  onResetPassword,
  operator,
  own,
  signInsUnavailable,
}: {
  access: OperatorAccess | undefined;
  actions: ReturnType<typeof useTeamActions>;
  onClose: () => void;
  onResetPassword: () => void;
  operator: OperatorView;
  own: boolean;
  /** Only the newest sign-ins of the whole team are loaded. */
  signInsUnavailable: boolean;
}) {
  const deleted = operator.status === "deleted";
  const disabled = operator.status === "disabled";
  const current = useMemo(() => accessDraftOf(operator), [operator]);
  const [base, setBase] = useState(current);
  const [draft, setDraft] = useState(current);
  const [problems, setProblems] = useState<AccessProblems>({});
  const changed = !sameAccess(draft, current);
  const changedElsewhere = !sameAccess(base, current) && changed;
  const discard = useDiscard({
    detail: "The account stays as it is.",
    dirty: changed,
    title: `Discard your changes to ${operator.username}?`,
    unsaved: `The changes to ${operator.username} have not been saved.`,
  });

  // New values from the control plane are taken over unless something here
  // has been edited; an unfinished edit is never replaced.
  useEffect(() => {
    if (sameAccess(base, current)) return;
    if (sameAccess(draft, base) || sameAccess(draft, current)) {
      setBase(current);
      setDraft(current);
    }
  }, [base, current, draft]);

  function save() {
    const found = accessProblems(draft);
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    const change = accessChange(draft);
    actions.update(operator, change, changeFacts(operator, draft));
  }

  const sessions = access?.sessions ?? [];
  const endable = sessions.filter((session) => !session.current);
  const signIns = groupSignIns(access?.events ?? []);
  const origins = signInsBySession(access?.events ?? []);
  const lastSignInUnknown = signInsUnavailable
    ? "Unknown"
    : "No sign-in on record";
  return (
    <Sheet
      actions={
        !deleted && (
          <IconButton
            icon={Trash2}
            label="Delete"
            onClick={() => actions.changeStatus([operator], "deleted")}
          />
        )
      }
      description={[
        own && "This is you.",
        disabled && "Disabled, cannot sign in.",
        deleted && "Deleted. The username stays reserved.",
      ]
        .filter(Boolean)
        .join(" ")}
      footer={
        !deleted && (
          <>
            <span data-align="start">
              <Button
                onClick={() =>
                  actions.changeStatus(
                    [operator],
                    disabled ? "active" : "disabled",
                  )
                }
              >
                {disabled ? "Enable" : "Disable"}
              </Button>
            </span>
            <Button onClick={() => void discard(onClose)}>Cancel</Button>
            <Button
              disabledReason={!changed && "Nothing has changed"}
              onClick={save}
              variant="primary"
            >
              Save changes
            </Button>
          </>
        )
      }
      keepOnOutsideClick={changed}
      onClose={() => void discard(onClose)}
      onOpenAutoFocus={(event) => {
        // Something to read first, not a form to fill in.
        event.preventDefault();
        (event.target as HTMLElement).focus({ preventScroll: true });
      }}
      open
      size="lg"
      title={operator.username}
    >
      <div className="stack" data-gap="lg">
        {changedElsewhere && (
          <Notice
            action={
              <Button
                onClick={() => {
                  setBase(current);
                  setDraft(current);
                }}
                size="sm"
              >
                Use the saved values
              </Button>
            }
            title="This account was changed in the meantime"
            tone="warn"
          >
            Your edit is still here. Saving it replaces the newer values.
          </Notice>
        )}
        <section aria-label="Role and permissions" className="stack">
          <h3>Role and permissions</h3>
          <AccessEditor
            disabled={deleted}
            draft={draft}
            onChange={(next) => {
              setDraft(next);
              setProblems({});
            }}
            problems={problems}
          />
        </section>
        <section aria-label="Sign-in" className="stack">
          <h3>Sign-in</h3>
          <Facts
            items={[
              {
                label: "Two-step sign-in",
                value: <TwoStepState operator={operator} />,
              },
              {
                label: "Last sign-in",
                value: access?.lastSignIn ? (
                  <>
                    <Time value={access.lastSignIn.created_at} />
                    {signInOrigin(access.lastSignIn) &&
                      `, ${signInOrigin(access.lastSignIn)}`}
                  </>
                ) : (
                  lastSignInUnknown
                ),
              },
              { label: "Added", value: <Time value={operator.created_at} /> },
            ]}
          />
          {!deleted && (
            <div className="btnRow">
              <Button onClick={onResetPassword}>Reset password</Button>
              {operator.totp_enabled && (
                <Button onClick={() => actions.resetTwoStep([operator])}>
                  Reset two-step sign-in
                </Button>
              )}
            </div>
          )}
        </section>
        {sessions.length > 0 && (
          <section aria-label="Sessions" className="stack" data-gap="sm">
            <div className="sectionHead">
              <h3>Sessions</h3>
              {endable.length > 1 && (
                <Button onClick={() => actions.endSessions(endable)} size="sm">
                  End all
                </Button>
              )}
            </div>
            <div className="listRows">
              {sessions.slice(0, SHOWN).map((session) => {
                const state = sessionState(session);
                return (
                  <ListRow
                    detail={
                      signInOrigin(sessionOrigin(session, origins)) ??
                      "Sign-in details unavailable"
                    }
                    key={session.id}
                    meta={<Time value={session.created_at} />}
                    title={state.label}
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
            {sessions.length > SHOWN && (
              <RouteLink
                subpage="operators"
                tab={`sessions-${operator.id}`}
                view="Access"
              >
                {`All ${sessions.length} sessions`}
              </RouteLink>
            )}
          </section>
        )}
        {signIns.length > 0 && (
          <section aria-label="Recent sign-ins" className="stack" data-gap="sm">
            <h3>Recent sign-ins</h3>
            <div className="listRows">
              {signIns.slice(0, SHOWN).map(({ count, event }) => {
                const result = signInResult(event);
                return (
                  <ListRow
                    detail={signInOrigin(event) ?? "Origin not recorded"}
                    key={event.id}
                    meta={<Time value={event.created_at} />}
                    title={
                      result.tone ? (
                        <Status tone={result.tone}>
                          {result.label}
                          {count > 1 && `, ${count} times`}
                        </Status>
                      ) : (
                        result.label
                      )
                    }
                  />
                );
              })}
            </div>
          </section>
        )}
        <RouteButton
          variant="link"
          subpage="events"
          tab={`person:${operator.id}`}
          view="Audit"
        >
          {`Everything ${operator.username} did`}
        </RouteButton>
      </div>
    </Sheet>
  );
}

export function TwoStepState({ operator }: { operator: OperatorView }) {
  if (operator.totp_enabled) return <>On</>;
  return operator.role === "admin" && operator.status === "active" ? (
    <Status
      detail="Recommended for everyone who can change the team."
      tone="warn"
    >
      Off, recommended for admins
    </Status>
  ) : (
    <span className="muted">Off</span>
  );
}

/** What a save changes, each with the value it replaces. */
function changeFacts(operator: OperatorView, draft: AccessDraft): Fact[] {
  const change = accessChange(draft);
  const facts: Fact[] = [];
  const add = (label: string, next: string, old: string) => {
    if (next !== old) facts.push({ label, value: `${next} (was ${old})` });
  };
  add("Role", roleLabel(change.role), roleLabel(operator.role));
  const permissions = (role: string, chosen: readonly string[] | null) =>
    chosen === null
      ? `defaults of ${roleLabel(role)}`
      : describePermissions(role, chosen);
  const before = accessDraftOf(operator);
  add(
    "Permissions",
    permissions(draft.role, draft.chosen),
    permissions(operator.role, before.chosen),
  );
  if (draft.chosen !== null) {
    const old = new Set(operator.scopes);
    const next = new Set(draft.chosen);
    const added = draft.chosen.filter((scope) => !old.has(scope));
    const removed = operator.scopes.filter((scope) => !next.has(scope));
    if (added.length > 0)
      facts.push({ label: "Added", value: added.join(", ") });
    if (removed.length > 0) {
      facts.push({ label: "Removed", value: removed.join(", ") });
    }
  }
  add(
    "Stay signed in for",
    `${draft.days.trim()} days`,
    `${secsToDays(operator.session_refresh_ttl_secs)} days`,
  );
  return facts;
}
