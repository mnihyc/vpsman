import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiGet, apiPost, buildListPath } from "../../api";
import type { AuthSession } from "../../authSession";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { errorText } from "../../errorText";
import { pingRefusal, syncOutcome } from "../../monitoring/pingTargets";
import { shareRefusal } from "../../monitoring/shares";
import {
  assertOrderedOutcomes,
  rejectionText,
  resolveServerLists,
  serverListDelta,
  type ServerListUpdate,
} from "../../schedules/serverLists";
import { buildScheduleTargetUpdatePrivilegeAssertion } from "../../scheduleTargetMaintenance";
import type {
  BulkUpdateMonitoringShareTargetsResponse,
  BulkUpdatePingTargetsResponse,
  MonitoringShareView,
  PingTargetView,
  ScheduleRecord,
} from "../../types";
import { toast } from "../../ui/display";
import { useVpsRuleSearchContext } from "../../vpsRuleSearchContext";
import {
  changesServers,
  listCount,
  outdatedLists,
  tooManyLists,
  type SavedList,
  type SavedListKind,
} from "./savedServerLists";

export type ListChange = {
  added: readonly string[];
  id: string;
  /** The filter matches no server any more. */
  leavesNone: boolean;
  name: string;
  removed: readonly string[];
  what: string;
};

type Batch = { hash: string; ids: string[] };

/** Frozen with the answers of the control plane; exactly this is confirmed. */
export type ListReview = {
  changes: ListChange[];
  ping: Batch | null;
  schedules: ServerListUpdate[];
  share: Batch | null;
};

export type ListOutcome = { problems: string[]; updated: number };

type Sources = {
  errors: string[];
  pingTargets: PingTargetView[];
  schedules: ScheduleRecord[];
  shares: MonitoringShareView[];
};

const PING_PATH = "/api/v1/ping-targets/update-targets";
const SHARE_PATH = "/api/v1/monitoring-shares/update-targets";

/** Saved server lists that no longer agree with their own filter. */
export function useSavedServerLists() {
  const { agents, dashboard, privilege } = useConsole();
  const { name } = useServers();
  const { apiToken, resolveManyJobTargets } = dashboard;
  const context = useVpsRuleSearchContext();
  const [sources, setSources] = useState<Sources | null>(null);
  const [loading, setLoading] = useState(false);
  const [review, setReview] = useState<ListReview | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<ListOutcome | null>(null);
  const loadRun = useRef(0);

  const load = useCallback(async () => {
    const run = ++loadRun.current;
    setLoading(true);
    const [schedules, pingTargets, shares] = await Promise.allSettled([
      everyPage<ScheduleRecord>(apiToken, "schedules", (offset) =>
        buildListPath("/api/v1/schedules", {
          dir: "asc",
          limit: PAGE_SIZE,
          offset,
          sort: "name",
        }),
      ),
      apiGet<PingTargetView[]>("/api/v1/ping-targets", apiToken),
      everyPage<MonitoringShareView>(
        apiToken,
        "shared pages",
        (offset) =>
          `${buildListPath("/api/v1/monitoring-shares", { limit: PAGE_SIZE, offset })}&status=active`,
      ),
    ]);
    if (run !== loadRun.current) return;
    // One source that fails must not hide what the others say.
    setSources({
      errors: [
        failureOf("Schedules", schedules),
        failureOf("Ping targets", pingTargets),
        failureOf("Shared pages", shares),
      ].filter((entry): entry is string => entry !== null),
      pingTargets: valueOf(pingTargets),
      schedules: valueOf(schedules),
      shares: valueOf(shares),
    });
    setLoading(false);
  }, [apiToken]);

  useEffect(() => {
    void load();
    return () => {
      loadRun.current += 1;
    };
  }, [load]);

  const lists = useMemo(
    () => (sources ? outdatedLists({ agents, context, ...sources }) : []),
    [agents, context, sources],
  );

  /** Asks the control plane, because only its answer may be signed. */
  async function openReview(chosen: readonly SavedList[]) {
    const selected = chosen.filter((list) => list.blocked === null);
    if (reviewing || selected.length === 0) return;
    setOutcome(null);
    const problem = tooManyLists(selected);
    setError(problem);
    if (problem) return;
    setReviewing(true);
    try {
      const next = await reviewOf(selected);
      if (next.changes.length === 0) {
        toast({
          detail: "Their servers are the ones that match now.",
          title: "Nothing to update",
          tone: "info",
        });
        await load();
        return;
      }
      setSaveError(null);
      setReview(next);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setReviewing(false);
    }
  }

  async function reviewOf(selected: readonly SavedList[]): Promise<ListReview> {
    const idsOf = (kind: SavedListKind) =>
      selected.filter((list) => list.kind === kind).map((list) => list.resourceId);
    const records = selected.flatMap((list) =>
      list.kind === "schedule" ? [list.source] : [],
    );
    const schedules =
      records.length > 0
        ? await resolveServerLists(records, resolveManyJobTargets)
        : [];
    const pingIds = idsOf("ping");
    const ping =
      pingIds.length > 0
        ? await apiPost<BulkUpdatePingTargetsResponse>(PING_PATH, apiToken, {
            confirmed: false,
            target_ids: pingIds,
          })
        : null;
    const shareIds = idsOf("share");
    const share =
      shareIds.length > 0
        ? await apiPost<BulkUpdateMonitoringShareTargetsResponse>(
            SHARE_PATH,
            apiToken,
            { confirmed: false, share_ids: shareIds },
          )
        : null;
    const pingChanges = (ping?.changes ?? [])
      .map((change) => ({
        added: change.added_client_ids,
        id: change.target_id,
        leavesNone:
          change.added_client_ids.length + change.unchanged_count === 0,
        name: change.target_name,
        removed: change.removed_client_ids,
        what: "Ping target",
      }))
      .filter(changesServers);
    const shareChanges = (share?.changes ?? [])
      .map((change) => ({
        added: change.added_client_ids,
        id: change.share_id,
        leavesNone:
          change.added_client_ids.length + change.unchanged_count === 0,
        name: change.share_name,
        removed: change.removed_client_ids,
        what: "Shared page",
      }))
      .filter(changesServers);
    return {
      changes: [
        ...schedules.map(({ schedule, targetClientIds }) => ({
          ...serverListDelta(schedule.target_client_ids, targetClientIds),
          id: schedule.id,
          leavesNone: targetClientIds.length === 0,
          name: schedule.name,
          what: schedule.command_type === "backup" ? "Backup plan" : "Schedule",
        })),
        ...pingChanges,
        ...shareChanges,
      ],
      ping:
        ping && pingChanges.length > 0
          ? { hash: ping.preview_hash, ids: pingIds }
          : null,
      schedules,
      share:
        share && shareChanges.length > 0
          ? { hash: share.preview_hash, ids: shareIds }
          : null,
    };
  }

  async function confirm() {
    if (!review) return;
    setSaving(true);
    setSaveError(null);
    const done: ListOutcome = { problems: [], updated: 0 };
    try {
      if (!(await updateSchedules(review.schedules, done))) return;
      if (review.ping) await updatePingTargets(review.ping, done);
      if (review.share) await updateShares(review.share, done);
    } catch (failure) {
      // Nothing has been sent yet, so the same review can be confirmed again.
      setSaveError(errorText(failure));
      return;
    } finally {
      setSaving(false);
    }
    setReview(null);
    if (done.problems.length > 0) setOutcome(done);
    else toast({ title: `Servers of ${listCount(done.updated)} updated` });
    await load();
  }

  /** False when the unlock was cancelled. Throws only before sending. */
  async function updateSchedules(
    updates: readonly ServerListUpdate[],
    done: ListOutcome,
  ): Promise<boolean> {
    if (updates.length === 0) return true;
    const material = await privilege.ensure(
      updates.length === 1
        ? `to update the servers of ${updates[0].schedule.name}`
        : `to update the servers of ${updates.length} schedules`,
    );
    if (!material) return false;
    const items = await Promise.all(
      updates.map(async ({ schedule, selectorExpression, targetClientIds }) => ({
        expected_definition_revision: schedule.definition_revision,
        privilege_assertion: await buildScheduleTargetUpdatePrivilegeAssertion({
          privilegeMaterial: material,
          schedule,
          selectorExpression,
          targetClientIds,
        }),
        schedule_id: schedule.id,
      })),
    );
    try {
      const response = await dashboard.bulkUpdateScheduleTargets({
        confirmed: true,
        items,
      });
      assertOrderedOutcomes(updates, response);
      updates.forEach(({ schedule }, index) => {
        const { error_code: code, status } = response.outcomes[index];
        if (status === "updated") done.updated += 1;
        else {
          done.problems.push(
            `${schedule.name} was not updated: ${rejectionText(code)}.`,
          );
        }
      });
    } catch (failure) {
      done.problems.push(`Schedules: ${errorText(failure)}`);
    }
    return true;
  }

  async function updatePingTargets({ hash, ids }: Batch, done: ListOutcome) {
    try {
      const response = await apiPost<BulkUpdatePingTargetsResponse>(
        PING_PATH,
        apiToken,
        { confirmed: true, preview_hash: hash, target_ids: ids },
      );
      done.updated += response.changes.filter((change) =>
        changesServers({
          added: change.added_client_ids,
          removed: change.removed_client_ids,
        }),
      ).length;
      for (const { clientId, reason } of syncOutcome(response.runtime_sync)
        .failed) {
        done.problems.push(
          `The new ping targets did not reach ${name(clientId)}: ${reason}`,
        );
      }
    } catch (failure) {
      done.problems.push(`Ping targets: ${pingRefusal(failure, name).message}`);
    }
  }

  async function updateShares({ hash, ids }: Batch, done: ListOutcome) {
    try {
      const response = await apiPost<BulkUpdateMonitoringShareTargetsResponse>(
        SHARE_PATH,
        apiToken,
        { confirmed: true, preview_hash: hash, share_ids: ids },
      );
      done.updated += response.changes.filter((change) =>
        changesServers({
          added: change.added_client_ids,
          removed: change.removed_client_ids,
        }),
      ).length;
    } catch (failure) {
      done.problems.push(`Shared pages: ${shareRefusal(failure).message}`);
    }
  }

  return {
    closeReview: () => setReview(null),
    confirm: () => void confirm(),
    dismissError: () => setError(null),
    dismissOutcome: () => setOutcome(null),
    error,
    lists,
    loadErrors: sources?.errors ?? [],
    loaded: sources !== null,
    loading,
    openReview: (chosen: readonly SavedList[]) => void openReview(chosen),
    outcome,
    reload: () => void load(),
    review,
    reviewing,
    saveError,
    saving,
  };
}

export type SavedServerLists = ReturnType<typeof useSavedServerLists>;

/* Loading --------------------------------------------------------------------------- */

const PAGE_SIZE = 1_000;
const MAX_PAGES = 100;

async function everyPage<T>(
  apiToken: AuthSession | null,
  what: string,
  path: (offset: number) => string,
): Promise<T[]> {
  const records: T[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const next = await apiGet<T[]>(path(page * PAGE_SIZE), apiToken);
    records.push(...next);
    if (next.length < PAGE_SIZE) return records;
  }
  throw new Error(
    `There are more than ${(MAX_PAGES * PAGE_SIZE).toLocaleString("en-US")} ${what}, too many to check. Delete old ones first.`,
  );
}

function valueOf<T>(result: PromiseSettledResult<T[]>): T[] {
  return result.status === "fulfilled" ? result.value : [];
}

function failureOf(
  what: string,
  result: PromiseSettledResult<unknown>,
): string | null {
  return result.status === "rejected"
    ? `${what}: ${errorText(result.reason)}`
    : null;
}
