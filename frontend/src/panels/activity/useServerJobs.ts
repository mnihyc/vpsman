import { useCallback, useEffect, useState } from "react";
import { apiPost } from "../../api";
import { useConsole } from "../../console/ConsoleContext";
import { errorText } from "../../errorText";
import type { JobSearchPage } from "../../jobHistorySearch";
import type { JobHistoryRecord } from "../../types";
import { timestampMillis } from "../../utils";
import { serverCondition } from "../jobs/jobQuery";

/** As many as the log gives results of one server at once. */
const PAGE = 500;

type Known = {
  clientId: string | null;
  /** Where older jobs go on. Null: there are none. */
  cursor: string | null;
  error: string | null;
  jobs: JobHistoryRecord[];
  pages: number;
};

const NOTHING: Known = {
  clientId: null,
  cursor: null,
  error: null,
  jobs: [],
  pages: 0,
};

/**
 * The jobs of one server, back to its oldest result in the log. The log keeps
 * results under the server. What a job did and who started it is in its
 * request, which names the servers only inside, where the control plane does
 * not search.
 */
export function useServerJobs(
  clientId: string | null,
  oldestResult: string | null,
) {
  const { apiToken } = useConsole().dashboard;
  const [state, setState] = useState(NOTHING);
  const known = state.clientId === clientId ? state : NOTHING;
  const oldestJob = known.jobs[known.jobs.length - 1];
  const reading =
    clientId !== null &&
    known.error === null &&
    (known.pages === 0 ||
      (known.cursor !== null &&
        oldestResult !== null &&
        timestampMillis(oldestJob.created_at) > timestampMillis(oldestResult)));

  useEffect(() => {
    if (!reading || clientId === null) return undefined;
    const request = new AbortController();
    apiPost<JobSearchPage>(
      "/api/v1/jobs/search",
      apiToken,
      {
        cursor: known.cursor,
        limit: PAGE,
        q: serverCondition(clientId),
        target_client_ids: [clientId],
        sort: [{ desc: true, id: "created_at" }],
      },
      request.signal,
    )
      .then((page) => ({
        cursor: page.next_cursor,
        error: null,
        jobs: [...known.jobs, ...page.rows],
        pages: known.pages + 1,
      }))
      .catch((reason: unknown) => ({ ...known, error: errorText(reason) }))
      .then((next) => {
        if (!request.signal.aborted) setState({ ...next, clientId });
      });
    return () => request.abort();
  }, [apiToken, clientId, known, reading]);

  const retry = useCallback(
    () => setState((current) => ({ ...current, error: null })),
    [],
  );
  return {
    error: known.error,
    jobs: known.jobs,
    /** The first jobs are here, or cannot be read. */
    ready: clientId === null || known.pages > 0 || known.error !== null,
    reading,
    retry,
  };
}
