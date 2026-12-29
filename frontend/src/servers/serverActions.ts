import { automaticJobTimeout } from "../jobMaxTimeout";
import { agentDisplayState, type ServerStateKey } from "../agentDisplayState";
import type { FrozenJob } from "../frozenJob";
import {
  buildPrivilegeAssertion,
  canonicalDbPrivilegeIntent,
  type PrivilegeMaterial,
} from "../privilege";
import { selectorNote } from "../runRequest";
import { selectorExpressionForClientIds } from "../searchExpression";
import type {
  AgentSuspensionBatchOutcome,
  AgentSuspensionBatchTarget,
  AgentView,
  DeleteAgentBatchOutcome,
  DeleteAgentBatchTarget,
  JobOperation,
} from "../types";

/**
 * What can be done to servers as a whole: who can take part, the exact
 * requests, and what the answers mean. The dialogs are in useServerActions.
 */
export type ServerAction = "delete" | "lift" | "restart" | "stop" | "suspend";

/* Who takes part ------------------------------------------------------------- */

export type LeftOut = { reason: string; servers: AgentView[] };

export type ActionPlan = {
  leftOut: LeftOut[];
  /** Copies in a fixed order; a review never reads the live list again. */
  targets: AgentView[];
};

export function planAction(
  action: ServerAction,
  servers: readonly AgentView[],
): ActionPlan {
  const leftOut = new Map<string, AgentView[]>();
  const targets: AgentView[] = [];
  for (const server of [...servers].sort(byId)) {
    const reason = leftOutReason(action, agentDisplayState(server).key);
    if (reason === null) {
      targets.push({
        ...server,
        capabilities: { ...server.capabilities },
        tags: [...server.tags],
      });
    } else {
      leftOut.set(reason, [...(leftOut.get(reason) ?? []), server]);
    }
  }
  return {
    leftOut: [...leftOut].map(([reason, left]) => ({ reason, servers: left })),
    targets,
  };
}

/**
 * Follows the API where it refuses (routes_inventory.rs), and leaves out
 * servers whose agent cannot be reached when the agent itself is the target.
 */
function leftOutReason(
  action: ServerAction,
  state: ServerStateKey,
): string | null {
  switch (action) {
    case "delete":
      return null;
    case "lift":
      return state === "suspended" ? null : "not suspended";
    case "suspend":
      switch (state) {
        case "never":
        case "offline":
        case "stale":
          return null;
        case "suspended":
          return "already suspended";
        case "deleted":
        case "revoked":
          return "access revoked";
        default:
          return "online";
      }
    default:
      switch (state) {
        case "never":
          return "never connected";
        case "offline":
          return "offline";
        case "suspended":
          return "suspended";
        case "deleted":
        case "revoked":
          return "access revoked";
        default:
          return null;
      }
  }
}

/** Why the action has nothing to act on, for a menu entry, or null. */
export function blockedReason(
  action: ServerAction,
  servers: readonly AgentView[],
): string | null {
  const { leftOut, targets } = planAction(action, servers);
  if (targets.length > 0) return null;
  if (servers.length !== 1) {
    return `None of them can: ${leftOut
      .map((group) => `${group.servers.length} ${group.reason}`)
      .join(", ")}`;
  }
  const [{ reason }] = leftOut;
  if (action === "suspend" && reason === "online") {
    return "Only a server that is offline can be suspended";
  }
  return `${reason[0].toUpperCase()}${reason.slice(1)}`;
}

/* Requests ------------------------------------------------------------------- */

/** An agent that has not taken the order by then is not going to. */
const AGENT_ORDER_TIMEOUT_SECS = 120;

/** The job that stops or restarts the agents. Its id belongs to one review. */
export function agentOrder(
  action: "restart" | "stop",
  targets: readonly AgentView[],
): FrozenJob {
  const ids = targets.map((server) => server.id);
  const operation: JobOperation = {
    type: action === "stop" ? "agent_stop" : "agent_restart",
  };
  return {
    argv: [],
    command: operation.type,
    confirmed: true,
    destructive: true,
    force_unprivileged: false,
    job_id: crypto.randomUUID(),
    max_timeout_secs: automaticJobTimeout(AGENT_ORDER_TIMEOUT_SECS),
    operation,
    privileged: true,
    selector_expression: selectorNote(
      selectorExpressionForClientIds(ids),
      targets,
    ),
    target_client_ids: ids,
  };
}

/** Every deletion carries a signature of its own, for exactly one server. */
export function signDeletions(
  targets: readonly AgentView[],
  privilegeMaterial: PrivilegeMaterial,
): Promise<DeleteAgentBatchTarget[]> {
  return Promise.all(
    targets.map(async ({ id }) => ({
      client_id: id,
      request: {
        confirmed: true,
        privilege_assertion: await buildPrivilegeAssertion({
          intent: canonicalDbPrivilegeIntent({
            action: "agent.delete",
            confirmed: true,
            resolvedTargets: [id],
            target: id,
          }),
          privilegeMaterial,
        }),
        reason: "Deleted from fleet inventory selection action",
      },
    })),
  );
}

export const SUSPENSION_REASON_LIMIT = 240;

export function suspensionReasonError(reason: string): string | null {
  if (/\p{Cc}/u.test(reason)) return "Use plain text on one line";
  return [...reason.trim()].length > SUSPENSION_REASON_LIMIT
    ? `Use up to ${SUSPENSION_REASON_LIMIT} characters`
    : null;
}

export function suspensionRequests(
  action: "lift" | "suspend",
  targets: readonly AgentView[],
  reason: string,
): AgentSuspensionBatchTarget[] {
  return targets.map(({ id }) => ({
    action: action === "lift" ? "unsuspend" : "suspend",
    client_id: id,
    reason: (action === "suspend" && reason.trim()) || null,
  }));
}

/* Answers -------------------------------------------------------------------- */

export type ActionProblem = {
  /** Null when it is about something the change left behind. */
  clientId: string | null;
  detail: string | null;
  text: string;
};

export type ActionResult = {
  done: string[];
  /** These servers were not changed. The action can be repeated for them. */
  failed: ActionProblem[];
  /** The change itself is saved, but a step after it did not finish. */
  followUps: ActionProblem[];
  /** What else changed, as short facts. */
  notes: string[];
};

export function suspensionResult(
  outcomes: readonly AgentSuspensionBatchOutcome[],
): ActionResult {
  const done = outcomes.filter((outcome) => outcome.response !== null);
  const total = (count: (outcome: AgentSuspensionBatchOutcome) => number) =>
    done.reduce((sum, outcome) => sum + count(outcome), 0);
  const skipped = total(
    (outcome) => outcome.response?.skipped_unstarted_job_ids.length ?? 0,
  );
  const closed = total(
    (outcome) => outcome.response?.resolved_alert_count ?? 0,
  );
  return {
    done: done.map((outcome) => outcome.client_id),
    failed: outcomes
      .filter((outcome) => outcome.response === null)
      .map(refusal),
    followUps: [],
    notes: [
      skipped > 0 && `${count(skipped, "waiting job")} skipped`,
      closed > 0 && `${count(closed, "alert")} closed`,
    ].filter((note) => note !== false),
  };
}

export function deletionResult(
  outcomes: readonly DeleteAgentBatchOutcome[],
): ActionResult {
  const done = outcomes.filter((outcome) => outcome.response?.deleted === true);
  const sync = done.flatMap((outcome) => outcome.response?.runtime_sync ?? []);
  const queued = sync.filter((record) => record.status === "queued").length;
  return {
    done: done.map((outcome) => outcome.client_id),
    failed: outcomes
      .filter((outcome) => outcome.response?.deleted !== true)
      .map(refusal),
    followUps: [
      ...sync
        // "not_queued" means the other server is gone as well.
        .filter((record) => !["not_queued", "queued"].includes(record.status))
        .map((record) => ({
          clientId: record.client_id,
          detail: record.error?.trim() || null,
          text: "Its side of a tunnel to a deleted server was not removed. Send its configuration again",
        })),
      ...done.flatMap((outcome) =>
        (outcome.response?.post_commit ?? [])
          .filter((step) => step.status !== "completed")
          .map((step) => ({
            clientId: outcome.client_id,
            detail: step.error?.trim() || null,
            text:
              FOLLOW_UPS[step.operation] ?? "A step after it did not finish",
          })),
      ),
    ],
    notes:
      queued > 0
        ? [`Tunnels are being removed on ${count(queued, "other server")}`]
        : [],
  };
}

const FOLLOW_UPS: Record<string, string> = {
  gateway_session_disconnect:
    "The gateway did not close its connection, so it may stay open for a while",
  job_terminal_reconciliation:
    "Jobs that were running on it may still look unfinished",
};

const REFUSALS: Record<string, string> = {
  agent_already_suspended: "It is already suspended",
  agent_delete_gateway_fence_conflict:
    "The gateway did not answer, so nothing was changed",
  agent_not_found: "It no longer exists",
  agent_not_suspended: "It is not suspended",
  agent_port_forwarding_cleanup_required:
    "It still has port forwarding rules. Remove them first",
  agent_suspend_gateway_fence_conflict:
    "The gateway did not answer, so nothing was changed",
  agent_suspend_ineligible: "Its current state does not allow it",
  agent_suspend_online: "It came online meanwhile",
  privilege_assertion_required: "The console has to be unlocked for this",
  privilege_verification_failed:
    "The control plane did not accept the unlock. Lock and unlock the console again",
};

function refusal(outcome: {
  client_id: string;
  error: string | null;
  errorCode: string | null;
}): ActionProblem {
  const text = REFUSALS[outcome.errorCode ?? ""];
  return {
    clientId: outcome.client_id,
    detail: text ? null : outcome.error,
    text: text ?? "The control plane did not change it",
  };
}

function count(number: number, noun: string): string {
  return `${number} ${number === 1 ? noun : `${noun}s`}`;
}

function byId(left: AgentView, right: AgentView): number {
  return left.id.localeCompare(right.id);
}
