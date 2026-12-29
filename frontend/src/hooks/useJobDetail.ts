import { useCallback, useEffect, useRef, useState } from "react";
import { LatestReadConsumer } from "../api";
import { useConsole } from "../console/ConsoleContext";
import { errorText } from "../errorText";
import { jobIsFinal } from "../jobLabels";
import { stagesEnded } from "../jobStages";
import type {
  JobHistoryRecord,
  JobOutputCompareMode,
  JobOutputComparisonRecord,
  JobRolloutRecord,
  JobTargetRecord,
} from "../types";

/** Without live events, and for stages, which have none, look now and then. */
const POLL_MS = 5_000;

export type JobDetail = {
  compare: (mode?: JobOutputCompareMode) => void;
  comparing: boolean;
  comparison: JobOutputComparisonRecord | null;
  comparisonError: string | null;
  comparisonMode: JobOutputCompareMode;
  job: JobHistoryRecord | null;
  /** The job itself cannot be shown. */
  jobError: string | null;
  /** The results could not be read again; the last known ones are kept. */
  refreshError: string | null;
  refresh: () => void;
  /** Null for a job that does not run in stages. */
  rollout: JobRolloutRecord | null;
  setRollout: (rollout: JobRolloutRecord) => void;
  targets: JobTargetRecord[];
  /** False until the servers of the job were read once. */
  targetsLoaded: boolean;
};

/**
 * Everything about one job except its output, kept up to date while it is
 * open. Mount it once per job (`key={jobId}`), so nothing has to be told apart
 * from the job shown before.
 */
export function useJobDetail(jobId: string): JobDetail {
  const { dashboard, preferences } = useConsole();
  const { documentVisible, jobDetailsInvalidation, jobs, wsState } = dashboard;
  const listed = jobs.find((job) => job.id === jobId) ?? null;
  const [loaded, setLoaded] = useState<JobHistoryRecord | null>(null);
  const [jobError, setJobError] = useState<string | null>(null);
  const [targets, setTargets] = useState<JobTargetRecord[]>([]);
  const [targetsLoaded, setTargetsLoaded] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [rollout, setRollout] = useState<JobRolloutRecord | null>(null);
  const [comparison, setComparison] =
    useState<JobOutputComparisonRecord | null>(null);
  const [comparing, setComparing] = useState(false);
  const [comparisonError, setComparisonError] = useState<string | null>(null);
  const [comparisonMode, setComparisonMode] = useState(
    preferences.bulk_output_compare_mode,
  );
  // One of the two can be behind: the list follows events, the page its reads.
  const job =
    listed && loaded
      ? jobIsFinal(loaded.status) && !jobIsFinal(listed.status)
        ? loaded
        : listed
      : (listed ?? loaded);
  const final = jobIsFinal(job?.status);

  // The newest loaders without making them reasons to load again.
  const calls = useRef(dashboard);
  calls.current = dashboard;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  /** Whether the job runs in stages; null until that is known. */
  const staged = useRef<boolean | null>(null);
  const isListed = useRef(false);
  isListed.current = listed !== null;

  const reads = useRef(new LatestReadConsumer<void>());
  const refresh = useCallback(() => {
    // One read at a time and one more after it, however many events arrive.
    void reads.current.enqueue(async () => {
      if (!mounted.current) return;
      const api = calls.current;
      const [jobRead, targetRead, rolloutRead] = await Promise.allSettled([
        isListed.current ? Promise.resolve(null) : api.loadJob(jobId),
        api.loadJobTargets(jobId),
        staged.current ? api.loadJobRollout(jobId) : Promise.resolve(null),
      ]);
      if (!mounted.current) return;
      if (jobRead.status === "fulfilled") {
        if (jobRead.value) setLoaded(jobRead.value);
        setJobError(null);
      } else {
        setJobError(errorText(jobRead.reason));
      }
      if (targetRead.status === "fulfilled") {
        setTargets(targetRead.value);
        setTargetsLoaded(true);
        setRefreshError(null);
      } else {
        setRefreshError(errorText(targetRead.reason));
      }
      if (rolloutRead.status === "fulfilled" && rolloutRead.value) {
        setRollout(rolloutRead.value);
      }
      if (staged.current !== null || targetRead.status === "rejected") return;
      // Stages need two servers. For those the list tells, because asking for
      // the stages of a job that has none is an error.
      if (targetRead.value.length < 2) {
        staged.current = false;
        return;
      }
      try {
        const found = (await api.loadJobRollouts()).find(
          (rollout) => rollout.job_id === jobId,
        );
        staged.current = found !== undefined;
        if (found && mounted.current) setRollout(found);
      } catch {
        // Still unknown, so the next refresh asks again.
      }
    });
  }, [jobId]);
  useEffect(refresh, [refresh]);

  // Live events name the jobs that changed; each one is acted on once.
  const seen = useRef(jobDetailsInvalidation?.generation ?? 0);
  useEffect(() => {
    if (!jobDetailsInvalidation) return;
    if (jobDetailsInvalidation.generation <= seen.current) return;
    seen.current = jobDetailsInvalidation.generation;
    if (jobDetailsInvalidation.job_ids.includes(jobId)) refresh();
  }, [jobDetailsInvalidation, jobId, refresh]);

  const stagesRunning = rollout !== null && !stagesEnded(rollout);
  const poll =
    documentVisible &&
    (stagesRunning || (!final && wsState !== "connected"));
  useEffect(() => {
    if (!poll) return undefined;
    const timer = window.setInterval(refresh, POLL_MS);
    return () => window.clearInterval(timer);
  }, [poll, refresh]);

  const comparisonTurn = useRef(0);
  const compare = useCallback(
    async (mode?: JobOutputCompareMode) => {
      const chosen = mode ?? comparisonMode;
      const turn = (comparisonTurn.current += 1);
      setComparisonMode(chosen);
      setComparing(true);
      setComparisonError(null);
      try {
        const result = await calls.current.loadJobOutputComparison(
          jobId,
          chosen,
        );
        if (!mounted.current || comparisonTurn.current !== turn) return;
        setComparison(result);
      } catch (error) {
        if (!mounted.current || comparisonTurn.current !== turn) return;
        setComparisonError(errorText(error));
      } finally {
        if (mounted.current && comparisonTurn.current === turn) {
          setComparing(false);
        }
      }
    },
    [comparisonMode, jobId],
  );

  // Comparing reads the complete output of every server, so it happens once:
  // when the job has ended, or has already ended when it is opened.
  const compared = useRef(false);
  const several = targets.length > 1;
  useEffect(() => {
    if (!final || !several || compared.current) return;
    compared.current = true;
    void compare();
  }, [compare, final, several]);

  // The last servers report just before the job ends.
  const wasFinal = useRef(final);
  useEffect(() => {
    if (final && !wasFinal.current) refresh();
    wasFinal.current = final;
  }, [final, refresh]);

  return {
    compare,
    comparing,
    comparison,
    comparisonError,
    comparisonMode,
    job,
    jobError,
    refresh,
    refreshError,
    rollout,
    setRollout,
    targets,
    targetsLoaded,
  };
}
