import type { OperatorView } from "../../types";
import {
  daysToSecs,
  defaultSignInDays,
  EVERYTHING,
  hasDefaultPermissions,
  secsToDays,
  SIGN_IN_DAYS_RANGE,
  type Role,
} from "./permissions";
import type { OperatorAccessChange } from "./teamActions";

/** Role, permissions and length of a sign-in, as they are being edited. */
export type AccessDraft = {
  /** Null: the defaults of the role. */
  chosen: string[] | null;
  days: string;
  role: string;
};

export type AccessProblems = { days?: string; permissions?: string };

export function newAccessDraft(role: Role): AccessDraft {
  return { chosen: null, days: String(defaultSignInDays(role)), role };
}

export function accessDraftOf(operator: OperatorView): AccessDraft {
  return {
    chosen: hasDefaultPermissions(operator.role, operator.scopes)
      ? null
      : [...operator.scopes],
    days: String(secsToDays(operator.session_refresh_ttl_secs)),
    role: operator.role,
  };
}

export function sameAccess(left: AccessDraft, right: AccessDraft): boolean {
  const list = (draft: AccessDraft) =>
    draft.chosen === null ? null : [...draft.chosen].sort().join(" ");
  return (
    left.role === right.role &&
    left.days.trim() === right.days.trim() &&
    list(left) === list(right)
  );
}

export function accessProblems(draft: AccessDraft): AccessProblems {
  const problems: AccessProblems = {};
  const days = Number(draft.days);
  if (
    !/^\d+$/.test(draft.days.trim()) ||
    days < SIGN_IN_DAYS_RANGE.min ||
    days > SIGN_IN_DAYS_RANGE.max
  ) {
    problems.days = `Enter a number of days from ${SIGN_IN_DAYS_RANGE.min} to ${SIGN_IN_DAYS_RANGE.max}.`;
  }
  if (draft.chosen?.length === 0) {
    // The control plane reads an empty list as "the defaults of the role".
    problems.permissions = "Choose at least one permission.";
  }
  return problems;
}

export function accessChange(draft: AccessDraft): OperatorAccessChange {
  return {
    role: draft.role,
    scopes: draft.chosen ?? [],
    sessionRefreshTtlSecs: daysToSecs(Number(draft.days)),
  };
}

/** A new role brings its own defaults, unless something else was chosen. */
export function withRole(draft: AccessDraft, role: Role): AccessDraft {
  const daysFollowRole =
    draft.days.trim() === String(defaultSignInDays(draft.role));
  return {
    // Only an admin can hold "everything"; the API refuses it otherwise.
    chosen:
      role === "admin"
        ? draft.chosen
        : (draft.chosen?.filter((permission) => permission !== EVERYTHING) ??
          null),
    days: daysFollowRole ? String(defaultSignInDays(role)) : draft.days,
    role,
  };
}
