import { useCallback, useEffect, useRef, useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { errorText } from "../../errorText";
import { targetIsFinal, targetReason } from "../../jobLabels";
import {
  beginSubmission,
  createSubmissionGuard,
  finishSubmission,
} from "../../submissionGuard";
import type { HostProcessAttemptRecord, JobOperation } from "../../types";
import { timestampMillis } from "../../utils";
import type { ServerAccess } from "./access";
import { runServerJob, ServerJobError } from "./serverJob";

/**
 * Processes, services and disks show the last list the server has sent, at
 * once and even when it is offline. "Refresh" is a job that replaces it. An
 * outdated list refreshes itself when the tool opens.
 */

type SnapshotRecord = {
  last_attempt: HostProcessAttemptRecord | null;
  observed_at: string | null;
};

export type SnapshotProblem = { jobId: string | null; text: string };

export type Snapshot<T> = {
  data: T | null;
  /** The stored list could not be loaded at all. */
  loadError: string | null;
  loading: boolean;
  /** Reads the server again. False when it did not work or was not needed. */
  refresh: (options?: { detect: boolean }) => Promise<boolean>;
  /** Why the list is older than it should be. */
  refreshProblem: SnapshotProblem | null;
  refreshing: boolean;
  reload: () => Promise<void>;
};

export function useSnapshot<T extends SnapshotRecord>({
  access,
  clientId,
  load,
  maxAgeSecs,
  maxTimeoutSecs,
  operation,
}: {
  access: ServerAccess;
  clientId: string;
  load: (clientId: string) => Promise<T>;
  /** Older lists are refreshed when the tool opens. */
  maxAgeSecs: number;
  maxTimeoutSecs: number;
  /** What a refresh asks the server for, given the list so far. */
  operation: (current: T | null) => JobOperation;
}): Snapshot<T> {
  const { dashboard } = useConsole();
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshProblem, setRefreshProblem] = useState<SnapshotProblem | null>(
    null,
  );
  const guard = useRef(createSubmissionGuard());
  // Answers for a server that is no longer shown are thrown away.
  const generation = useRef(0);
  const latest = useRef({ access, dashboard, data, load, operation });
  latest.current = { access, dashboard, data, load, operation };

  const reload = useCallback(async () => {
    const current = generation.current;
    try {
      const next = await latest.current.load(clientId);
      if (generation.current !== current) return;
      latest.current.data = next;
      setData(next);
      setLoadError(null);
    } catch (error) {
      if (generation.current === current) setLoadError(errorText(error));
    } finally {
      if (generation.current === current) setLoading(false);
    }
  }, [clientId]);

  const refresh = useCallback(
    async (options?: { detect: boolean }) => {
      const wanted = latest.current.operation(
        options?.detect ? null : latest.current.data,
      );
      const key = `${clientId}:${JSON.stringify(wanted)}`;
      if (!beginSubmission(guard.current, key)) return false;
      const current = generation.current;
      let successful = false;
      setRefreshing(true);
      setRefreshProblem(null);
      try {
        await runServerJob(latest.current.dashboard, {
          clientId,
          confirmed: false,
          maxTimeoutSecs,
          operation: wanted,
          privilegeMaterial: null,
        });
        successful = true;
      } catch (error) {
        if (generation.current === current) {
          setRefreshProblem(problemOf(error));
        }
      }
      await reload();
      finishSubmission(guard.current, key, successful);
      if (generation.current === current) setRefreshing(false);
      return successful;
    },
    [clientId, maxTimeoutSecs, reload],
  );

  useEffect(() => {
    generation.current += 1;
    const current = generation.current;
    guard.current = createSubmissionGuard();
    latest.current.data = null;
    setData(null);
    setLoading(true);
    setLoadError(null);
    setRefreshProblem(null);
    setRefreshing(false);
    void reload().then(() => {
      if (
        generation.current === current &&
        latest.current.access.blocked === null &&
        isOlderThan(latest.current.data, maxAgeSecs)
      ) {
        void refresh();
      }
    });
    return () => {
      generation.current += 1;
    };
  }, [clientId, maxAgeSecs, refresh, reload]);

  return {
    data,
    loadError,
    loading,
    refresh,
    refreshing,
    refreshProblem: refreshProblem ?? failedAttempt(data),
    reload,
  };
}

function problemOf(error: unknown): SnapshotProblem {
  return error instanceof ServerJobError
    ? { jobId: error.jobId, text: error.message }
    : { jobId: null, text: errorText(error) };
}

/** A refresh that somebody started earlier, perhaps elsewhere, and failed. */
function failedAttempt(record: SnapshotRecord | null): SnapshotProblem | null {
  const attempt = record?.last_attempt;
  // One that is still running has not failed.
  if (!attempt || !targetIsFinal(attempt.status)) return null;
  if (attempt.status === "completed") return null;
  return {
    jobId: attempt.job_id,
    text: targetReason(attempt) ?? "The last refresh did not work",
  };
}

function isOlderThan(
  record: SnapshotRecord | null,
  seconds: number,
  now = Date.now(),
): boolean {
  if (!record) return false;
  if (!record.observed_at) return true;
  const observed = timestampMillis(record.observed_at);
  return !Number.isFinite(observed) || now - observed > seconds * 1_000;
}
