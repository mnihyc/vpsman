import { useCallback, useEffect, useRef, useState } from "react";
import { apiPost } from "../api";
import { useConsole } from "../console/ConsoleContext";
import { errorText } from "../errorText";
import type { JobSearchPage } from "../jobHistorySearch";
import { jobIsFinal } from "../jobLabels";
import type { JobHistoryRecord } from "../types";
import { useSteadyRefresh } from "./useSteadyRefresh";

const WHILE_RUNNING_MS = 5_000;
const OTHERWISE_MS = 30_000;

type RecentJobs = {
  /** Set when the last read failed. The jobs read before stay. */
  error: string | null;
  /** Null until the first answer. */
  jobs: JobHistoryRecord[] | null;
  reload: () => void;
};

/**
 * The newest jobs that match a search, e.g. the runs of one schedule. Keeps
 * itself fresh, faster while one of them is still running. A null query reads
 * nothing.
 */
export function useRecentJobs(
  query: string | null,
  limit: number,
  clientId?: string,
): RecentJobs {
  const { apiToken } = useConsole().dashboard;
  const [state, setState] = useState<{
    error: string | null;
    jobs: JobHistoryRecord[] | null;
    query: string | null;
  }>({ error: null, jobs: null, query: null });
  const reading = useRef<AbortController | null>(null);

  const reload = useCallback(async () => {
    if (!apiToken || !query) return;
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    try {
      const page = await apiPost<JobSearchPage>(
        "/api/v1/jobs/search",
        apiToken,
        {
          cursor: null,
          limit,
          q: query,
          target_client_ids: clientId ? [clientId] : undefined,
          sort: [{ desc: true, id: "created_at" }],
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setState({ error: null, jobs: page.rows, query });
    } catch (error) {
      if (controller.signal.aborted) return;
      setState((current) => ({
        error: errorText(error),
        jobs: current.query === query ? current.jobs : null,
        query,
      }));
    }
  }, [apiToken, limit, query, clientId]);

  useEffect(() => {
    void reload();
    return () => reading.current?.abort();
  }, [reload]);

  const current = state.query === query ? state : null;
  const running = current?.jobs?.some((job) => !jobIsFinal(job.status));
  useSteadyRefresh(reload, running ? WHILE_RUNNING_MS : OTHERWISE_MS);

  return {
    error: current?.error ?? null,
    jobs: current?.jobs ?? null,
    reload: () => void reload(),
  };
}
