import {
  buildPrivilegeForJobOperation,
  type PrivilegeMaterial,
} from "./privilege";
import type { CreateJobRequest, JobOperation } from "./types";

/**
 * A reviewed job before it is signed. Its id is chosen once per review, so
 * sending the same review again can never start a second job. It is signed when
 * it is sent, because a signature is only valid for a few minutes.
 */
export type FrozenJob = Omit<CreateJobRequest, "privilege_assertion"> & {
  force_unprivileged: boolean;
  max_timeout_secs: number;
  operation: JobOperation;
};

/** The job before, when the next one asks for exactly the same. */
export function sameJobOrNew(
  before: FrozenJob | null,
  next: FrozenJob,
): FrozenJob {
  const request = (job: FrozenJob) => JSON.stringify({ ...job, job_id: null });
  return before && request(before) === request(next) ? before : next;
}

export async function signJob(
  job: FrozenJob,
  privilegeMaterial: PrivilegeMaterial,
): Promise<CreateJobRequest> {
  const { privilegeAssertion } = await buildPrivilegeForJobOperation({
    clientIds: job.target_client_ids,
    commandType: job.command,
    forceUnprivileged: job.force_unprivileged,
    maxTimeoutSecs: job.max_timeout_secs,
    operation: job.operation,
    privileged: job.privileged,
    privilegeMaterial,
    selectorExpression: job.selector_expression,
    rollout: job.rollout,
  });
  return { ...job, privilege_assertion: privilegeAssertion };
}
