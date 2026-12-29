import { useCallback, useEffect, useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { errorText } from "../../errorText";
import { targetStatusLook, type StateLook } from "../../jobLabels";
import type { JobHistoryRecord, JobTargetRecord } from "../../types";

type Results = ReadonlyMap<string, JobTargetRecord>;
const EMPTY: Results = new Map();

/**
 * Read a visible page of jobs for one exact server. A job-wide outcome
 * cannot tell us which server failed or which one is still waiting.
 */
export function useServerResults(
  jobs: readonly JobHistoryRecord[] | null,
  clientId: string | null,
) {
  const { apiToken, loadExactJobTargetStatuses } = useConsole().dashboard;
  const [revision, setRevision] = useState(0);
  const retry = useCallback(() => setRevision((n) => n + 1), []);
  const [answer, setAnswer] = useState<{
    key: string;
    results: Results;
    error: string | null;
  } | null>(null);
  const key = JSON.stringify([apiToken?.epoch, clientId]);
  useEffect(() => {
    if (!clientId || !jobs?.length) return;
    let current = true;
    loadExactJobTargetStatuses(
      jobs.map((job) => ({ client_id: clientId, job_id: job.id })),
    )
      .then((targets) => {
        if (!current) return;
        // The API guarantees a matching pair in request order. Keep an
        // incomplete response from looking like a successful lookup.
        if (
          targets.length !== jobs.length ||
          targets.some(
            (row, i) => row.client_id !== clientId || row.job_id !== jobs[i].id,
          )
        )
          throw new Error("The control plane returned different job targets.");
        setAnswer({
          key,
          results: new Map(targets.map((target) => [target.job_id, target])),
          error: null,
        });
      })
      .catch((failure) => {
        if (current)
          setAnswer({ key, results: EMPTY, error: errorText(failure) });
      });
    return () => {
      current = false;
    };
  }, [clientId, jobs, key, revision, loadExactJobTargetStatuses]);

  const own = jobs?.length && answer?.key === key ? answer : null;
  const results = own?.results ?? EMPTY;
  const error = own?.error ?? null;
  function statusOf(id: string): StateLook {
    const target = results.get(id);
    return target
      ? targetStatusLook(target.status)
      : {
          label: error ? "Unavailable" : "Checking…",
          tone: "off",
        };
  }
  return { error, results, retry, statusOf };
}
