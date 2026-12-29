import {
  agentsMatchingExpression,
  parseSearchExpression,
  vpsRuleSearchUnavailable,
  type AgentSearchContext,
} from "../searchExpression";
import type {
  AgentView,
  BulkResolveManyRequest,
  BulkResolveManyResponse,
  BulkUpdateScheduleTargetsResponse,
  ScheduleRecord,
} from "../types";

/**
 * A schedule runs on the servers its choice matched when it was saved, not on
 * what it would match today. These helpers find schedules whose list has
 * fallen behind and prepare the reviewed update.
 */

/** The control plane accepts this many schedules in one update. */
export const SERVER_LIST_BATCH_LIMIT = 1_000;

export type ServerListUpdate = {
  schedule: ScheduleRecord;
  selectorExpression: string;
  targetClientIds: string[];
};

type SavedServerList = Pick<
  ScheduleRecord,
  "selector_expression" | "target_client_ids"
>;

/** What the saved choice matches now; null when that cannot be told here. */
export function matchingServerIds(
  schedule: Pick<ScheduleRecord, "selector_expression">,
  agents: AgentView[],
  context: AgentSearchContext,
): string[] | null {
  const selector = schedule.selector_expression.trim();
  if (
    !selector ||
    parseSearchExpression(selector).error ||
    vpsRuleSearchUnavailable(selector, context)
  ) {
    return null;
  }
  return agentsMatchingExpression(agents, selector, context).map(
    (agent) => agent.id,
  );
}

export function serverListDelta(
  saved: readonly string[],
  next: readonly string[],
): { added: string[]; removed: string[] } {
  const before = new Set(saved);
  const after = new Set(next);
  return {
    added: next.filter((id) => !before.has(id)),
    removed: saved.filter((id) => !after.has(id)),
  };
}

export function sameServers(
  left: readonly string[],
  right: readonly string[],
): boolean {
  if (left.length !== right.length) return false;
  const [first, second] = [[...left].sort(), [...right].sort()];
  return first.every((value, index) => value === second[index]);
}

/**
 * Asks the control plane what each saved choice matches and returns only the
 * schedules whose list really changes. The browser's own matching only picks
 * candidates; the reviewed list always comes from here.
 */
export async function resolveServerLists(
  schedules: readonly ScheduleRecord[],
  resolveMany: (
    request: BulkResolveManyRequest,
  ) => Promise<BulkResolveManyResponse>,
): Promise<ServerListUpdate[]> {
  const selectors = Array.from(
    new Set(schedules.map((schedule) => schedule.selector_expression.trim())),
  );
  const response = await resolveMany({
    items: selectors.map((selector_expression) => ({ selector_expression })),
  });
  assertOrderedResolution(selectors, response);
  const bySelector = new Map(
    response.outcomes.map((outcome) => [
      outcome.selector_expression,
      outcome.target_client_ids,
    ]),
  );
  return schedules.flatMap((schedule) => {
    const selectorExpression = schedule.selector_expression.trim();
    const targetClientIds = bySelector.get(selectorExpression) ?? [];
    return sameServers(schedule.target_client_ids, targetClientIds)
      ? []
      : [{ schedule, selectorExpression, targetClientIds }];
  });
}

function assertOrderedResolution(
  selectors: readonly string[],
  response: BulkResolveManyResponse,
): void {
  if (
    response.outcomes.length !== selectors.length ||
    response.outcomes.some(
      (outcome, index) =>
        outcome.selector_expression !== selectors[index] ||
        outcome.target_count !== outcome.target_client_ids.length,
    )
  ) {
    throw new Error(
      "The control plane answered for other servers than asked. Refresh and try again.",
    );
  }
}

export function assertOrderedOutcomes(
  updates: ReadonlyArray<{ schedule: ScheduleRecord }>,
  response: BulkUpdateScheduleTargetsResponse,
): void {
  if (
    response.outcomes.length !== updates.length ||
    response.outcomes.some(
      (outcome, index) =>
        outcome.schedule_id !== updates[index]?.schedule.id ||
        (outcome.status !== "updated" && outcome.status !== "rejected"),
    )
  ) {
    throw new Error(
      "The control plane answered for other schedules than sent. Refresh and check them.",
    );
  }
}

const REJECTIONS: Record<string, string> = {
  privilege_verification_failed: "the signature was not accepted",
  schedule_not_found: "it no longer exists",
  schedule_operation_invalid: "its command cannot be read",
  schedule_selector_invalid: "its server choice is not valid",
  schedule_selector_missing: "it has no server choice",
  schedule_snapshot_stale: "it was changed in the meantime",
  schedule_target_snapshot_stale: "its servers were changed in the meantime",
  schedule_targets_already_current: "it is already up to date",
};

/** Why the control plane did not update a schedule, inside a sentence. */
export function rejectionText(errorCode: string | null | undefined): string {
  return (
    REJECTIONS[errorCode ?? ""] ??
    (errorCode ? errorCode.replace(/_/g, " ") : "no reason given")
  );
}
