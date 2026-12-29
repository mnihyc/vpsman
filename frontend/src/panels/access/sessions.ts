import type {
  OperatorAuthEventRecord,
  OperatorSessionRecord,
  OperatorView,
} from "../../types";
import type { Tone } from "../../ui/display";
import { timestampMillis } from "../../utils";

function isPast(value: string, now: number): boolean {
  const time = timestampMillis(value);
  return Number.isFinite(time) && time <= now;
}

/** Whether a session can still be used, at once or after renewing itself. */
export function isSessionUsable(
  session: Pick<OperatorSessionRecord, "refresh_expires_at" | "revoked">,
  now = Date.now(),
): boolean {
  return !session.revoked && !isPast(session.refresh_expires_at, now);
}

export type SessionState = {
  detail: string;
  label: string;
  tone: Tone | null;
};

export function sessionState(
  session: OperatorSessionRecord,
  now = Date.now(),
): SessionState {
  if (session.revoked) {
    return {
      detail: "Signed out, ended by an admin, or replaced when it was renewed.",
      label: "Ended",
      tone: "off",
    };
  }
  if (isPast(session.refresh_expires_at, now)) {
    return {
      detail: "It was not used in time and can no longer be renewed.",
      label: "Expired",
      tone: "off",
    };
  }
  if (session.current) {
    return {
      detail: "The one you use now.",
      label: "This browser",
      tone: "info",
    };
  }
  return isPast(session.expires_at, now)
    ? {
        detail:
          "Not in use at the moment. It renews itself with the next click.",
        label: "Idle",
        tone: null,
      }
    : { detail: "Used recently.", label: "Active", tone: "ok" };
}

/** "Chrome on a computer". Null when the browser did not say. */
export function deviceLabel(
  userAgent: string | null | undefined,
): string | null {
  const agent = userAgent?.toLowerCase();
  if (!agent) return null;
  const program = PROGRAMS.find(([token]) => agent.includes(token))?.[1];
  if (agent.includes("curl/")) return "curl";
  const phone = /mobile|android|iphone/.test(agent);
  return `${program ?? "Unknown browser"} on a ${phone ? "phone" : "computer"}`;
}

const PROGRAMS: ReadonlyArray<readonly [token: string, name: string]> = [
  ["playwright", "Playwright"],
  ["edg/", "Edge"],
  ["chrome/", "Chrome"],
  ["chromium/", "Chrome"],
  ["firefox/", "Firefox"],
  ["safari/", "Safari"],
];

/**
 * Where a session was signed in. The control plane records this for the
 * sign-in only; a session that renewed itself since then has no record.
 */
export function signInsBySession(
  events: readonly OperatorAuthEventRecord[],
): ReadonlyMap<string, OperatorAuthEventRecord> {
  return new Map(
    [...events]
      .filter(
        (event) => event.session_id !== null && event.result === "success",
      )
      // The newest event wins, and Map keeps the last entry of a key.
      .sort((left, right) => compareTimes(left.created_at, right.created_at))
      .map((event) => [event.session_id as string, event]),
  );
}

export function sessionOrigin(
  session: OperatorSessionRecord,
  events: ReadonlyMap<string, OperatorAuthEventRecord>,
) {
  const logged = events.get(session.id);
  if (logged && logged.operator_id === session.operator_id) return logged;
  if (!session.sign_in_ip && !session.sign_in_user_agent) return undefined;
  return {
    remote_ip: session.sign_in_ip ?? null,
    user_agent: session.sign_in_user_agent ?? null,
  };
}

export function signInOrigin(
  event: Pick<OperatorAuthEventRecord, "user_agent" | "remote_ip"> | undefined,
): string | null {
  if (!event) return null;
  return (
    [deviceLabel(event.user_agent), event.remote_ip]
      .filter(Boolean)
      .join(", ") || null
  );
}

export function compareTimes(left: string, right: string): number {
  return timestampMillis(left) - timestampMillis(right);
}

export type OperatorAccess = {
  /** Sign-ins of this account, newest first, failed ones included. */
  events: OperatorAuthEventRecord[];
  lastSignIn: OperatorAuthEventRecord | null;
  /** Sessions that can still be used, newest first. */
  sessions: OperatorSessionRecord[];
};

export function accessByOperator(
  operators: readonly OperatorView[],
  sessions: readonly OperatorSessionRecord[],
  events: readonly OperatorAuthEventRecord[],
  now = Date.now(),
): ReadonlyMap<string, OperatorAccess> {
  const access = new Map<string, OperatorAccess>(
    operators.map((operator) => [
      operator.id,
      { events: [], lastSignIn: null, sessions: [] },
    ]),
  );
  // A failed sign-in names the account that was typed, not the operator.
  const idByName = new Map(
    operators.map((operator) => [operator.username, operator.id]),
  );
  for (const session of newestFirst(sessions)) {
    if (isSessionUsable(session, now)) {
      access.get(session.operator_id)?.sessions.push(session);
    }
  }
  for (const event of newestFirst(events)) {
    const entry = access.get(
      event.operator_id ?? idByName.get(event.username) ?? "",
    );
    if (!entry) continue;
    entry.events.push(event);
    if (event.result === "success") entry.lastSignIn ??= event;
  }
  return access;
}

function newestFirst<T extends { created_at: string }>(records: readonly T[]) {
  return [...records].sort((left, right) =>
    compareTimes(right.created_at, left.created_at),
  );
}

const FAILURES: Record<string, string> = {
  bad_password: "Wrong password",
  bad_totp: "Wrong code",
  missing_totp: "No code entered",
  missing_totp_secret: "Two-step sign-in is broken for this account; reset it",
  operator_deleted: "Account deleted",
  operator_disabled: "Account disabled",
  operator_state_changed: "Account changed during the sign-in",
  totp_decrypt_failed: "Two-step sign-in is broken for this account; reset it",
  unknown_user: "Unknown username",
};

/** What came of one sign-in, in words. */
export function signInResult(
  event: Pick<OperatorAuthEventRecord, "reason" | "result">,
): { label: string; tone: Tone | null } {
  if (event.result === "success") return { label: "Signed in", tone: null };
  if (event.result === "throttled") {
    return { label: "Blocked after too many attempts", tone: "bad" };
  }
  return { label: signInFailureLabel(event.reason), tone: "warn" };
}

export function signInFailureLabel(reason: string | null | undefined): string {
  if (!reason) return "Sign-in failed";
  return (
    FAILURES[reason] ??
    reason.replace(/_/g, " ").replace(/^./, (first) => first.toUpperCase())
  );
}

export type SignInGroup = {
  /** How many equal attempts followed each other. */
  count: number;
  event: OperatorAuthEventRecord;
};

/** Repeated failures become one entry with a count. Expects newest first. */
export function groupSignIns(
  events: readonly OperatorAuthEventRecord[],
): SignInGroup[] {
  const groups: SignInGroup[] = [];
  for (const event of events) {
    const last = groups[groups.length - 1];
    if (
      last &&
      event.result !== "success" &&
      last.event.result === event.result &&
      last.event.reason === event.reason &&
      last.event.remote_ip === event.remote_ip &&
      last.event.username === event.username
    ) {
      last.count += 1;
    } else {
      groups.push({ count: 1, event });
    }
  }
  return groups;
}
