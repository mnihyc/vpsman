import {
  buildPrivilegeAssertion,
  canonicalDbPrivilegeIntent,
  operatorDbPayloadHashHex,
  type DerivedPrivilegeMaterial,
  type PrivilegeAssertion,
} from "../../privilege";
import type { OperatorSessionRecord, OperatorView } from "../../types";

/** The API takes this many people or sessions in one request. */
export const TEAM_ACTION_LIMIT = 1_000;

export type OperatorStatusChange = "active" | "deleted" | "disabled";

export type OperatorAccessChange = {
  role: string;
  /** Empty: the defaults of the role. */
  scopes: string[];
  sessionRefreshTtlSecs: number;
};

const STATUS_ACTION: Record<OperatorStatusChange, string> = {
  active: "operator.enable",
  deleted: "operator.delete",
  disabled: "operator.disable",
};

/**
 * Every change to an account is signed for exactly that account and exactly
 * those values. Changes that touch or create an admin say so in the signature.
 */
async function sign(
  privilegeMaterial: DerivedPrivilegeMaterial,
  change: {
    action: string;
    adminRisk: boolean;
    role?: string;
    scopes?: string[];
    sessionRefreshTtlSecs?: number;
    status?: string;
    target: string;
    username?: string;
  },
): Promise<PrivilegeAssertion> {
  const payloadHash = await operatorDbPayloadHashHex({
    action: change.action,
    target: change.target,
    username: change.username ?? null,
    role: change.role ?? null,
    scopes: change.scopes ?? [],
    sessionRefreshTtlSecs: change.sessionRefreshTtlSecs ?? null,
    status: change.status ?? null,
    adminRiskAcknowledged: change.adminRisk,
  });
  return buildPrivilegeAssertion({
    intent: canonicalDbPrivilegeIntent({
      action: change.action,
      confirmed: true,
      payloadHash,
      resolvedTargets: [change.target],
      target: change.target,
    }),
    privilegeMaterial,
  });
}

export function signOperatorCreate(
  material: DerivedPrivilegeMaterial,
  username: string,
  access: OperatorAccessChange,
): Promise<PrivilegeAssertion> {
  return sign(material, {
    ...access,
    action: "operator.create",
    adminRisk: access.role === "admin",
    target: username,
    username,
  });
}

export function signOperatorUpdate(
  material: DerivedPrivilegeMaterial,
  operator: OperatorView,
  access: OperatorAccessChange,
): Promise<PrivilegeAssertion> {
  return sign(material, {
    ...access,
    action: "operator.update",
    adminRisk: operator.role === "admin" || access.role === "admin",
    target: operator.id,
  });
}

export function signPasswordReset(
  material: DerivedPrivilegeMaterial,
  operator: OperatorView,
): Promise<PrivilegeAssertion> {
  return sign(material, {
    action: "operator.password_reset",
    adminRisk: operator.role === "admin",
    target: operator.id,
  });
}

export function signStatusChange(
  material: DerivedPrivilegeMaterial,
  operators: readonly OperatorView[],
  status: OperatorStatusChange,
) {
  return signEach(material, operators, (operator, adminRisk) => ({
    action: STATUS_ACTION[status],
    adminRisk,
    status,
    target: operator.id,
  }));
}

export function signTwoStepReset(
  material: DerivedPrivilegeMaterial,
  operators: readonly OperatorView[],
) {
  return signEach(material, operators, (operator, adminRisk) => ({
    action: "operator.totp_clear",
    adminRisk,
    target: operator.id,
  }));
}

/** An admin among them marks the whole request. */
export function touchesAdmin(operators: readonly OperatorView[]): boolean {
  return operators.some((operator) => operator.role === "admin");
}

/** The same account with the same access as before. */
export function sameAccount(left: OperatorView, right: OperatorView): boolean {
  const access = (operator: OperatorView) =>
    JSON.stringify([
      operator.id,
      operator.role,
      operator.status,
      operator.totp_enabled,
      operator.session_refresh_ttl_secs,
      [...operator.scopes].sort(),
    ]);
  return access(left) === access(right);
}

/** The same session, still open if it was open before. */
export function sameSession(
  left: OperatorSessionRecord,
  right: OperatorSessionRecord,
): boolean {
  return (
    left.id === right.id &&
    left.revoked === right.revoked &&
    left.operator_role === right.operator_role
  );
}

/** One signature per account. */
async function signEach(
  material: DerivedPrivilegeMaterial,
  operators: readonly OperatorView[],
  change: (
    operator: OperatorView,
    adminRisk: boolean,
  ) => Parameters<typeof sign>[1],
) {
  const adminRisk = touchesAdmin(operators);
  const items = await Promise.all(
    operators.map(async (operator) => ({
      operator_id: operator.id,
      privilege_assertion: await sign(material, change(operator, adminRisk)),
    })),
  );
  return { adminRisk, items };
}

export async function signSessionEnd(
  material: DerivedPrivilegeMaterial,
  sessions: readonly OperatorSessionRecord[],
) {
  const adminRisk = sessions.some(
    (session) => session.operator_role === "admin",
  );
  const items = await Promise.all(
    sessions.map(async (session) => ({
      session_id: session.id,
      privilege_assertion: await sign(material, {
        action: "operator_session.revoke",
        adminRisk,
        target: session.id,
      }),
    })),
  );
  return { adminRisk, items };
}
