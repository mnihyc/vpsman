import { automaticJobTimeout } from "../../jobMaxTimeout";
import {
  JOB_COMMAND_CONFIRMATION_REQUIRED_BY_OPERATION_TYPE,
  JOB_COMMAND_TYPE_BY_OPERATION_TYPE,
} from "../../generated/protocolContracts";
import { jobIsFinal, targetIsFinal, targetReason } from "../../jobLabels";
import { sendPatiently, SHORT_PATIENCE_MS } from "../../patientRequest";
import {
  buildPrivilegeForJobOperation,
  type PrivilegeMaterial,
} from "../../privilege";
import { selectorExpressionForClientIds } from "../../searchExpression";
import type {
  CreateJobRequest,
  CreateJobResponse,
  JobOperation,
  JobTargetRecord,
} from "../../types";
import { watchJob, type JobWatch } from "./waitingJobs";

/**
 * Everything the Remote tools do on a server is a job for exactly that
 * server: sign it when it needs the unlock, send it once, and wait until the
 * server has answered.
 */

export type ServerJobApi = {
  createJob: (request: CreateJobRequest) => Promise<CreateJobResponse>;
  loadJobTargets: (jobId: string) => Promise<JobTargetRecord[]>;
};

export type ServerJobRequest = {
  clientId: string;
  /** False only for reads that the control plane allows without the unlock. */
  confirmed: boolean;
  forceUnprivileged?: boolean;
  maxTimeoutSecs: number;
  operation: JobOperation;
  /** Null for operations that need no unlock. */
  privilegeMaterial: PrivilegeMaterial | null;
};

export type ServerJobWait = {
  /** Asked before every request for the state; ends the wait when aborted. */
  signal?: AbortSignal;
  /** Stops waiting after this time. The job itself is not affected. */
  waitLimitMs?: number;
};

/**
 * The server answered with a failure, or did not answer. The message is one
 * plain statement without a full stop, so that it fits titles and sentences.
 */
export class ServerJobError extends Error {
  constructor(
    message: string,
    /** The agent's or the control plane's own words, for the details. */
    readonly detail: string | null,
    readonly jobId: string,
    /** The job's state on the server, or "no_answer" when we gave up. */
    readonly status: string,
  ) {
    super(message);
    this.name = "ServerJobError";
  }
}

export class ServerJobAbandoned extends Error {
  constructor() {
    super("The page was left before the server answered.");
    this.name = "ServerJobAbandoned";
  }
}

const OUTAGE_LIMIT_MS = 30_000;

export async function startServerJob(
  api: Pick<ServerJobApi, "createJob">,
  request: ServerJobRequest,
): Promise<CreateJobResponse> {
  const { clientId, operation, privilegeMaterial } = request;
  const maxTimeoutSecs = automaticJobTimeout(request.maxTimeoutSecs);
  const command = JOB_COMMAND_TYPE_BY_OPERATION_TYPE[operation.type];
  const selectorExpression = selectorExpressionForClientIds([clientId]);
  const forceUnprivileged = request.forceUnprivileged ?? false;
  const jobId = crypto.randomUUID();
  return sendPatiently(async () => {
    const privilege = privilegeMaterial
      ? await buildPrivilegeForJobOperation({
          clientIds: [clientId],
          commandType: command,
          forceUnprivileged,
          maxTimeoutSecs,
          operation,
          privilegeMaterial,
          selectorExpression,
        })
      : null;
    return api.createJob({
      argv: operation.type === "terminal_open" ? operation.argv : [],
      command,
      confirmed: request.confirmed,
      destructive: Boolean(
        JOB_COMMAND_CONFIRMATION_REQUIRED_BY_OPERATION_TYPE[operation.type],
      ),
      force_unprivileged: forceUnprivileged,
      job_id: jobId,
      max_timeout_secs: maxTimeoutSecs,
      operation,
      privileged: privilege !== null,
      ...(privilege
        ? { privilege_assertion: privilege.privilegeAssertion }
        : {}),
      selector_expression: selectorExpression,
      target_client_ids: [clientId],
    });
  }, SHORT_PATIENCE_MS);
}

/** Resolves once the server has done it; throws ServerJobError otherwise. */
export async function finishServerJob(
  api: Pick<ServerJobApi, "loadJobTargets">,
  job: CreateJobResponse,
  clientId: string,
  wait: ServerJobWait = {},
): Promise<JobTargetRecord> {
  const watch = watchJob(job.job_id);
  try {
    return await untilFinished(api, job, clientId, wait, watch);
  } finally {
    watch.end();
  }
}

async function untilFinished(
  api: Pick<ServerJobApi, "loadJobTargets">,
  job: CreateJobResponse,
  clientId: string,
  { signal, waitLimitMs }: ServerJobWait,
  watch: JobWatch,
): Promise<JobTargetRecord> {
  const startedAt = Date.now();
  let lastReadAt = startedAt;
  for (;;) {
    if (signal?.aborted) throw new ServerJobAbandoned();
    let targets: JobTargetRecord[] | null = null;
    try {
      targets = await api.loadJobTargets(job.job_id);
      lastReadAt = Date.now();
    } catch (error) {
      // The state may not be readable for a moment right after the start.
      if (Date.now() - lastReadAt >= OUTAGE_LIMIT_MS) {
        throw new ServerJobError(
          "The result could not be read. The job may still be running",
          error instanceof Error ? error.message : null,
          job.job_id,
          "no_answer",
        );
      }
    }
    if (signal?.aborted) throw new ServerJobAbandoned();
    const target = targets?.find((item) => item.client_id === clientId);
    if (target && targetIsFinal(target.status)) {
      if (target.status === "completed") return target;
      throw new ServerJobError(
        targetReason(target) ?? "The server did not do it",
        target.message?.trim() || null,
        job.job_id,
        target.status,
      );
    }
    if (targets && !target && jobIsFinal(job.status)) {
      const detail = job.message?.trim() || job.error?.trim() || null;
      throw new ServerJobError(
        detail ?? "The control plane did not start this job",
        detail,
        job.job_id,
        job.status,
      );
    }
    if (target) {
      watch.notStarted(target.status === "queued" ? [clientId] : []);
    }
    const elapsed = Date.now() - startedAt;
    if (waitLimitMs !== undefined && elapsed >= waitLimitMs) {
      throw new ServerJobError(
        target?.status === "queued"
          ? "The server is busy and has not started this yet"
          : "The server has not answered yet. The job may still be running",
        null,
        job.job_id,
        "no_answer",
      );
    }
    await pause(elapsed < 3_000 ? 250 : elapsed < 60_000 ? 500 : 1_000);
  }
}

export async function runServerJob(
  api: ServerJobApi,
  request: ServerJobRequest,
  wait: ServerJobWait & { onStarted?: (job: CreateJobResponse) => void } = {},
): Promise<{ job: CreateJobResponse; target: JobTargetRecord }> {
  const job = await startServerJob(api, request);
  wait.onStarted?.(job);
  const target = await finishServerJob(api, job, request.clientId, wait);
  return { job, target };
}

function pause(milliseconds: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, milliseconds));
}
