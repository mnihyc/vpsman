import type { AuthSession } from "../authSession";
import { useCallback, useRef, useState } from "react";
import {
  apiGet,
  apiGetBlob,
  apiPost,
  apiPut,
  buildListPath,
  isApiUnauthorized,
  LatestReadConsumer,
} from "../api";
import { applyPlanSchedule } from "../backups/planSchedule";
import { uploadBackupFileInParts } from "../backups/uploadBackupFile";
import { readDefinitions } from "../readDefinitions";
import { timestampMillis } from "../utils";
import { readBackupPlans } from "../schedules/readSchedules";
import { HISTORY_DETAIL_LIMIT } from "../constants";
import { errorText } from "../errorText";
import {
  snapshotSourceAvailable,
  snapshotSourceError,
  type SnapshotSource,
} from "../homeSnapshot";
import type {
  BackupArtifactHandoffRecord,
  BackupArtifactHandoffRequest,
  BackupArtifactRecord,
  BackupPolicyPruneRequest,
  BackupPolicyPruneResponse,
  BackupPolicyRecord,
  BackupRequestRecord,
  CreateBackupPolicyRequest,
  CreateMigrationLinkRequest,
  CreateMigrationRunRequest,
  CreateMigrationRunResponse,
  CreateRestorePlanRequest,
  MigrationLinkRecord,
  RestorePlanRecord,
  ScheduleRecord,
  UpdateBackupPolicyRequest,
  UploadBackupArtifactRequest,
} from "../types";

type BackupLists = {
  artifacts: BackupArtifactRecord[];
  migrationLinks: MigrationLinkRecord[];
  policies: BackupPolicyRecord[];
  requests: BackupRequestRecord[];
  restorePlans: RestorePlanRecord[];
};

export type BackupProjection = keyof BackupLists;

const EMPTY_LISTS: BackupLists = {
  artifacts: [],
  migrationLinks: [],
  policies: [],
  requests: [],
  restorePlans: [],
};

const NEWEST_FIRST = {
  limit: HISTORY_DETAIL_LIMIT,
  sort: "created_at",
  dir: "desc",
} as const;

type Source = {
  /** Plans are schedules and are known by the id of their schedule. */
  key: "id" | "schedule_id";
  /** Names the list in the message of a combined read that lacks it. */
  label: string;
  /** Only retained histories are capped. */
  limit?: number;
  path: string;
};

const SOURCES: Record<BackupProjection, Source> = {
  requests: {
    key: "id",
    label: "Backups",
    limit: HISTORY_DETAIL_LIMIT,
    path: buildListPath("/api/v1/backups", NEWEST_FIRST),
  },
  policies: {
    key: "schedule_id",
    label: "Backup plans",
    path: "/api/v1/backup-policies",
  },
  artifacts: {
    key: "id",
    label: "Backup files",
    limit: HISTORY_DETAIL_LIMIT,
    path: buildListPath("/api/v1/backup-artifacts", NEWEST_FIRST),
  },
  restorePlans: {
    key: "id",
    label: "Prepared restores",
    path: "/api/v1/restore-plans",
  },
  migrationLinks: {
    key: "id",
    label: "Server replacements",
    path: "/api/v1/migration-links",
  },
};
const ALL_SOURCES = Object.keys(SOURCES) as BackupProjection[];

function forEachSource<T>(value: () => T): Record<BackupProjection, T> {
  return Object.fromEntries(
    ALL_SOURCES.map((source) => [source, value()]),
  ) as Record<BackupProjection, T>;
}

/**
 * Backups, their files, plans, prepared restores and server replacements. Each
 * list is read, fails and is replaced on its own: an answer that was requested
 * before a newer read or a change never overwrites it.
 */
export function useBackupsData(
  apiToken: AuthSession | null,
  onUnauthorized: () => void,
  onAuditChanged: () => Promise<void>,
) {
  const apiTokenRef = useRef(apiToken);
  apiTokenRef.current = apiToken;
  const [lists, setLists] = useState<BackupLists>(EMPTY_LISTS);
  const listsRef = useRef(lists);
  listsRef.current = lists;
  // Archive readers own exact server and page queries. A live event
  // invalidates those queries without downloading two unrelated recent lists.
  const [backupHistoryRevision, setBackupHistoryRevision] = useState(0);
  const refreshBackupHistory = useCallback(
    () => setBackupHistoryRevision((n) => n + 1),
    [],
  );
  /** Lists that were read at least once. They stay when a later read fails. */
  const [known, setKnown] = useState(() => forEachSource(() => false));
  const [failures, setFailures] = useState(() =>
    forEachSource<string | null>(() => null),
  );
  const [signedOut, setSignedOut] = useState(false);
  /** Counts the reads Home starts, so that only the newest one is taken. */
  const homeReads = useRef(0);
  const generations = useRef(forEachSource(() => 0));
  /** Moves on when everything is forgotten; reads from before do not count. */
  const epoch = useRef(0);
  const consumers = useRef(
    forEachSource(() => new LatestReadConsumer<unknown>()),
  );
  const homeHydration = useRef<{
    artifacts: number;
    operation: number;
    requests: number;
  } | null>(null);

  const replaceList = useCallback(
    <S extends BackupProjection>(source: S, records: BackupLists[S]) => {
      listsRef.current = { ...listsRef.current, [source]: records };
      setLists(listsRef.current);
      setKnown((current) => ({ ...current, [source]: true }));
    },
    [],
  );

  const setFailure = useCallback(
    (source: BackupProjection, failure: string | null) =>
      setFailures((current) =>
        current[source] === failure
          ? current
          : { ...current, [source]: failure },
      ),
    [],
  );

  const reset = useCallback(() => {
    apiTokenRef.current = null;
    epoch.current += 1;
    for (const source of ALL_SOURCES) {
      generations.current[source] += 1;
      consumers.current[source].discardPending([]);
    }
    homeHydration.current = null;
    listsRef.current = EMPTY_LISTS;
    setLists(EMPTY_LISTS);
    setKnown(forEachSource(() => false));
    setFailures(forEachSource(() => null));
  }, []);

  const clearBackups = useCallback(() => {
    reset();
    setSignedOut(false);
  }, [reset]);

  const endSession = useCallback(() => {
    reset();
    setSignedOut(true);
    onUnauthorized();
  }, [onUnauthorized, reset]);

  /* Reading ----------------------------------------------------------------- */

  /** Reads lists that belong together and shows all of them at once. */
  const load = useCallback(
    async (...sources: BackupProjection[]): Promise<void> => {
      if (apiTokenRef.current !== apiToken) return;
      const ownEpoch = epoch.current;
      const own = sources.map((source) => ++generations.current[source]);
      setSignedOut(false);
      const results = await Promise.allSettled(
        sources.map((source, index) =>
          consumers.current[source].enqueue(async () => {
            const current = () =>
              epoch.current === ownEpoch &&
              generations.current[source] === own[index];
            if (source === "policies")
              return readBackupPlans(apiToken, current);
            const { path } = SOURCES[source];
            if (source === "restorePlans" || source === "migrationLinks") {
              const definitions = await readDefinitions<
                RestorePlanRecord | MigrationLinkRecord
              >(apiToken, path, (record) => record.id, current);
              // A direct restore reuses the most recent matching draft.
              return definitions.sort(
                (a, b) =>
                  timestampMillis(b.created_at) -
                    timestampMillis(a.created_at) || b.id.localeCompare(a.id),
              );
            }
            return apiGet<BackupLists[typeof source]>(path, apiToken);
          }),
        ),
      );
      if (epoch.current !== ownEpoch || apiTokenRef.current !== apiToken) {
        return;
      }
      const answers = sources.flatMap((source, index) =>
        generations.current[source] === own[index]
          ? [{ result: results[index], source }]
          : [],
      );
      if (
        answers.some(
          ({ result }) =>
            result.status === "rejected" && isApiUnauthorized(result.reason),
        )
      ) {
        endSession();
        return;
      }
      for (const { result, source } of answers) {
        if (result.status === "fulfilled") {
          replaceList(source, result.value as BackupLists[typeof source]);
          setFailure(source, null);
        } else {
          setFailure(source, errorText(result.reason));
        }
      }
    },
    [apiToken, endSession, replaceList, setFailure],
  );

  const loadBackupRequests = useCallback(() => load("requests"), [load]);
  const loadBackupArtifacts = useCallback(() => load("artifacts"), [load]);
  const loadBackupPolicies = useCallback(() => load("policies"), [load]);
  const loadRestorePlans = useCallback(() => load("restorePlans"), [load]);
  const loadMigrationLinks = useCallback(() => load("migrationLinks"), [load]);
  /** A backup without its file looks failed, so both appear together. */
  const loadBackupRequestArtifactProjections = useCallback(
    () => load("requests", "artifacts"),
    [load],
  );

  const backupSourcesError = useCallback(
    (sources: readonly BackupProjection[]) => {
      if (signedOut) return "Operator login required";
      // Usually all of them fail for the same reason.
      const reasons = sources.flatMap((source) => failures[source] ?? []);
      return [...new Set(reasons)].join(" ") || null;
    },
    [failures, signedOut],
  );

  /* Home reads the same lists with one request of its own --------------------- */

  const beginHomeBackupsHydration = useCallback(() => {
    homeHydration.current = {
      artifacts: ++generations.current.artifacts,
      operation: ++homeReads.current,
      requests: ++generations.current.requests,
    };
    return homeHydration.current.operation;
  }, []);

  const hydrateHomeBackups = useCallback(
    (
      generation: number,
      requests: SnapshotSource<BackupRequestRecord[]>,
      artifacts: SnapshotSource<BackupArtifactRecord[]>,
    ) => {
      const hydration = homeHydration.current;
      if (
        apiTokenRef.current !== apiToken ||
        hydration?.operation !== generation
      ) {
        return;
      }
      if (generations.current.requests === hydration.requests) {
        if (snapshotSourceAvailable(requests)) {
          replaceList("requests", requests.data);
        }
        setFailure(
          "requests",
          snapshotSourceError(SOURCES.requests.label, requests),
        );
      }
      if (generations.current.artifacts === hydration.artifacts) {
        if (snapshotSourceAvailable(artifacts)) {
          replaceList("artifacts", artifacts.data);
        }
        setFailure(
          "artifacts",
          snapshotSourceError(SOURCES.artifacts.label, artifacts),
        );
      }
    },
    [apiToken, replaceList, setFailure],
  );

  /* Changing ------------------------------------------------------------------ */

  /** Shows the record an accepted change returned, without another read. */
  const store = useCallback(
    <S extends BackupProjection>(
      source: S,
      record: BackupLists[S][number],
    ): void => {
      if (apiTokenRef.current !== apiToken) return;
      const { key, limit } = SOURCES[source];
      const idOf = (item: object) => (item as Record<string, unknown>)[key];
      generations.current[source] += 1;
      setFailure(source, null);
      const current: Array<BackupLists[S][number]> = listsRef.current[source];
      const known = current.some((item) => idOf(item) === idOf(record));
      const next = known
        ? current.map((item) => (idOf(item) === idOf(record) ? record : item))
        : [record, ...current].slice(0, limit);
      listsRef.current = { ...listsRef.current, [source]: next };
      setLists(listsRef.current);
    },
    [apiToken, setFailure],
  );

  const reconcilePlanSchedules = useCallback(
    (changed: ReadonlyMap<string, ScheduleRecord>, removed?: string) => {
      if (apiTokenRef.current !== apiToken) return;
      const { policies } = listsRef.current;
      if (
        !policies.some(
          ({ schedule_id }) =>
            schedule_id === removed || changed.has(schedule_id),
        )
      )
        return;
      generations.current.policies += 1;
      const next = policies.flatMap((plan) => {
        if (plan.schedule_id === removed) return [];
        const record = changed.get(plan.schedule_id);
        return record ? [applyPlanSchedule(plan, record)] : [plan];
      });
      listsRef.current = { ...listsRef.current, policies: next };
      setLists(listsRef.current);
    },
    [apiToken],
  );

  const createBackupPolicy = useCallback(
    async (request: CreateBackupPolicyRequest) => {
      const response = await apiPost<BackupPolicyRecord>(
        "/api/v1/backup-policies",
        apiToken,
        request,
      );
      store("policies", response);
      await onAuditChanged();
      return response;
    },
    [apiToken, onAuditChanged, store],
  );

  const updateBackupPolicy = useCallback(
    async (scheduleId: string, request: UpdateBackupPolicyRequest) => {
      const response = await apiPut<BackupPolicyRecord>(
        `/api/v1/backup-policies/${encodeURIComponent(scheduleId)}`,
        apiToken,
        request,
      );
      store("policies", response);
      await onAuditChanged();
      return response;
    },
    [apiToken, onAuditChanged, store],
  );

  const pruneBackupPolicies = useCallback(
    async (request: BackupPolicyPruneRequest) => {
      const response = await apiPost<BackupPolicyPruneResponse>(
        "/api/v1/backup-policies/prune",
        apiToken,
        request,
      );
      const removedSome =
        !response.dry_run &&
        response.policies.some((policy) => policy.pruned_rows > 0);
      if (removedSome) refreshBackupHistory();
      await onAuditChanged();
      return response;
    },
    [apiToken, refreshBackupHistory, onAuditChanged],
  );

  const createRestorePlan = useCallback(
    async (request: CreateRestorePlanRequest) => {
      const response = await apiPost<RestorePlanRecord>(
        "/api/v1/restore-plans",
        apiToken,
        request,
      );
      store("restorePlans", response);
      await onAuditChanged();
      return response;
    },
    [apiToken, onAuditChanged, store],
  );

  const createMigrationLink = useCallback(
    async (request: CreateMigrationLinkRequest) => {
      const response = await apiPost<MigrationLinkRecord>(
        "/api/v1/migration-links",
        apiToken,
        request,
      );
      store("migrationLinks", response);
      await onAuditChanged();
      return response;
    },
    [apiToken, onAuditChanged, store],
  );

  const createMigrationRun = useCallback(
    async (request: CreateMigrationRunRequest) => {
      const response = await apiPost<CreateMigrationRunResponse>(
        "/api/v1/migration-runs",
        apiToken,
        request,
      );
      store("migrationLinks", response.migration_link);
      await onAuditChanged();
      return response;
    },
    [apiToken, onAuditChanged, store],
  );

  /** The file and the request have changed in the same commit. */
  const storeFile = useCallback(
    async (file: BackupArtifactRecord) => {
      if (apiTokenRef.current !== apiToken) return file;
      refreshBackupHistory();
      await onAuditChanged();
      return file;
    },
    [apiToken, refreshBackupHistory, onAuditChanged],
  );

  const uploadBackupArtifact = useCallback(
    async (backupId: string, request: UploadBackupArtifactRequest) =>
      storeFile(
        await apiPost<BackupArtifactRecord>(
          `/api/v1/backups/${backupId}/artifact`,
          apiToken,
          request,
        ),
      ),
    [apiToken, storeFile],
  );

  const uploadBackupArtifactChunked = useCallback(
    async (backupId: string, objectKey: string, file: File) =>
      storeFile(
        await uploadBackupFileInParts(apiToken, backupId, objectKey, file),
      ),
    [apiToken, storeFile],
  );

  const handoffBackupArtifact = useCallback(
    async (backupId: string, request: BackupArtifactHandoffRequest) => {
      const response = await apiPost<BackupArtifactHandoffRecord>(
        `/api/v1/backups/${backupId}/artifact-handoff`,
        apiToken,
        request,
      );
      await storeFile(response.artifact);
      return response;
    },
    [apiToken, storeFile],
  );

  const downloadBackupArtifact = useCallback(
    async (backupId: string) => {
      try {
        return await apiGetBlob(
          `/api/v1/backups/${backupId}/artifact`,
          apiToken,
        );
      } catch (error) {
        if (apiTokenRef.current === apiToken && isApiUnauthorized(error)) {
          onUnauthorized();
        }
        throw error;
      }
    },
    [apiToken, onUnauthorized],
  );

  return {
    backupHistoryRevision,
    refreshBackupHistory,
    backupPolicies: lists.policies,
    backupPoliciesEvidenceAvailable: known.policies,
    backups: lists.requests,
    backupSourcesError,
    beginHomeBackupsHydration,
    clearBackups,
    createBackupPolicy,
    createMigrationLink,
    createMigrationRun,
    createRestorePlan,
    downloadBackupArtifact,
    handoffBackupArtifact,
    hydrateHomeBackups,
    loadBackupArtifacts,
    loadBackupPolicies,
    loadBackupRequestArtifactProjections,
    loadBackupRequests,
    loadMigrationLinks,
    loadRestorePlans,
    migrationLinks: lists.migrationLinks,
    migrationLinksKnown: known.migrationLinks,
    pruneBackupPolicies,
    reconcilePlanSchedules,
    restorePlans: lists.restorePlans,
    restorePlansKnown: known.restorePlans,
    updateBackupPolicy,
    uploadBackupArtifact,
    uploadBackupArtifactChunked,
  };
}
