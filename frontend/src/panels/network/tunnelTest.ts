import { signJob, type FrozenJob } from "../../frozenJob";
import { MAX_CONFIGURABLE_JOB_TIMEOUT_SECS } from "../../jobMaxTimeout";
import type { PrivilegeMaterial } from "../../privilege";
import { selectorExpressionForClientIds } from "../../searchExpression";
import {
  buildNetworkProbeOperation,
  buildNetworkSpeedTestOperation,
  buildNetworkStatusOperation,
  type NetworkSpeedDirection,
} from "../../topologyNetworkJobs";
import { TUNNEL_SIDES } from "../../tunnelEnds";
import type {
  CreateJobRequest,
  TunnelEndpointSide,
  TunnelPlanRecord,
} from "../../types";

/**
 * Tests of one tunnel. Each ping and each speed test direction is a job of
 * its own. The tunnel goes into the job exactly as the control plane sent it,
 * because the signature covers every byte.
 */
export type TestKind = "ping" | "speed" | "status";

export type EndChoice = TunnelEndpointSide | "both";

export type SpeedChoice = NetworkSpeedDirection | "both";

/** As typed. Empty limits mean no limit. */
export type TestOptions = {
  jobTimeoutSecs: string;
  pingCount: string;
  pingIntervalMs: string;
  speedConnectTimeoutMs: string;
  speedMaxMiB: string;
  speedPort: string;
  speedRateMbps: string;
  speedSeconds: string;
};

export type TestOption = keyof TestOptions;

const DEFAULT_TEST_OPTIONS: TestOptions = {
  jobTimeoutSecs: "60",
  pingCount: "5",
  pingIntervalMs: "500",
  speedConnectTimeoutMs: "5000",
  speedMaxMiB: "",
  speedPort: "5201",
  speedRateMbps: "",
  speedSeconds: "10",
};

const OPTIONS_KEY = "vpsman.network.testOptions";

/** What this browser used last, so a routine test needs one click. */
export function readTestOptions(): TestOptions {
  try {
    const stored: unknown = JSON.parse(
      window.localStorage.getItem(OPTIONS_KEY) ?? "null",
    );
    const known = (stored ?? {}) as Partial<Record<TestOption, unknown>>;
    return Object.fromEntries(
      (Object.keys(DEFAULT_TEST_OPTIONS) as TestOption[]).map((option) => [
        option,
        typeof known[option] === "string"
          ? known[option]
          : DEFAULT_TEST_OPTIONS[option],
      ]),
    ) as TestOptions;
  } catch {
    return DEFAULT_TEST_OPTIONS;
  }
}

export function storeTestOptions(options: TestOptions) {
  window.localStorage.setItem(OPTIONS_KEY, JSON.stringify(options));
}

type Limits = {
  jobTimeoutSecs: number;
  pingCount: number;
  pingIntervalMs: number;
  speedConnectTimeoutMs: number;
  /** 0 is no limit. */
  speedMaxBytes: number;
  speedPort: number;
  /** 0 is no limit. */
  speedRateKbps: number;
  speedSeconds: number;
};

const WHOLE_NUMBERS: Partial<
  Record<TestOption, { kinds: TestKind[]; max: number; min: number }>
> = {
  jobTimeoutSecs: {
    kinds: ["ping", "speed", "status"],
    max: MAX_CONFIGURABLE_JOB_TIMEOUT_SECS,
    min: 1,
  },
  pingCount: { kinds: ["ping"], max: 20, min: 1 },
  pingIntervalMs: { kinds: ["ping"], max: 10_000, min: 200 },
  speedConnectTimeoutMs: { kinds: ["speed"], max: 30_000, min: 100 },
  speedPort: { kinds: ["speed"], max: 65_535, min: 1_024 },
  speedSeconds: { kinds: ["speed"], max: 30, min: 1 },
};

const SPEED_MAX_MIB = { max: 256, min: 1 };
const SPEED_RATE_MBPS = { max: 1_000, min: 0.064 };

/** What is wrong with the options this kind of test uses. */
export function testOptionErrors(
  kind: TestKind,
  options: TestOptions,
): Partial<Record<TestOption, string>> {
  const errors: Partial<Record<TestOption, string>> = {};
  for (const [option, rule] of Object.entries(WHOLE_NUMBERS) as Array<
    [TestOption, { kinds: TestKind[]; max: number; min: number }]
  >) {
    if (!rule.kinds.includes(kind)) continue;
    const value = numberFrom(options[option]);
    if (
      value === null ||
      !Number.isInteger(value) ||
      value < rule.min ||
      value > rule.max
    ) {
      errors[option] =
        `Enter a whole number from ${rule.min.toLocaleString()} to ${rule.max.toLocaleString()}`;
    }
  }
  if (kind !== "speed") return errors;
  if (options.speedMaxMiB.trim() !== "") {
    const value = numberFrom(options.speedMaxMiB);
    if (
      value === null ||
      !Number.isInteger(value) ||
      value < SPEED_MAX_MIB.min ||
      value > SPEED_MAX_MIB.max
    ) {
      errors.speedMaxMiB = `Enter a whole number from ${SPEED_MAX_MIB.min} to ${SPEED_MAX_MIB.max}, or leave it empty for no limit`;
    }
  }
  if (options.speedRateMbps.trim() !== "") {
    const value = numberFrom(options.speedRateMbps);
    if (
      value === null ||
      value < SPEED_RATE_MBPS.min ||
      value > SPEED_RATE_MBPS.max ||
      Number(value.toFixed(3)) !== value
    ) {
      errors.speedRateMbps = `Enter ${SPEED_RATE_MBPS.min} to ${SPEED_RATE_MBPS.max.toLocaleString()} in steps of 0.001, or leave it empty for no limit`;
    }
  }
  return errors;
}

function numberFrom(value: string): number | null {
  if (value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function limitsFrom(options: TestOptions): Limits {
  const optional = (value: string) => numberFrom(value) ?? 0;
  return {
    jobTimeoutSecs: Number(options.jobTimeoutSecs),
    pingCount: Number(options.pingCount),
    pingIntervalMs: Number(options.pingIntervalMs),
    speedConnectTimeoutMs: Number(options.speedConnectTimeoutMs),
    speedMaxBytes: optional(options.speedMaxMiB) * 1024 * 1024,
    speedPort: Number(options.speedPort),
    speedRateKbps: Math.round(optional(options.speedRateMbps) * 1_000),
    speedSeconds: Number(options.speedSeconds),
  };
}

/* Jobs ---------------------------------------------------------------------- */

const COMMANDS: Record<TestKind, string> = {
  ping: "network_probe",
  speed: "network_speed_test",
  status: "network_status",
};

/** Only reading the state of an interface works without unlocking. */
export function testNeedsUnlock(kind: TestKind): boolean {
  return kind !== "status";
}

export type TestJob = {
  /** Which server measures, or in which direction data flows. */
  from: TunnelEndpointSide;
  job: FrozenJob;
};

export type TunnelTest = {
  jobs: TestJob[];
  kind: TestKind;
  limits: Limits;
  planId: string;
};

/** Freezes one test: what is shown for review is what will be sent. */
export function buildTunnelTest({
  ends,
  kind,
  options,
  plan,
  speed,
}: {
  ends: EndChoice;
  kind: TestKind;
  options: TestOptions;
  plan: TunnelPlanRecord;
  speed: SpeedChoice;
}): TunnelTest {
  const [problem] = Object.values(testOptionErrors(kind, options));
  if (problem) throw new Error(problem);
  if (!plan.enabled && kind !== "status") {
    throw new Error("Turn the tunnel on before you test it.");
  }
  const privileged = testNeedsUnlock(kind);
  const limits = limitsFrom(options);
  const senders: TunnelEndpointSide[] =
    kind === "speed"
      ? speed === "both"
        ? ["left", "right"]
        : [speed === "left_to_right" ? "left" : "right"]
      : ends === "both"
        ? [...TUNNEL_SIDES]
        : [ends];
  const jobs = senders.map((from): TestJob => {
    const { endpoint, operation } =
      kind === "status"
        ? buildNetworkStatusOperation(plan.id, plan.plan, from)
        : kind === "ping"
          ? buildNetworkProbeOperation(
              plan.id,
              plan.plan,
              from,
              limits.pingCount,
              limits.pingIntervalMs,
            )
          : buildNetworkSpeedTestOperation(
              plan.id,
              plan.plan,
              from === "left" ? "left_to_right" : "right_to_left",
              limits.speedSeconds,
              limits.speedMaxBytes,
              limits.speedRateKbps,
              limits.speedPort,
              limits.speedConnectTimeoutMs,
            );
    const clientIds =
      kind === "speed"
        ? [plan.left_client_id, plan.right_client_id]
        : [endpoint.localClientId];
    return {
      from,
      job: {
        argv: [],
        command: COMMANDS[kind],
        // The speed test is the one that was reviewed first.
        confirmed: kind === "speed",
        destructive: false,
        force_unprivileged: !privileged,
        job_id: crypto.randomUUID(),
        max_timeout_secs: limits.jobTimeoutSecs,
        operation,
        privileged,
        selector_expression: selectorExpressionForClientIds(clientIds),
        target_client_ids: clientIds,
      },
    };
  });
  return { jobs, kind, limits, planId: plan.id };
}

/**
 * Made anew each time a job is sent: a signature counts once, and only for a
 * few minutes. The job id stays, so a test that is sent twice still runs once.
 */
export async function testRequest(
  job: FrozenJob,
  privilegeMaterial: PrivilegeMaterial | null,
): Promise<CreateJobRequest> {
  if (!job.privileged) return { ...job, privilege_assertion: null };
  if (!privilegeMaterial) throw new Error("Unlock first.");
  return signJob(job, privilegeMaterial);
}
