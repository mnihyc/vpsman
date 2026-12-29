import { createHash, createHmac } from "node:crypto";
import { expect, test } from "@playwright/test";
import {
  observeJobLimit,
  MAX_CONFIGURABLE_JOB_TIMEOUT_SECS,
} from "../src/jobMaxTimeout";
import { fixedTargets } from "../src/runTargets";
import { ApiResponseError, ApiTransportError } from "../src/api";
import {
  canonicalJobPrivilegeIntent,
  canonicalOperationJson,
  rolloutPolicyHashHex,
} from "../src/privilege";
import {
  DEFAULT_STAGES,
  freezeRun,
  isDangerous,
  jobRequest,
  repeatStages,
  selectorNote,
  signAgain,
  stagesProblem,
  wasRefused,
  type FrozenRun,
} from "../src/runRequest";
import type { AgentView, JobOperation } from "../src/types";

const superKeyHex = "11".repeat(32);
const servers = ["v-2", "v-1", "v-3"].map(server);

function server(id: string): AgentView {
  return {
    capabilities: {
      can_apply_process_limits: true,
      can_attempt_privileged_ops: true,
      can_manage_runtime_tunnels: true,
      max_job_timeout_secs: 3600,
      privilege_mode: "root",
    },
    display_name: id,
    id,
    status: "online",
    tags: [],
  };
}

function freeze(
  operation: JobOperation,
  options: Partial<Parameters<typeof freezeRun>[0]> = {},
): Promise<FrozenRun> {
  return freezeRun({
    forceUnprivileged: false,
    maxTimeoutSecs: null,
    operation,
    privilegeMaterial: { superKeyHex },
    selectorExpression: "tag:web",
    servers,
    stages: null,
    ...options,
  });
}

/** The signature the gateway expects for exactly what the request says. */
async function expectedSignature(run: FrozenRun, timeLimit: number) {
  const request = jobRequest(run);
  const intent = canonicalJobPrivilegeIntent({
    commandType: request.command,
    forceUnprivileged: request.force_unprivileged ?? false,
    maxTimeoutSecs: request.max_timeout_secs ?? timeLimit,
    operationPayloadHash: createHash("sha256")
      .update(canonicalOperationJson(request.operation as JobOperation))
      .digest("hex"),
    privileged: request.privileged,
    resolvedTargets: request.target_client_ids,
    rolloutPolicyHash: await rolloutPolicyHashHex(request.rollout),
    selectorExpression: request.selector_expression,
  });
  const { expires_unix, issued_unix, nonce_hex } = run.privilegeAssertion;
  const times = Buffer.alloc(16);
  times.writeBigUInt64BE(BigInt(issued_unix), 0);
  times.writeBigUInt64BE(BigInt(expires_unix), 8);
  return createHmac("sha256", Buffer.from(superKeyHex, "hex"))
    .update("vpsman-gateway-privilege-assertion-v1")
    .update(createHash("sha256").update(intent).digest("hex"))
    .update(Buffer.from(nonce_hex, "hex"))
    .update(times)
    .digest("hex");
}

test("a command is sent as argv with the signed execution budget", async () => {
  const operation: JobOperation = {
    argv: ["/usr/bin/uptime", "-p"],
    pty: false,
    type: "shell",
  };
  const run = await freeze(operation);
  expect(jobRequest(run)).toEqual({
    argv: ["/usr/bin/uptime", "-p"],
    command: "shell_argv",
    confirmed: true,
    destructive: true,
    force_unprivileged: false,
    job_id: run.jobId,
    max_timeout_secs: 3600,
    operation,
    privilege_assertion: run.privilegeAssertion,
    privileged: true,
    rollout: null,
    selector_expression: "tag:web",
    target_client_ids: ["v-2", "v-1", "v-3"],
  });
  expect(run.jobId).toMatch(/^[0-9a-f-]{36}$/);
  expect(run.privilegeAssertion.expires_unix).toBe(
    run.privilegeAssertion.issued_unix + 300,
  );
  expect(run.privilegeAssertion.assertion_hex).toBe(
    await expectedSignature(run, 3600),
  );
});

test("the installation default is signed, pinned, and never substituted for an explicit limit", async () => {
  observeJobLimit(120);
  const operation: JobOperation = {
    argv: ["uptime"],
    pty: false,
    type: "shell",
  };
  try {
    const run = await freeze(operation);
    expect(jobRequest(run).max_timeout_secs).toBe(120);
    expect(run.privilegeAssertion.assertion_hex).toBe(
      await expectedSignature(run, 120),
    );
    await expect(freeze(operation, { maxTimeoutSecs: 3600 })).rejects.toThrow(
      "at most 120",
    );
  } finally {
    observeJobLimit(MAX_CONFIGURABLE_JOB_TIMEOUT_SECS);
  }
});

test("a retry keeps exact identities and the reviewed stage policy", async () => {
  const selected = fixedTargets(
    [...servers, server("V-2")],
    ["v-1", "v-2", "v-3"],
  );
  expect(selected).toEqual(servers);
  const policy = {
    batch_size: 1,
    batch_delay_secs: 15,
    max_failures: 1,
    canary_client_ids: ["v-3", "v-1"],
    pause_after_canary: true,
  };
  const stages = repeatStages(
    policy,
    selected.map(({ id }) => id),
  );
  const run = await freeze(
    { script: "uptime", type: "shell_script" },
    { stages, servers: selected },
  );
  expect(jobRequest(run).rollout).toEqual(policy);
  expect(repeatStages(policy, ["v-2", "v-4"])).toMatchObject({
    firstServer: "v-2",
    pauseAfterFirst: true,
    batchDelaySecs: 15,
  });
  expect(repeatStages(policy, ["v-2"])).toBeNull();
});

test("a chosen time limit, stages and force are signed and sent together", async () => {
  const run = await freeze(
    { script: "apt-get update\n", type: "shell_script" },
    {
      forceUnprivileged: true,
      maxTimeoutSecs: 90,
      stages: { ...DEFAULT_STAGES, batchDelaySecs: 30, firstServer: "v-1" },
    },
  );
  expect(jobRequest(run)).toMatchObject({
    argv: [],
    command: "shell_script",
    force_unprivileged: true,
    max_timeout_secs: 90,
    rollout: {
      batch_delay_secs: 30,
      batch_size: 5,
      canary_client_ids: ["v-1"],
      max_failures: 0,
      pause_after_canary: true,
    },
  });
  expect(run.privilegeAssertion.assertion_hex).toBe(
    await expectedSignature(run, 0),
  );
});

test("reading needs no confirmation, a terminal command is its own type", async () => {
  const read = await freeze({ limit: 200, type: "process_list" });
  expect(jobRequest(read)).toMatchObject({
    argv: [],
    command: "process_list",
    confirmed: false,
    destructive: false,
  });
  const terminal = await freeze({
    argv: ["/bin/sh"],
    pty: true,
    type: "shell",
  });
  expect(jobRequest(terminal)).toMatchObject({
    argv: ["/bin/sh"],
    command: "shell_pty",
    confirmed: true,
  });
});

test("every review gets its own job id and signature", async () => {
  const operation: JobOperation = { type: "user_sessions" };
  const [first, second] = [await freeze(operation), await freeze(operation)];
  expect(second.jobId).not.toBe(first.jobId);
  expect(second.privilegeAssertion.nonce_hex).not.toBe(
    first.privilegeAssertion.nonce_hex,
  );
  // Sending the same review again is the same job, with a signature that was
  // not used yet: the control plane accepts each of them once.
  const again = await signAgain(first, { superKeyHex });
  expect({ ...again, privilegeAssertion: null }).toEqual({
    ...first,
    privilegeAssertion: null,
  });
  expect(again.privilegeAssertion.nonce_hex).not.toBe(
    first.privilegeAssertion.nonce_hex,
  );
  expect(again.privilegeAssertion.assertion_hex).toBe(
    await expectedSignature(again, 3600),
  );
});

test("the confirm button warns only when something is replaced or removed", () => {
  const push = {
    data_base64: "",
    mode: 420,
    path: "/tmp/a",
    type: "file_push",
  } as const;
  expect(
    isDangerous({ ...push, existing_policy: "replace" } as JobOperation),
  ).toBe(true);
  expect(
    isDangerous({ ...push, existing_policy: "skip" } as JobOperation),
  ).toBe(false);
  // Missing flags use the wire defaults (switch and restart).
  expect(isDangerous({ type: "agent_update_check" })).toBe(true);
  expect(isDangerous({ type: "agent_update_check", activate: false, restart_agent: false })).toBe(false);
  expect(
    isDangerous({ activate: true, type: "agent_update_check" } as JobOperation),
  ).toBe(true);
  expect(isDangerous({ argv: ["/bin/rm"], pty: false, type: "shell" })).toBe(
    false,
  );
});

test("selector text is kept as typed unless the API would refuse it", () => {
  expect(selectorNote("  tag:web && !id:v-1 ", servers)).toBe(
    "tag:web && !id:v-1",
  );
  expect(
    selectorNote(
      "tag:web # the front\n  && country:DE\n/* not\nthese */ && !id:v-1",
      servers,
    ),
  ).toBe("tag:web && country:DE && !id:v-1");
  const fits = `id:${"a".repeat(2045)}`;
  expect(selectorNote(fits, servers)).toBe(fits);
});

test("a long list of servers is described within the limit of the API", () => {
  const many = Array.from({ length: 400 }, (_, index) =>
    server(`v-${index + 1}`),
  );
  const note = selectorNote(
    many.map(({ id }) => `id:${id}`).join(" || "),
    many,
  );
  expect(note).toMatch(/^400 servers: v-1, v-2, v-3, .*, \.\.\.$/);
  expect(Buffer.byteLength(note)).toBeLessThanOrEqual(2048);
  expect(Buffer.byteLength(note)).toBeGreaterThan(2000);
  // Bytes count, not characters.
  const wide = `tag:${"ü".repeat(1200)}`;
  expect(selectorNote(wide, servers)).toBe("3 servers: v-2, v-1, v-3");
});

test("stages need two servers, a first one among them, and sane numbers", async () => {
  const stages = { ...DEFAULT_STAGES, firstServer: "v-1" };
  expect(stagesProblem(stages, servers)).toBeNull();
  expect(stagesProblem(stages, servers.slice(1, 2))).toBe(
    "Stages need at least two servers",
  );
  expect(stagesProblem({ ...stages, firstServer: "v-9" }, servers)).toBe(
    "Choose which of these servers goes first",
  );
  expect(stagesProblem({ ...stages, batchSize: 0 }, servers)).toContain(
    "1 to 100",
  );
  expect(stagesProblem({ ...stages, maxFailures: 1.5 }, servers)).toContain(
    "0 to 100",
  );
  expect(stagesProblem({ ...stages, batchDelaySecs: NaN }, servers)).toContain(
    "86400",
  );
  await expect(
    freeze({ type: "user_sessions" }, { stages: DEFAULT_STAGES }),
  ).rejects.toThrow("Choose which of these servers goes first");
});

test("only a clear no from the API uses up the review", () => {
  expect(
    wasRefused(new ApiResponseError(409, "fixed_target_unavailable")),
  ).toBe(true);
  expect(
    wasRefused(new ApiResponseError(400, "invalid_selector_expression")),
  ).toBe(true);
  // A proxy page or a server error leaves open whether the job has started.
  expect(wasRefused(new ApiResponseError(413, "http_413"))).toBe(false);
  expect(wasRefused(new ApiResponseError(502, "http_502"))).toBe(false);
  expect(wasRefused(new ApiResponseError(500, "job_record_failed"))).toBe(
    false,
  );
  expect(wasRefused(new ApiTransportError("Failed to fetch", true))).toBe(
    false,
  );
});
