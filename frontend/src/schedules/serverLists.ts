import { errorText } from "../errorText";
import type { PrivilegeMaterial } from "../privilege";
import { buildScheduleTargetUpdatePrivilegeAssertion } from "../scheduleTargetMaintenance";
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
  BulkUpdateScheduleTargetsRequest,
  BulkUpdateScheduleTargetsResponse,
  ScheduleRecord,
} from "../types";

/**
 * A schedule runs on the servers its choice matched when it was saved, not on
 * what it would match today. These helpers find schedules whose list has
 * fallen behind and prepare the reviewed update.
 */

// Shared API limit for resolving selectors and updating schedules, ping
// targets or shares. Batches preserve the order of the single review.
const SERVER_LIST_BATCH_LIMIT = 1_000;

export function* serverListBatches<T>(items: readonly T[]) {
  for (let i = 0; i < items.length; i += SERVER_LIST_BATCH_LIMIT) {
    yield items.slice(i, i + SERVER_LIST_BATCH_LIMIT);
  }
}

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
  const bySelector = new Map<string, string[]>();
  for (const batch of serverListBatches(selectors)) {
    const response = await resolveMany({
      items: batch.map((selector_expression) => ({ selector_expression })),
    });
    assertOrderedResolution(batch, response);
    for (const outcome of response.outcomes) {
      bySelector.set(outcome.selector_expression, outcome.target_client_ids);
    }
  }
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
  updates: ReadonlyArray<{ schedule: Pick<ScheduleRecord, "id"> }>,
  response: BulkUpdateScheduleTargetsResponse,
): void {
  if (
    response.outcomes.length !== updates.length ||
    response.outcomes.some(
      (outcome, index) =>
        outcome.schedule_id !== updates[index]?.schedule.id ||
        (outcome.schedule && outcome.schedule.id !== outcome.schedule_id) ||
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

/** Each definition is signed against the exact revision and server list in
 * the review. Keep refused and unconfirmed items separate from successes so
 * retry never replays an accepted batch. */
export async function updateServerLists(
  updates: readonly ServerListUpdate[],
  privilegeMaterial: PrivilegeMaterial,
  submit: (
    request: BulkUpdateScheduleTargetsRequest,
  ) => Promise<BulkUpdateScheduleTargetsResponse>,
) {
  const remaining: ServerListUpdate[] = [];
  const problems: string[] = [];
  let updated = 0;
  let checked = 0;
  for (const batch of serverListBatches(updates)) {
    try {
      const items = await Promise.all(
        batch.map(async (update) => ({
          schedule_id: update.schedule.id,
          expected_definition_revision: update.schedule.definition_revision,
          privilege_assertion:
            await buildScheduleTargetUpdatePrivilegeAssertion({
              privilegeMaterial,
              ...update,
            }),
        })),
      );
      const response = await submit({ confirmed: true, items });
      assertOrderedOutcomes(batch, response);
      response.outcomes.forEach((outcome, index) => {
        if (outcome.status === "updated") {
          updated++;
        } else {
          const item = batch[index];
          remaining.push(item);
          problems.push(
            `${item.schedule.name}: ${rejectionText(outcome.error_code)}.`,
          );
        }
      });
      checked += batch.length;
    } catch (failure) {
      // A transport failure can follow a commit. Retain the original reviewed
      // revisions for any retry and do not send later batches on a lost reply.
      remaining.push(...updates.slice(checked));
      problems.push(
        `${updates.length - checked} without confirmation. ${errorText(failure)}`,
      );
      break;
    }
  }
  return { updated, remaining, problems };
}
