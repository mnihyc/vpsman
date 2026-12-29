import { useEffect, useMemo } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { useSteadyRefresh } from "../../hooks/useSteadyRefresh";
import { jobIsFinal } from "../../jobLabels";
import { stagesEnded } from "../../jobStages";
import type { JobHistoryRecord, JobRolloutRecord } from "../../types";

/** Stages change without a live event. */
const REFRESH_MS = 10_000;

/**
 * The stages of the listed jobs that are still going, by job id. A job that
 * waits for a person looks like any running job otherwise. Asks only while one
 * of the jobs could have stages.
 */
export function useOpenStages(
  jobs: readonly JobHistoryRecord[],
): ReadonlyMap<string, JobRolloutRecord> {
  const { jobRollouts, loadJobRollouts } = useConsole().dashboard;
  const possible = jobs
    .filter((job) => !jobIsFinal(job.status) && job.target_count > 1)
    .map((job) => job.id)
    .join(" ");
  const read = () =>
    possible
      ? loadJobRollouts().catch(() => {
          // Without stages the job still shows its own state.
        })
      : undefined;
  useEffect(() => {
    void read();
    // Another job that could have stages is the only reason to ask at once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [possible]);
  useSteadyRefresh(read, REFRESH_MS);
  return useMemo(
    () =>
      new Map(
        jobRollouts
          .filter((rollout) => !stagesEnded(rollout))
          .map((rollout) => [rollout.job_id, rollout]),
      ),
    [jobRollouts],
  );
}
