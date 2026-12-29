import { JOB_COMMAND_SAFETY_BY_OPERATION_TYPE } from "../../generated/protocolContracts";
import { baseJobType, targetIsFinal } from "../../jobLabels";
import { quoteSelectorValue } from "../../searchExpression";
import type { JobHistoryRecord } from "../../types";

/**
 * Why a job waits although its server is connected. Some jobs, such as applying
 * settings or updating the agent, need the server for themselves: they start
 * when nothing else runs there, and everything after them waits until they are
 * done. An open terminal counts as running.
 */

type QueuedJob = Pick<JobHistoryRecord, "command_type" | "created_at" | "id">;

export type ActiveJob = {
  job: JobHistoryRecord;
  /** How far it is on this one server. */
  status: string;
};

export function needsServerAlone(commandType: string): boolean {
  const safety: Record<string, string | undefined> =
    JOB_COMMAND_SAFETY_BY_OPERATION_TYPE;
  return safety[baseJobType(commandType)] === "exclusive";
}

/**
 * The jobs on one server that a queued job has to wait for: those that run,
 * else those that were queued before it. The same rule as the dispatcher's.
 */
export function jobsInTheWay(
  queued: QueuedJob,
  active: readonly ActiveJob[],
): ActiveJob[] {
  const alone = needsServerAlone(queued.command_type);
  const others = active
    .filter(
      ({ job, status }) =>
        job.id !== queued.id &&
        !targetIsFinal(status) &&
        (alone || needsServerAlone(job.command_type)),
    )
    .sort((left, right) => startedBefore(left.job, right.job));
  const running = others.filter(({ status }) => status !== "queued");
  if (running.length > 0) return running;
  return others.filter(({ job }) => startedBefore(job, queued) < 0);
}

function startedBefore(left: QueuedJob, right: QueuedJob): number {
  return (
    Date.parse(left.created_at) - Date.parse(right.created_at) ||
    left.id.localeCompare(right.id)
  );
}

/** Finds the jobs that are not finished on this server. */
export function activeOnServer(clientId: string): string {
  const condition = `id = ${quoteSelectorValue(clientId)} && status in [queued, dispatching, running]`;
  return `target_result = "${condition.replace(/["\\]/g, "\\$&")}"`;
}
