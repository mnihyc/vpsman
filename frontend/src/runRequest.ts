import { ApiResponseError } from "./api";
import {
  JOB_COMMAND_CONFIRMATION_REQUIRED_BY_OPERATION_TYPE,
  JOB_COMMAND_TYPE_BY_OPERATION_TYPE,
  type GeneratedJobCommandType,
} from "./generated/protocolContracts";
import {
  clampJobMaxTimeoutSecs,
  DEFAULT_MAX_JOB_TIMEOUT_SECS,
} from "./jobMaxTimeout";
import {
  buildPrivilegeAssertion,
  canonicalJobPrivilegeIntent,
  operationPayloadHashHex,
  rolloutPolicyHashHex,
  type PrivilegeAssertion,
  type PrivilegeMaterial,
} from "./privilege";
import { tokenizeSearchExpression } from "./searchExpression";
import type {
  AgentView,
  CreateJobRequest,
  JobOperation,
  JobRolloutPolicy,
} from "./types";

/**
 * From "run this there" to the request the API gets. A job is frozen and
 * signed before it is shown, and the request is built from that copy alone.
 */

/* The operation --------------------------------------------------------------- */

export function commandTypeOf(
  operation: JobOperation,
): GeneratedJobCommandType {
  if (operation.type === "shell") {
    return operation.pty ? "shell_pty" : "shell_argv";
  }
  return JOB_COMMAND_TYPE_BY_OPERATION_TYPE[operation.type];
}

/** Whether the API refuses the job unless the operator confirmed it. */
export function needsConfirmation(operation: JobOperation): boolean {
  return JOB_COMMAND_CONFIRMATION_REQUIRED_BY_OPERATION_TYPE[operation.type];
}

/** Whether the confirm button should warn: something is replaced or removed. */
export function isDangerous(operation: JobOperation): boolean {
  switch (operation.type) {
    case "agent_update_activate":
    case "agent_update_rollback":
    case "file_delete":
    case "network_routing_apply":
    case "restore_rollback":
      return true;
    case "agent_update_check":
      return Boolean(operation.activate || operation.restart_agent);
    case "file_copy":
    case "file_rename":
      return Boolean(operation.overwrite);
    case "file_push":
    case "file_push_chunked":
    case "file_transfer_start":
      return operation.existing_policy === "replace";
    case "restore":
      return !operation.dry_run;
    default:
      return false;
  }
}

/* Selector text ----------------------------------------------------------------- */

/** The API refuses longer selector text (routes_jobs.rs). */
const SELECTOR_TEXT_MAX_BYTES = 2048;
const encoder = new TextEncoder();

/**
 * The selector text stored with a job. It is a note for the history: servers
 * are submitted by id. Text the API would refuse, because it is too long or
 * has line breaks, is written differently here; everything else is unchanged.
 */
export function selectorNote(
  expression: string,
  servers: ReadonlyArray<{ id: string }>,
): string {
  const text = expression.trim();
  if (fits(text) && !hasControlCharacter(text)) return text;
  const oneLine = onOneLine(text);
  if (fits(oneLine)) return oneLine;
  let note = `${servers.length} servers: `;
  for (const [index, { id }] of servers.entries()) {
    const next = `${note}${index > 0 ? ", " : ""}${id}`;
    if (!fits(`${next}, ...`)) return `${note}, ...`;
    note = next;
  }
  return note;
}

function fits(text: string): boolean {
  return encoder.encode(text).length <= SELECTOR_TEXT_MAX_BYTES;
}

function hasControlCharacter(text: string): boolean {
  return /\p{Cc}/u.test(text);
}

/** Comments end with their line, so they cannot stay when lines are joined. */
function onOneLine(expression: string): string {
  let text = "";
  let end = 0;
  for (const token of tokenizeSearchExpression(expression, true).tokens) {
    if (token.kind !== "comment") continue;
    text += expression.slice(end, token.start);
    end = token.end;
  }
  return `${text}${expression.slice(end)}`.replace(/[\p{Cc}\s]+/gu, " ").trim();
}

/* Stages -------------------------------------------------------------------------- */

/** One server first, then groups, instead of all servers at once. */
export type Stages = {
  batchDelaySecs: number;
  batchSize: number;
  firstServer: string;
  maxFailures: number;
  pauseAfterFirst: boolean;
};

export const DEFAULT_STAGES: Stages = {
  batchDelaySecs: 0,
  batchSize: 5,
  firstServer: "",
  maxFailures: 0,
  pauseAfterFirst: true,
};

export const STAGE_LIMITS = {
  batchDelaySecs: { max: 86_400, min: 0 },
  batchSize: { max: 100, min: 1 },
  maxFailures: { max: 100, min: 0 },
} as const;

/** What is wrong with the stages for these servers, or null. */
export function stagesProblem(
  stages: Stages,
  servers: ReadonlyArray<{ id: string }>,
): string | null {
  if (servers.length < 2) return "Stages need at least two servers";
  if (!servers.some((server) => server.id === stages.firstServer.trim())) {
    return "Choose which of these servers goes first";
  }
  const limits: Array<[string, number, { max: number; min: number }]> = [
    ["Servers per stage", stages.batchSize, STAGE_LIMITS.batchSize],
    ["Failures allowed", stages.maxFailures, STAGE_LIMITS.maxFailures],
    ["Wait between stages", stages.batchDelaySecs, STAGE_LIMITS.batchDelaySecs],
  ];
  for (const [label, value, { max, min }] of limits) {
    if (!Number.isSafeInteger(value) || value < min || value > max) {
      return `${label} must be a whole number from ${min} to ${max}`;
    }
  }
  return null;
}

function rolloutPolicy(
  stages: Stages | null,
  servers: ReadonlyArray<{ id: string }>,
): JobRolloutPolicy | null {
  if (!stages) return null;
  const problem = stagesProblem(stages, servers);
  if (problem) throw new Error(problem);
  return {
    batch_delay_secs: stages.batchDelaySecs,
    batch_size: stages.batchSize,
    canary_client_ids: [stages.firstServer.trim()],
    max_failures: stages.maxFailures,
    pause_after_canary: stages.pauseAfterFirst,
  };
}

/* The frozen job ------------------------------------------------------------------- */

export type FrozenRun = {
  argv: string[];
  commandType: GeneratedJobCommandType;
  forceUnprivileged: boolean;
  /** One id per review: sending the same review twice starts one job. */
  jobId: string;
  /** The time limit that was signed. */
  maxTimeoutSecs: number;
  /** Set only when the operator chose a limit; the request then carries it. */
  maxTimeoutOverrideSecs?: number;
  needsConfirmation: boolean;
  operation: JobOperation;
  payloadHashHex: string;
  privilegeAssertion: PrivilegeAssertion;
  rollout: JobRolloutPolicy | null;
  selectorExpression: string;
  servers: AgentView[];
};

export async function freezeRun({
  forceUnprivileged,
  maxTimeoutSecs,
  operation,
  privilegeMaterial,
  selectorExpression,
  servers,
  stages,
}: {
  forceUnprivileged: boolean;
  /** Null: the default time limit. */
  maxTimeoutSecs: number | null;
  operation: JobOperation;
  privilegeMaterial: PrivilegeMaterial;
  selectorExpression: string;
  /** Exactly the servers the job is for. */
  servers: AgentView[];
  stages: Stages | null;
}): Promise<FrozenRun> {
  const selector = selectorNote(selectorExpression, servers);
  const override =
    maxTimeoutSecs === null
      ? undefined
      : clampJobMaxTimeoutSecs(maxTimeoutSecs);
  const timeLimit = override ?? DEFAULT_MAX_JOB_TIMEOUT_SECS;
  const rollout = rolloutPolicy(stages, servers);
  const payloadHashHex = await operationPayloadHashHex(operation);
  const commandType = commandTypeOf(operation);
  if (rollout && operation.type === "network_speed_test") {
    throw new Error("A speed test cannot run in stages");
  }
  const run = {
    argv: operation.type === "shell" ? operation.argv : [],
    commandType,
    forceUnprivileged,
    jobId: crypto.randomUUID(),
    maxTimeoutOverrideSecs: override,
    maxTimeoutSecs: timeLimit,
    needsConfirmation: needsConfirmation(operation),
    operation,
    payloadHashHex,
    rollout,
    selectorExpression: selector,
    servers,
  };
  return { ...run, privilegeAssertion: await signatureOf(run, privilegeMaterial) };
}

/** Signs exactly what the request says. */
async function signatureOf(
  run: Omit<FrozenRun, "privilegeAssertion">,
  privilegeMaterial: PrivilegeMaterial,
): Promise<PrivilegeAssertion> {
  return buildPrivilegeAssertion({
    intent: canonicalJobPrivilegeIntent({
      commandType: run.commandType,
      forceUnprivileged: run.forceUnprivileged,
      maxTimeoutSecs: run.maxTimeoutSecs,
      operationPayloadHash: run.payloadHashHex,
      privileged: true,
      resolvedTargets: run.servers.map((server) => server.id),
      rolloutPolicyHash: await rolloutPolicyHashHex(run.rollout),
      selectorExpression: run.selectorExpression,
    }),
    privilegeMaterial,
  });
}

/**
 * The same job under the same id, to send it once more. Only the signature is
 * new: each one counts once, even when the control plane then failed to start
 * the job. If it did start, the id makes it answer with that job.
 */
export async function signAgain(
  run: FrozenRun,
  privilegeMaterial: PrivilegeMaterial,
): Promise<FrozenRun> {
  return { ...run, privilegeAssertion: await signatureOf(run, privilegeMaterial) };
}

export function jobRequest(run: FrozenRun): CreateJobRequest {
  return {
    job_id: run.jobId,
    selector_expression: run.selectorExpression,
    target_client_ids: run.servers.map((server) => server.id),
    destructive: run.needsConfirmation,
    confirmed: run.needsConfirmation,
    command: run.commandType,
    argv: run.argv,
    operation: run.operation,
    ...(run.maxTimeoutOverrideSecs !== undefined
      ? { max_timeout_secs: run.maxTimeoutOverrideSecs }
      : {}),
    force_unprivileged: run.forceUnprivileged,
    privileged: true,
    privilege_assertion: run.privilegeAssertion,
    rollout: run.rollout,
  };
}

/* When it did not work --------------------------------------------------------------- */

/**
 * True when the API itself said no. That job id is used up, so the operator
 * has to review again. Without a clear answer the job may have started: the
 * same job can then be sent again, because its id cannot run twice.
 */
export function wasRefused(error: unknown): boolean {
  return (
    error instanceof ApiResponseError &&
    error.status < 500 &&
    error.code !== `http_${error.status}`
  );
}
