import {
  DEFAULT_UPDATE_VERSION_URL,
  type JobDispatchPresetInput,
} from "../jobDispatchPreset";
import { serverCount } from "../runTargets";
import { selectorExpressionForClientIds } from "../searchExpression";
import type { AgentUpdateReleaseRecord, AgentView } from "../types";

/** Servers whose agents run the same program. */
type BuildGroup = {
  /** "0.6.0", or null: these agents have not reported a version. */
  name: string | null;
  /** The highest version that any of these servers runs. */
  newest: boolean;
  servers: AgentView[];
};

const inOrder = new Intl.Collator("en", { numeric: true }).compare;

/**
 * Oldest versions first, because those are the ones to update. Which version
 * is the newest release is not known here; every agent finds out for itself.
 * The build number only tells apart what was built locally: published agents
 * of different versions share one.
 */
export function buildGroups(servers: readonly AgentView[]): BuildGroup[] {
  const byBuild = new Map<string, AgentView[]>();
  for (const server of servers) {
    const build = buildOf(server);
    byBuild.set(build, [...(byBuild.get(build) ?? []), server]);
  }
  const known = [...byBuild]
    .filter(([build]) => build)
    .sort(([left], [right]) => inOrder(left, right));
  const version = (build: string) => build.split(" ")[0];
  const groups: BuildGroup[] = known.map(([build, members], index) => ({
    name:
      known.filter(([other]) => version(other) === version(build)).length > 1
        ? build
        : version(build),
    newest: index === known.length - 1,
    servers: members,
  }));
  const silent = byBuild.get("");
  return silent
    ? [...groups, { name: null, newest: false, servers: silent }]
    : groups;
}

/** "0.6.0 build 1779", or "" for an agent that has not reported a version. */
export function buildOf({
  agent_version: version,
  internal_build_number: build,
}: AgentView): string {
  if (!version) return "";
  return build ? `${version} build ${build}` : version;
}

export function buildLabel({ name, newest }: BuildGroup): string {
  if (name === null) return "Version not reported";
  return newest ? `Version ${name}, the newest here` : `Version ${name}`;
}

/** "96 of 104 servers run agent 0.6.0, 5 have not reported theirs", or null. */
export function buildSummary(groups: readonly BuildGroup[]): string | null {
  const total = groups.reduce((sum, group) => sum + group.servers.length, 0);
  if (total === 0) return null;
  const newest = groups.find((group) => group.newest);
  if (!newest) return "No server has reported its agent version";
  const count = newest.servers.length;
  const silent =
    groups.find((group) => group.name === null)?.servers.length ?? 0;
  const agent = `agent ${newest.name}`;
  if (count === total) {
    return total === 1
      ? `The server runs ${agent}`
      : `All ${serverCount(total)} run ${agent}`;
  }
  return [
    `${count} of ${serverCount(total)} ${count === 1 ? "runs" : "run"} ${agent}, the newest here`,
    silent > 0 &&
      `${silent} ${silent === 1 ? "has not reported its version" : "have not reported theirs"}`,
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
