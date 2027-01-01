import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ConfirmationPrompt } from "../../components/ConfirmationPrompt";
import { useConsole } from "../../console/ConsoleContext";
import { errorText } from "../../errorText";
import { useListMemory } from "../../listMemory";
import type { DerivedPrivilegeMaterial } from "../../privilege";
import type { OperatorSessionRecord, OperatorView } from "../../types";
import { toast, type Fact } from "../../ui/display";
import {
  sameAccount,
  sameSession,
  signOperatorUpdate,
  signSessionEnd,
  signStatusChange,
  signTwoStepReset,
  TEAM_ACTION_LIMIT,
  touchesAdmin,
  type OperatorAccessChange,
  type OperatorStatusChange,
} from "./teamActions";

/** Some of several requested changes were refused. */
export type TeamProblem = { lines: string[]; title: string };

/** A completed action, and the ids it was refused for. */
export type FinishedAction = { refused: string[] };

type Outcome = {
  error_code?: string | null;
  error_message?: string | null;
  id: string;
  ok: boolean;
};

type Team = {
  operators: readonly OperatorView[];
  sessions: readonly OperatorSessionRecord[];
};

type Review = {
  confirmLabel: string;
  detail: ReactNode;
  done: string;
  facts?: Fact[];
  /** Whether everything shown is still as it was. */
  holds: (team: Team) => boolean;
  /** Names one entry of `send` when it was refused. */
  nameOf: (id: string) => string;
  /**
   * Signs exactly what is shown, and sends it. A signature counts only once,
   * so every try needs its own. Null: it has a single result, which is fine.
   */
  send: (material: DerivedPrivilegeMaterial) => Promise<Outcome[] | null>;
  title: string;
  tone: "danger" | "normal";
  /** Why the console has to be unlocked: "to disable alex". */
  unlock: string;
  verb: string;
};

/**
 * Changes to accounts and sessions. Each one is shown for exactly the people
 * it names, and signed for them when it is confirmed. A review is dropped when
 * somebody else changes these people or sessions underneath it.
 */
export function useTeamActions() {
  const { dashboard, privilege } = useConsole();
  const { operators: allOperators, operatorSessions } = dashboard;
  const [review, setReview] = useState<Review | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<TeamProblem | null>(null);
  const [finished, setFinished] = useState<FinishedAction | null>(null);
  const sendingRef = useRef(false);
  /** The people or sessions changed while the answer was awaited. */
  const outdatedRef = useRef(false);
  const ownId = dashboard.operator?.id;

  const close = useCallback(() => {
    setReview(null);
    setFailure(null);
  }, []);
  const drop = useCallback(() => {
    close();
    setProblem({
      lines: ["Check it before you try again."],
      title: "This was changed in the meantime",
    });
  }, [close]);
  useEffect(() => {
    const team = { operators: allOperators, sessions: operatorSessions };
    if (!review || review.holds(team)) return;
    // What was sent stays in sight until its answer is there.
    if (sendingRef.current) outdatedRef.current = true;
    else drop();
  }, [allOperators, drop, operatorSessions, review]);

  function ask(count: number, next: Review) {
    close();
    setProblem(null);
    if (count === 0) return;
    if (count > TEAM_ACTION_LIMIT) {
      setProblem({
        lines: [`Select at most ${TEAM_ACTION_LIMIT} at once.`],
        title: "Too many selected",
      });
      return;
    }
    setReview(next);
  }

  async function send(current: Review) {
    sendingRef.current = true;
    outdatedRef.current = false;
    setPending(true);
    setFailure(null);
    try {
      const material = await privilege.ensure(current.unlock);
      // Not unlocked: the question stays, nothing was sent.
      if (!material) return;
      if (outdatedRef.current) {
        drop();
        return;
      }
      const outcomes = (await current.send(material)) ?? [];
      const refused = outcomes.filter((outcome) => !outcome.ok);
      close();
      setFinished({ refused: refused.map((outcome) => outcome.id) });
      if (refused.length === 0) {
        toast({ title: current.done });
        return;
      }
      setProblem({
        lines: refused.map(
          (outcome) =>
            `${current.nameOf(outcome.id)}: ${outcome.error_message || outcome.error_code || "no answer"}`,
        ),
        title: `${refused.length} of ${outcomes.length} could not be ${current.verb}`,
      });
    } catch (reason) {
      if (outdatedRef.current) {
        close();
        setProblem({
          lines: [errorText(reason)],
          title: "This could not be finished",
        });
      } else {
        // The question stays as it was, so that it can be tried again.
        setFailure(errorText(reason));
      }
    } finally {
      sendingRef.current = false;
      setPending(false);
    }
  }

  const ownNote = (operators: readonly OperatorView[]) =>
    operators.some((operator) => operator.id === ownId)
      ? " Your own account is included: you will be signed out here as well."
      : "";

  function changeStatus(
    rows: readonly OperatorView[],
    status: OperatorStatusChange,
  ) {
    const operators = rows.filter((operator) => operator.status !== "deleted");
    const who = nameList(operators.map((operator) => operator.username));
    const words = STATUS_WORDS[status];
    ask(operators.length, {
      confirmLabel: words.button,
      detail: `${words.effect(operators)}${status === "active" ? "" : ownNote(operators)}`,
      done: `${who} ${words.done}`,
      holds: accountsHold(operators),
      nameOf: nameById(operators),
      send: async (material) => {
        const signed = await signStatusChange(material, operators, status);
        return operatorOutcomes(
          await dashboard.setOperatorStatuses(
            signed.items,
            status,
            signed.adminRisk,
          ),
        );
      },
      title: `${words.button} ${who}?`,
      tone:
        status === "active" && !touchesAdmin(operators) ? "normal" : "danger",
      unlock: `to ${words.verb} ${who}`,
      verb: words.done,
    });
  }

  function resetTwoStep(rows: readonly OperatorView[]) {
    const operators = rows.filter(
      (operator) => operator.totp_enabled && operator.status !== "deleted",
    );
    const who = nameList(operators.map((operator) => operator.username));
    ask(operators.length, {
      confirmLabel: "Reset two-step sign-in",
      detail: `The next sign-in needs only the password, until it is set up again. All sessions end now.${ownNote(operators)}`,
      done: `Two-step sign-in of ${who} reset`,
      holds: accountsHold(operators),
      nameOf: nameById(operators),
      send: async (material) => {
        const signed = await signTwoStepReset(material, operators);
        return operatorOutcomes(
          await dashboard.clearOperatorTotps(signed.items, signed.adminRisk),
        );
      },
      title: `Reset the two-step sign-in of ${who}?`,
      tone: "danger",
      unlock: `to reset the two-step sign-in of ${who}`,
      verb: "reset",
    });
  }

  /** The session of this browser is never ended here; that is signing out. */
  async function endSessions(rows: readonly OperatorSessionRecord[]) {
    const sessions = rows.filter((session) => !session.current);
    // The session history also lists those that began after this was read.
    const known = new Set(operatorSessions.map((session) => session.id));
    if (sessions.some((session) => !known.has(session.id))) {
      await dashboard.loadTeam();
    }
    const who = nameList([
      ...new Set(sessions.map((session) => session.operator_username)),
    ]);
    const what =
      sessions.length === 1
        ? `the session of ${who}`
        : `${sessions.length} sessions of ${who}`;
    ask(sessions.length, {
      confirmLabel: sessions.length === 1 ? "End session" : "End sessions",
      detail:
        "They are signed out there at once and lose unsaved work. They can sign in again.",
      done: `${capitalised(what)} ended`,
      holds: (team) =>
        sessions.every((shown) =>
          team.sessions.some((session) => sameSession(session, shown)),
        ),
      nameOf: (id) =>
        sessions.find((session) => session.id === id)?.operator_username ??
        id.slice(0, 8),
      send: async (material) => {
        const signed = await signSessionEnd(material, sessions);
        const response = await dashboard.revokeOperatorSessions(
          signed.items,
          signed.adminRisk,
        );
        return response.outcomes.map((outcome) => ({
          ...outcome,
          id: outcome.session_id,
          ok: outcome.status === "succeeded" && Boolean(outcome.result),
        }));
      },
      title: `End ${what}?`,
      tone: "danger",
      unlock: `to end ${what}`,
      verb: "ended",
    });
  }

  function update(
    operator: OperatorView,
    access: OperatorAccessChange,
    facts: Fact[],
  ) {
    const name = operator.username;
    const adminRisk = operator.role === "admin" || access.role === "admin";
    ask(1, {
      confirmLabel: "Save changes",
      detail:
        access.role === "admin" && operator.role !== "admin"
          ? `${name} can then do everything here, including managing this team.`
          : "Takes effect at once, also in sessions that are open now.",
      done: `${name} changed`,
      facts,
      holds: accountsHold([operator]),
      nameOf: () => name,
      send: async (material) => {
        await dashboard.updateOperator(
          operator.id,
          access.role,
          access.scopes,
          access.sessionRefreshTtlSecs,
          adminRisk,
          await signOperatorUpdate(material, operator, access),
        );
        return null;
      },
      title: `Save the changes to ${name}?`,
      tone: adminRisk ? "danger" : "normal",
      unlock: `to change ${name}`,
      verb: "changed",
    });
  }

  return {
    changeStatus,
    dismissProblem: () => setProblem(null),
    endSessions,
    finished,
    problem,
    prompt: review && (
      <ConfirmationPrompt
        confirmLabel={review.confirmLabel}
        detail={review.detail}
        error={failure}
        items={review.facts?.map((fact) => ({
          label: String(fact.label),
          value: fact.value,
        }))}
        onCancel={close}
        onConfirm={() => void send(review)}
        open
        pending={pending}
        title={review.title}
        tone={review.tone}
      />
    ),
    resetTwoStep,
    update,
  };
}

/** After an action, only what was refused stays selected, to try again. */
export function useSelectionAfter(
  name: string,
  finished: FinishedAction | null,
) {
  const [selection, setSelection] = useListMemory<string[]>(
    `${name}:selected`,
    NOBODY,
  );
  const handled = useRef(finished);
  useEffect(() => {
    if (finished === handled.current) return;
    handled.current = finished;
    if (finished) setSelection(finished.refused);
  }, [finished, setSelection]);
  return [selection, setSelection] as const;
}

const NOBODY: string[] = [];

/** Nobody else has changed these accounts since they were shown. */
function accountsHold(shown: readonly OperatorView[]) {
  return ({ operators }: Team) =>
    shown.every((before) =>
      operators.some((operator) => sameAccount(operator, before)),
    );
}

const STATUS_WORDS: Record<
  OperatorStatusChange,
  {
    button: string;
    done: string;
    effect: (operators: readonly OperatorView[]) => string;
    verb: string;
  }
> = {
  active: {
    button: "Enable",
    done: "enabled",
    effect: () => "They can sign in again with their old password.",
    verb: "enable",
  },
  deleted: {
    button: "Delete",
    done: "deleted",
    effect: (operators) =>
      `They are signed out everywhere and can never sign in again. This cannot be undone, and ${operators.length === 1 ? "the username stays" : "their usernames stay"} reserved. What they did stays in the activity log.`,
    verb: "delete",
  },
  disabled: {
    button: "Disable",
    done: "disabled",
    effect: () =>
      "They are signed out everywhere and cannot sign in until you enable them again.",
    verb: "disable",
  },
};

function operatorOutcomes(response: {
  outcomes: Array<{
    error_code?: string | null;
    error_message?: string | null;
    operator_id: string;
    result?: OperatorView | null;
    status: string;
  }>;
}): Outcome[] {
  return response.outcomes.map((outcome) => ({
    ...outcome,
    id: outcome.operator_id,
    ok: outcome.status === "succeeded" && Boolean(outcome.result),
  }));
}

function nameById(operators: readonly OperatorView[]) {
  return (id: string) =>
    operators.find((operator) => operator.id === id)?.username ??
    id.slice(0, 8);
}

/** "alex", "alex and bob", "alex, bob and 3 more". */
function nameList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

function capitalised(text: string): string {
  return text.replace(/^./, (first) => first.toUpperCase());
}
