import {
  DEFAULT_UPDATE_VERSION_URL,
  type JobDispatchPresetInput,
} from "../jobDispatchPreset";
import { serverCount } from "../runTargets";
import { selectorExpressionForClientIds } from "../searchExpression";
import type { AgentUpdateReleaseRecord, AgentView } from "../types";

/** Servers whose agents run the same build. */
type BuildGroup = {
  /** Null: these agents have not reported a build. */
  build: number | null;
  /** The highest build that any of these servers runs. */
  newest: boolean;
  servers: AgentView[];
};

/**
 * Oldest builds first, because those are the ones to update. Which build is
 * the newest release is not known here; every agent finds out for itself.
 */
export function buildGroups(servers: readonly AgentView[]): BuildGroup[] {
  const byBuild = new Map<number | null, AgentView[]>();
  for (const server of servers) {
    const build = buildOf(server);
    byBuild.set(build, [...(byBuild.get(build) ?? []), server]);
  }
  const newest = Math.max(...[...byBuild.keys()].map((build) => build ?? -1));
  return [...byBuild]
    .map(([build, members]) => ({
      build,
      newest: build !== null && build === newest,
      servers: members,
    }))
    .sort(
      (left, right) =>
        (left.build ?? Number.MAX_VALUE) - (right.build ?? Number.MAX_VALUE),
    );
}

export function buildOf(server: AgentView): number | null {
  return Number.isSafeInteger(server.internal_build_number)
    ? (server.internal_build_number as number)
    : null;
}

export function buildLabel({ build, newest }: BuildGroup): string {
  if (build === null) return "Build not reported";
  return newest ? `Build ${build}, the newest here` : `Build ${build}`;
}

/** "96 of 104 servers run build 18, 5 have not reported theirs", or null. */
export function buildSummary(groups: readonly BuildGroup[]): string | null {
  const total = groups.reduce((sum, group) => sum + group.servers.length, 0);
  if (total === 0) return null;
  const newest = groups.find((group) => group.newest);
  if (!newest) return "No server has reported its agent build";
  const count = newest.servers.length;
  const silent =
    groups.find((group) => group.build === null)?.servers.length ?? 0;
  const build = `build ${newest.build}`;
  if (count === total) {
    return total === 1
      ? `The server runs ${build}`
      : `All ${serverCount(total)} run ${build}`;
  }
  return [
    `${count} of ${serverCount(total)} ${count === 1 ? "runs" : "run"} ${build}, the newest here`,
    silent > 0 &&
      `${silent} ${silent === 1 ? "has not reported its build" : "have not reported theirs"}`,
  ]
    .filter(Boolean)
    .join(", ");
}

/* What to run ----------------------------------------------------------------- */

const UPDATE_SECS = 300;
const SWITCH_SECS = 60;

/** An explicit selection stays fixed. An empty one asks for servers in Run. */
function agentPreset(servers: readonly AgentView[], seconds: number) {
  const ids = servers.map(({ id }) => id);
  return {
    fixedClientIds: ids.length ? ids : undefined,
    selectorExpression: selectorExpressionForClientIds(ids),
    suggestedLimit: true,
    maxTimeoutSecs: seconds,
    // A previous Run draft must never opt a new update into a rollout.
    stages: false,
  };
}

/** Each agent looks for a newer build, installs it and restarts. */
export function updateAgentsRun(servers: readonly AgentView[]) {
  return {
    ...agentPreset(servers, UPDATE_SECS),
    operation: {
      type: "agent_update_check",
      version_url: DEFAULT_UPDATE_VERSION_URL,
      activate: true,
      restart_agent: true,
    },
  } satisfies JobDispatchPresetInput;
}

/** Puts the build back that ran before; a hash pins which one that has to be. */
export function rollBackRun(
  servers: readonly AgentView[],
  sha256Hex: string | null,
): JobDispatchPresetInput {
  return {
    ...agentPreset(servers, SWITCH_SECS),
    operation: {
      type: "agent_update_rollback",
      ...(sha256Hex ? { rollback_sha256_hex: sha256Hex } : {}),
    },
  };
}

/** Registered builds keep hashes, never a reusable download URL. */
export function downloadBuildRun(
  release: AgentUpdateReleaseRecord,
): JobDispatchPresetInput {
  return {
    ...agentPreset([], UPDATE_SECS),
    operation: {
      type: "agent_update",
      artifact_url: "",
      sha256_hex: release.artifact_sha256_hex,
    },
  };
}

/** Switches to a build that the servers have already downloaded. */
export function switchBuildRun(
  release: Pick<AgentUpdateReleaseRecord, "artifact_sha256_hex">,
  servers: readonly AgentView[] = [],
): JobDispatchPresetInput {
  return {
    ...agentPreset(servers, SWITCH_SECS),
    operation: {
      type: "agent_update_activate",
      staged_sha256_hex: release.artifact_sha256_hex,
      restart_agent: true,
    },
  };
}
