import { useEffect, useRef, useState } from "react";
import { useConsole } from "../console/ConsoleContext";
import { errorText } from "../errorText";
import { allFinal } from "../jobResults";
import type { JobTargetRecord } from "../types";

/** Quick while something is likely to finish, slower for long jobs. */
function nextDelay(elapsedMs: number): number {
  if (elapsedMs < 10_000) return 500;
  return elapsedMs < 60_000 ? 2_000 : 5_000;
}

/** Missed answers before the person is told; one lost request is normal. */
const TOLERATED_MISSES = 2;

export type JobProgress = {
  /** Set while the results cannot be read. The last known ones stay. */
  error: string | null;
  finished: boolean;
  targets: JobTargetRecord[];
};

/**
 * Follows a job that was just started until every server has a result. It
 * stops when the component goes away; the job itself goes on.
 */
export function useJobProgress(
  jobId: string,
  targetCount: number,
  onFinished?: (targets: JobTargetRecord[]) => void,
): JobProgress {
  const { loadJobTargets } = useConsole().dashboard;
  const [progress, setProgress] = useState<JobProgress & { jobId: string }>({
    error: null,
    finished: false,
    jobId,
    targets: [],
  });
  const finished = useRef(onFinished);
  finished.current = onFinished;
  // A new token gives the loader a new identity; the job is still the same.
  const load = useRef(loadJobTargets);
  load.current = loadJobTargets;

  useEffect(() => {
    let current = true;
    let misses = 0;
    let timer: number | undefined;
    const started = Date.now();
    async function look() {
      try {
        const targets = await load.current(jobId);
        if (!current) return;
        misses = 0;
        const done = allFinal(targets, targetCount);
        setProgress({ error: null, finished: done, jobId, targets });
        if (done) {
          finished.current?.(targets);
          return;
        }
      } catch (error) {
        if (!current) return;
        misses += 1;
        if (misses > TOLERATED_MISSES) {
          setProgress((last) => ({
            ...(last.jobId === jobId
              ? last
              : { finished: false, jobId, targets: [] }),
            error: errorText(error),
          }));
        }
      }
      timer = window.setTimeout(look, nextDelay(Date.now() - started));
    }
    void look();
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [jobId, targetCount]);

  return progress.jobId === jobId
    ? progress
    : { error: null, finished: false, targets: [] };
}
