import type { AuthSession } from "../authSession";
import { useCallback, useRef, useState } from "react";
import {
  apiGet,
  apiPost,
  buildListPath,
  isApiUnauthorized,
  LatestReadConsumer,
} from "../api";
import { HISTORY_DETAIL_LIMIT } from "../constants";
import { errorText } from "../errorText";
import {
  snapshotSourceAvailable,
  snapshotSourceError,
  type SnapshotSource,
} from "../homeSnapshot";
import type {
  AuditLogRecord,
  HistoryExportRecord,
  HistoryRetentionPolicyRecord,
  HistoryRetentionPolicyRequest,
  HistoryRetentionPruneRequest,
  HistoryRetentionPruneResponse,
} from "../types";

export function useAuditData(apiToken: AuthSession | null, onUnauthorized: () => void) {
  const [audits, setAudits] = useState<AuditLogRecord[]>([]);
  const [auditsTruncated, setAuditsTruncated] = useState(false);
  const [historyRetentionPolicies, setHistoryRetentionPolicies] = useState<
    HistoryRetentionPolicyRecord[]
  >([]);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  // The operation fence owns only the shared loading indicator. Each source
  // has its own revision and consumer so a newer audit-log read cannot cancel
  // or overwrite the retention-policy projection (and vice versa).
  const auditLoadOperationGeneration = useRef(0);
  const auditLogLoadGeneration = useRef(0);
  const retentionPolicyLoadGeneration = useRef(0);
  const auditLogLoadConsumer = useRef(
    new LatestReadConsumer<AuditLogRecord[]>(),
  );
  const retentionPolicyLoadConsumer = useRef(
    new LatestReadConsumer<HistoryRetentionPolicyRecord[]>(),
  );
  const homeAuditHydrationRef = useRef<{
    auditLogGeneration: number;
    operationGeneration: number;
  } | null>(null);
  const auditProjectionFailuresRef = useRef<AuditProjectionFailures>({
    auditLog: null,
    retentionPolicies: null,
  });
  const currentApiToken = useRef(apiToken);
  currentApiToken.current = apiToken;

  const handleAuditUnauthorized = useCallback(() => {
    if (currentApiToken.current !== apiToken) {
      return;
    }
    auditLoadOperationGeneration.current += 1;
    auditLogLoadGeneration.current += 1;
    retentionPolicyLoadGeneration.current += 1;
    auditLogLoadConsumer.current.discardPending([]);
    retentionPolicyLoadConsumer.current.discardPending([]);
    homeAuditHydrationRef.current = null;
    auditProjectionFailuresRef.current = {
      auditLog: null,
      retentionPolicies: null,
    };
    currentApiToken.current = null;
    onUnauthorized();
    setAudits([]);
    setAuditsTruncated(false);
    setHistoryRetentionPolicies([]);
    setAuditError("Sign in again.");
    setAuditLoading(false);
  }, [apiToken, onUnauthorized]);

  const rejectAction = useCallback(
    (error: unknown): never => {
      if (isApiUnauthorized(error)) handleAuditUnauthorized();
      throw error;
    },
    [handleAuditUnauthorized],
  );

  const loadRetentionPolicies = useCallback(async (): Promise<void> => {
    if (currentApiToken.current !== apiToken) return;
    const operationGeneration = ++auditLoadOperationGeneration.current;
    const generation = ++retentionPolicyLoadGeneration.current;
    const isCurrent = () =>
      retentionPolicyLoadGeneration.current === generation &&
      currentApiToken.current === apiToken;
    const publish = (failure: string | null) => {
      auditProjectionFailuresRef.current.retentionPolicies = failure;
      setAuditError(
        formatAuditProjectionFailures(auditProjectionFailuresRef.current),
      );
    };
    setAuditLoading(true);
    publish(null);
    try {
      const policies = await retentionPolicyLoadConsumer.current.enqueue(() =>
        apiGet<HistoryRetentionPolicyRecord[]>(
          "/api/v1/history/retention-policies",
          apiToken,
        ),
      );
      if (!isCurrent()) return;
      setHistoryRetentionPolicies(policies);
      publish(null);
    } catch (error) {
      if (!isCurrent()) return;
      if (isApiUnauthorized(error)) {
        handleAuditUnauthorized();
        return;
      }
      publish(`Retention: ${errorText(error)}`);
    } finally {
      if (
        auditLoadOperationGeneration.current === operationGeneration &&
        currentApiToken.current === apiToken
      ) {
        setAuditLoading(false);
      }
    }
  }, [apiToken, handleAuditUnauthorized]);

  const loadAuditLogs = useCallback((): Promise<void> => {
    if (currentApiToken.current !== apiToken) {
      return Promise.resolve();
    }
    const operationGeneration = ++auditLoadOperationGeneration.current;
    const auditLogGeneration = ++auditLogLoadGeneration.current;
    auditProjectionFailuresRef.current.auditLog = null;
    setAuditLoading(true);
    setAuditError(
      formatAuditProjectionFailures(auditProjectionFailuresRef.current),
    );
    return (async () => {
      try {
        const records = await auditLogLoadConsumer.current.enqueue(() =>
          apiGet<AuditLogRecord[]>(
            buildListPath("/api/v1/audit", {
              limit: HISTORY_DETAIL_LIMIT,
              sort: "created_at",
              dir: "desc",
            }),
            apiToken,
          ),
        );
        if (
          auditLogLoadGeneration.current !== auditLogGeneration ||
          currentApiToken.current !== apiToken
        ) {
          return;
        }
        setAudits(records);
        setAuditsTruncated(records.length >= HISTORY_DETAIL_LIMIT);
        auditProjectionFailuresRef.current.auditLog = null;
        setAuditError(
          formatAuditProjectionFailures(auditProjectionFailuresRef.current),
        );
      } catch (error) {
        if (
          auditLogLoadGeneration.current !== auditLogGeneration ||
          currentApiToken.current !== apiToken
        ) {
          return;
        }
        if (isApiUnauthorized(error)) {
          handleAuditUnauthorized();
        } else {
          auditProjectionFailuresRef.current.auditLog = `Activity log: ${errorText(error)}`;
          setAuditError(
            formatAuditProjectionFailures(auditProjectionFailuresRef.current),
          );
        }
      } finally {
        if (
          auditLoadOperationGeneration.current === operationGeneration &&
          currentApiToken.current === apiToken
        ) {
          setAuditLoading(false);
        }
      }
    })();
  }, [apiToken, handleAuditUnauthorized]);

  const beginHomeAuditHydration = useCallback(() => {
    const operationGeneration = ++auditLoadOperationGeneration.current;
    const auditLogGeneration = ++auditLogLoadGeneration.current;
    homeAuditHydrationRef.current = {
      auditLogGeneration,
      operationGeneration,
    };
    auditProjectionFailuresRef.current.auditLog = null;
    setAuditError(
      formatAuditProjectionFailures(auditProjectionFailuresRef.current),
    );
    setAuditLoading(true);
    return operationGeneration;
  }, []);

  const hydrateHomeAudit = useCallback(
    (generation: number, source: SnapshotSource<AuditLogRecord[]>) => {
      if (currentApiToken.current !== apiToken) {
        return;
      }
      const hydration = homeAuditHydrationRef.current;
      if (
        hydration?.operationGeneration !== generation ||
        auditLogLoadGeneration.current !== hydration.auditLogGeneration
      ) {
        return;
      }
      if (snapshotSourceAvailable(source)) {
        setAudits(source.data);
        setAuditsTruncated(source.data.length >= HISTORY_DETAIL_LIMIT);
      }
      auditProjectionFailuresRef.current.auditLog = snapshotSourceError(
        "Activity log",
        source,
      );
      setAuditError(
        formatAuditProjectionFailures(auditProjectionFailuresRef.current),
      );
      if (auditLoadOperationGeneration.current === generation) {
        setAuditLoading(false);
      }
    },
    [apiToken],
  );

  /**
   * One page of the log, newest first. The search text is matched against
   * event, operator, action, target and command hash by the control plane.
   * The result belongs to the caller and does not replace the shared rows.
   */
  const queryAuditLogs = useCallback(
    async (query: { limit: number; offset?: number; q?: string }) => {
      try {
        return await apiGet<AuditLogRecord[]>(
          buildListPath("/api/v1/audit", {
            ...query,
            sort: "created_at",
            dir: "desc",
          }),
          apiToken,
        );
      } catch (error) {
        return rejectAction(error);
      }
    },
    [apiToken, rejectAction],
  );

  const loadAuditEvent = useCallback(
    async (auditId: string): Promise<AuditLogRecord | null> => {
      const normalizedId = auditId.trim();
      if (!normalizedId || currentApiToken.current !== apiToken) {
        return null;
      }
      try {
        const record = await apiGet<AuditLogRecord>(
          `/api/v1/audit/${encodeURIComponent(normalizedId)}`,
          apiToken,
        );
        if (currentApiToken.current !== apiToken) {
          return null;
        }
        return record;
      } catch (error) {
        return rejectAction(error);
      }
    },
    [apiToken, rejectAction],
  );

  const upsertHistoryRetentionPolicy = useCallback(
    async (
      request: HistoryRetentionPolicyRequest,
    ): Promise<HistoryRetentionPolicyRecord> => {
      try {
        const policy = await apiPost<HistoryRetentionPolicyRecord>(
          "/api/v1/history/retention-policies",
          apiToken,
          request,
        );
        if (currentApiToken.current === apiToken) {
          retentionPolicyLoadGeneration.current += 1;
          setHistoryRetentionPolicies((current) =>
            current.some((stored) => stored.domain === policy.domain)
              ? current.map((stored) =>
                  stored.domain === policy.domain ? policy : stored,
                )
              : [policy, ...current],
          );
        }
        return policy;
      } catch (error) {
        return rejectAction(error);
      }
    },
    [apiToken, rejectAction],
  );

  const pruneHistoryRetention = useCallback(
    async (request: HistoryRetentionPruneRequest) => {
      try {
        return await apiPost<HistoryRetentionPruneResponse>(
          "/api/v1/history/retention-prune",
          apiToken,
          request,
        );
      } catch (error) {
        return rejectAction(error);
      }
    },
    [apiToken, rejectAction],
  );

  const loadHistoryExport = useCallback(
    async (domains: string,options?:{limit:number;clientId?:string;jobId?:string}) => {
      try {
        const params=new URLSearchParams({limit:String(options?.limit??1000),domains});
        if(options?.clientId)params.set("client_id",options.clientId);
        if(options?.jobId)params.set("job_id",options.jobId);
        return await apiGet<HistoryExportRecord>(
          `/api/v1/history/export?${params}`,
          apiToken,
        );
      } catch (error) {
        return rejectAction(error);
      }
    },
    [apiToken, rejectAction],
  );

  const clearAudits = useCallback(() => {
    auditLoadOperationGeneration.current += 1;
    auditLogLoadGeneration.current += 1;
    retentionPolicyLoadGeneration.current += 1;
    auditLogLoadConsumer.current.discardPending([]);
    retentionPolicyLoadConsumer.current.discardPending([]);
    homeAuditHydrationRef.current = null;
    auditProjectionFailuresRef.current = {
      auditLog: null,
      retentionPolicies: null,
    };
    currentApiToken.current = null;
    setAudits([]);
    setAuditsTruncated(false);
    setHistoryRetentionPolicies([]);
    setAuditError(null);
    setAuditLoading(false);
  }, []);

  return {
    auditError,
    beginHomeAuditHydration,
    auditLoading,
    audits,
    auditsTruncated,
    clearAudits,
    historyRetentionPolicies,
    hydrateHomeAudit,
    loadAuditLogs,
    loadAuditEvent,
    loadHistoryExport,
    loadRetentionPolicies,
    pruneHistoryRetention,
    queryAuditLogs,
    upsertHistoryRetentionPolicy,
  };
}

type AuditProjectionFailures = {
  auditLog: string | null;
  retentionPolicies: string | null;
};

function formatAuditProjectionFailures(
  failures: AuditProjectionFailures,
): string | null {
  return (
    [failures.auditLog, failures.retentionPolicies]
      .filter((failure) => failure !== null)
      .join("; ") || null
  );
}
