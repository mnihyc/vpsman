import {
  matchingServerIds,
  sameServers,
  SERVER_LIST_BATCH_LIMIT,
  serverListDelta,
} from "../../schedules/serverLists";
import {
  parseSearchExpression,
  vpsRuleSearchUnavailable,
  type AgentSearchContext,
} from "../../searchExpression";
import type {
  AgentView,
  MonitoringShareView,
  PingTargetView,
  ScheduleRecord,
} from "../../types";

/**
 * Schedules, ping targets and shared pages keep the servers that matched when
 * they were saved, so nothing starts to run on a new server by itself. This
 * finds the ones whose list no longer agrees with their own filter.
 */
export type SavedListKind = "ping" | "schedule" | "share";

type SavedListBase = {
  /** Why the list cannot be brought up to date here, or null when it can. */
  blocked: string | null;
  /** Null while nobody can tell which servers match. */
  difference: { added: string[]; removed: string[] } | null;
  expression: string;
  id: string;
  name: string;
  resourceId: string;
  updatedAt: string;
  what: string;
};

export type SavedList = SavedListBase &
  (
    | { kind: "ping"; source: PingTargetView }
    | { kind: "schedule"; source: ScheduleRecord }
    | { kind: "share"; source: MonitoringShareView }
  );

const KIND_ORDER: readonly SavedListKind[] = ["schedule", "ping", "share"];

const CANNOT_TELL =
  "Which servers match cannot be checked right now, so the list stays as it is.";

export function outdatedLists({
  agents,
  context,
  pingTargets,
  schedules,
  shares,
}: {
  agents: AgentView[];
  context: AgentSearchContext;
  pingTargets: readonly PingTargetView[];
  schedules: readonly ScheduleRecord[];
  shares: readonly MonitoringShareView[];
}): SavedList[] {
  const lists: SavedList[] = [];
  const check = (
    source: { selector_expression: string; target_client_ids: string[] },
    evidence = true,
  ) => {
    const expression = source.selector_expression.trim();
    const mistake = parseSearchExpression(expression).error ?? null;
    const unknown = !evidence || vpsRuleSearchUnavailable(expression, context);
    const matching = unknown
      ? null
      : matchingServerIds(source, agents, context);
    const saved = uniqueSorted(source.target_client_ids ?? []);
    return {
      blocked: mistake
        ? `The filter for its servers has a mistake: ${mistake}`
        : unknown
          ? CANNOT_TELL
          : null,
      difference:
        matching && serverListDelta(saved, uniqueSorted(matching)),
      expression,
      same: matching !== null && sameServers(saved, uniqueSorted(matching)),
      unknown,
    };
  };

  for (const source of schedules) {
    const { blocked, difference, expression, same } = check(source);
    if (same) continue;
    const commandInvalid =
      Boolean(source.operation_error) ||
      (source.trigger_kind === "cron" && !source.operation);
    lists.push({
      blocked:
        blocked ??
        (commandInvalid
          ? "Its saved command is not valid. Repair the schedule first."
          : difference === null
            ? "It names no servers. Edit the schedule first."
            : null),
      difference,
      expression,
      id: `schedule:${source.id}`,
      kind: "schedule",
      name: source.name,
      resourceId: source.id,
      source,
      updatedAt: source.updated_at,
      what: source.command_type === "backup" ? "Backup plan" : "Schedule",
    });
  }
  for (const source of pingTargets) {
    const { blocked, difference, expression, same, unknown } = check(
      source,
      source.target_update_evidence_available,
    );
    if (
      !unknown &&
      !source.target_update_available &&
      (difference === null || same)
    ) {
      continue;
    }
    lists.push({
      blocked,
      difference,
      expression,
      id: `ping:${source.id}`,
      kind: "ping",
      name: source.name,
      resourceId: source.id,
      source,
      updatedAt: source.updated_at,
      what: "Ping target",
    });
  }
  for (const source of shares) {
    if (source.status !== "active") continue;
    const { blocked, difference, expression, unknown } = check(
      source,
      source.target_update_evidence_available,
    );
    if (!unknown && !source.target_update_available) continue;
    lists.push({
      blocked,
      difference,
      expression,
      id: `share:${source.id}`,
      kind: "share",
      name: source.name,
      resourceId: source.id,
      source,
      updatedAt: source.updated_at,
      what: "Shared page",
    });
  }
  return lists.sort(
    (left, right) =>
      KIND_ORDER.indexOf(left.kind) - KIND_ORDER.indexOf(right.kind) ||
      left.name.localeCompare(right.name),
  );
}

export function changesServers(change: {
  added: readonly string[];
  removed: readonly string[];
}): boolean {
  return change.added.length > 0 || change.removed.length > 0;
}

/** Why these cannot be updated together, or null. */
export function tooManyLists(lists: readonly SavedList[]): string | null {
  const most = Math.max(
    ...KIND_ORDER.map(
      (kind) => lists.filter((list) => list.kind === kind).length,
    ),
  );
  return most > SERVER_LIST_BATCH_LIMIT
    ? `At most ${SERVER_LIST_BATCH_LIMIT.toLocaleString("en-US")} of one kind can be updated together. Select fewer.`
    : null;
}

export function listCount(count: number): string {
  return count === 1 ? "1 list" : `${count.toLocaleString("en-US")} lists`;
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}
