import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useConsole } from "../console/ConsoleContext";
import { useNavigation } from "../console/navigation";
import { errorText } from "../errorText";
import { baseJobType } from "../jobLabels";
import { DEFAULT_MAX_JOB_TIMEOUT_SECS } from "../jobMaxTimeout";
import { titleNeedsRequest } from "../operationText";
import { canRepeat } from "../repeatJob";
import { repeatStages } from "../runRequest";
import { serverCount } from "../runTargets";
import { selectorExpressionForClientIds } from "../searchExpression";
import type {
  JobHistoryRecord,
  JobOperation,
  JobRolloutRecord,
  JobTargetRecord,
} from "../types";
import { useLoadJobRequest } from "./useJobRequest";
import { useRunReview, type RunReview } from "./useRunReview";

export type RepeatJob = {
  /** Something is being read or sent, and no review is open yet. */
  busy: boolean;
  /**
   * Opens Run with the same job, to change it first. For all of its servers
   * when none are given.
   */
  change: (job: JobHistoryRecord, clientIds?: readonly string[]) => void;
  dismissError: () => void;
  error: string | null;
  /**
   * Reviews the same operation for some of its servers, or for all of them
   * when they are not known here.
   */
  repeat: (
    job: JobHistoryRecord,
    targets?: readonly JobTargetRecord[],
    clientIds?: readonly string[],
  ) => void;
  review: RunReview;
  /** How the job ended that is run again. */
  targets: readonly JobTargetRecord[];
};

/**
 * Runs a former job again. It is a new job in every respect: the servers are
 * resolved now, it is signed now, and it is reviewed like any other.
 */
export function useRepeatJob(): RepeatJob {
  const { dashboard, openRun, permissions } = useConsole();
  const { loadJobTargets, loadJobRollout } = dashboard;
  const { openJob } = useNavigation();
  const load = useLoadJobRequest();
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [targets, setTargets] = useState<readonly JobTargetRecord[]>([]);
  const review = useRunReview(
    useCallback((job: { job_id: string }) => openJob(job.job_id), [openJob]),
  );
  const { close, prepare } = review;
  const current = useRef(true);
  useLayoutEffect(() => {
    current.current = true;
    return () => {
      current.current = false;
    };
  }, []);

  const withRequest = useCallback(
    async (
      job: JobHistoryRecord,
      use: (
        operation: JobOperation,
        rollout: JobRolloutRecord | null,
      ) => Promise<void> | void,
    ): Promise<void> => {
      setReading(true);
      setError(null);
      try {
        const [operation, rollout] = await Promise.all([
          load(job.id, {
            keep: titleNeedsRequest(baseJobType(job.command_type)),
          }),
          permissions.readJobDetails &&
          (job.has_rollout ?? job.target_count > 1)
            ? loadJobRollout(job.id)
            : null,
        ]);
        if (!current.current) return;
        if (!operation) {
          throw new Error(
            "The control plane did not keep the request of this job, so it cannot be repeated.",
          );
        }
        if (!canRepeat(operation)) {
          throw new Error(
            "This kind of job cannot be repeated from here. Start it again on the page it came from.",
          );
        }
        await use(operation, rollout);
      } catch (failure) {
        if (current.current) setError(errorText(failure));
      } finally {
        if (current.current) setReading(false);
      }
    },
    [load, loadJobRollout, permissions.readJobDetails],
  );

  const repeat = useCallback<RepeatJob["repeat"]>(
    (job, known, clientIds) =>
      void withRequest(job, async (operation, rollout) => {
        if (dashboard.registeredUpdatesRequired && operation.type === "agent_update_rollback" && !operation.rollback_sha256_hex) {
          throw new Error("Choose Change and run and enter a registered roll-back hash.");
        }
        const from = known ?? (await loadJobTargets(job.id));
        if (!current.current) return;
        const ids = clientIds ?? from.map((target) => target.client_id);
        setTargets(from);
        prepare({
          buildOperation: () => operation,
          forceUnprivileged: false,
          leaveOutOffline: false,
          maxTimeoutSecs: chosenLimit(job),
          selectorExpression: selectorExpressionForClientIds([...ids]),
          fixedClientIds: ids,
          repeatOrder: rollout,
          stages: null,
          unlockReason: `to run this again on ${serverCount(ids.length)}`,
        });
      }),
    [dashboard.registeredUpdatesRequired, loadJobTargets, prepare, withRequest],
  );

  const change = useCallback<RepeatJob["change"]>(
    (job, clientIds) =>
      void withRequest(job, async (operation, rollout) => {
        const ids =
          clientIds ??
          (await loadJobTargets(job.id)).map((target) => target.client_id);
        if (!current.current) return;
        const stages = repeatStages(rollout, ids);
        openRun({
          stages: !!stages,
          stageOptions: stages ?? undefined,
          maxTimeoutSecs: job.max_timeout_secs,
          operation,
          selectorExpression: selectorExpressionForClientIds([...ids]),
          fixedClientIds: ids,
        });
      }),
    [loadJobTargets, openRun, withRequest],
  );

  const dismissError = useCallback(() => {
    setError(null);
    close();
  }, [close]);

  return {
    busy: reading || (review.step !== "idle" && !review.review),
    change,
    dismissError,
    error: error ?? (review.review ? null : review.error),
    repeat,
    review,
    targets,
  };
}

/** The usual limit is left to the control plane, as for a new job. */
function chosenLimit(job: JobHistoryRecord): number | null {
  return job.max_timeout_secs === DEFAULT_MAX_JOB_TIMEOUT_SECS
    ? null
    : job.max_timeout_secs;
}
