import { expect, test } from "@playwright/test";
import {
  buildGroups,
  buildLabel,
  buildSummary,
  rollBackRun,
  switchBuildRun,
  updateAgentsRun,
} from "../src/agentUpdates/agentBuilds";
import {
  NEW_RELEASE,
  registrationRule,
  releaseProblems,
  releaseRequest,
} from "../src/agentUpdates/releaseDraft";
import { newRun, withPreset } from "../src/panels/run/runState";
import type {
  AgentUpdateReleaseRecord,
  AgentView,
} from "../src/types";

const HASH = "Ab".repeat(32);

/** Published agents have all had this build number since 0.5.12. */
const server = (id: string, version: string | null, build = 1779) =>
  ({ agent_version: version, id, internal_build_number: build }) as AgentView;

test.describe("servers by agent version", () => {
  test("tells published agents apart, the oldest first and the unknown ones last", () => {
    const groups = buildGroups([
      server("a", "0.10.0"),
      server("b", "0.9.2"),
      server("c", null),
      server("d", "0.10.0"),
    ]);
    expect(groups.map(buildLabel)).toEqual([
      "Version 0.9.2",
      "Version 0.10.0, the newest here",
      "Version not reported",
    ]);
    expect(groups[1].servers.map(({ id }) => id)).toEqual(["a", "d"]);
    expect(buildSummary(groups)).toBe(
      "2 of 4 servers run agent 0.10.0, the newest here, 1 has not reported its version",
    );
  });

  test("names the build only where local builds share a version", () => {
    const groups = buildGroups([
      server("a", "0.6.0", 1800),
      server("b", "0.6.0", 1792),
      server("c", "0.5.44"),
    ]);
    expect(groups.map(buildLabel)).toEqual([
      "Version 0.5.44",
      "Version 0.6.0 build 1792",
      "Version 0.6.0 build 1800, the newest here",
    ]);
    expect(buildSummary(groups)).toBe(
      "1 of 3 servers runs agent 0.6.0 build 1800, the newest here",
    );
  });

  test("adds up the simple cases in fewer words", () => {
    const summary = (...versions: Array<string | null>) =>
      buildSummary(
        buildGroups(
          versions.map((version, index) => server(`s${index}`, version)),
        ),
      );
    expect(summary()).toBeNull();
    expect(summary("0.6.0")).toBe("The server runs agent 0.6.0");
    expect(summary("0.6.0", "0.6.0")).toBe("All 2 servers run agent 0.6.0");
    expect(summary("0.5.44", "0.6.0")).toBe(
      "1 of 2 servers runs agent 0.6.0, the newest here",
    );
    expect(summary(null, null)).toBe(
      "No server has reported its agent version",
    );
  });
});

test.describe("what is run", () => {
  const release = {
    artifact_sha256_hex: "c".repeat(64),
  } as AgentUpdateReleaseRecord;

  test("never means every server when none was chosen", () => {
    for (const run of [
      updateAgentsRun([]),
      rollBackRun([], null),
      switchBuildRun(release),
    ]) {
      expect(run.selectorExpression).toBe("");
      expect(run.fixedClientIds).toBeUndefined();
      expect(run.stages).toBe(false);
    }
    expect(
      updateAgentsRun([server("a", null), server("b", null)])
        .selectorExpression,
    ).toBe("id:a || id:b");
  });

  test("a fresh agent action cannot inherit stages or a previous canary", () => {
    const previous = newRun();
    previous.staged = true;
    previous.stages = { ...previous.stages, firstServer: "old" };
    const selected = [server("a", null), server("b", null)];
    for (const preset of [
      updateAgentsRun(selected),
      rollBackRun(selected, HASH),
      switchBuildRun(release),
    ]) {
      const { state } = withPreset(previous, { ...preset, requestId: "new" });
      expect(state?.staged).toBe(false);
      expect(state?.stages.firstServer).toBe("");
      expect(state?.fixedClientIds).toEqual(
        preset.selectorExpression ? ["a", "b"] : undefined,
      );
    }
  });

  test("keeps the operations the agents expect", () => {
    expect(updateAgentsRun([])).toMatchObject({
      maxTimeoutSecs: 300,
      operation: {
        activate: true,
        restart_agent: true,
        type: "agent_update_check",
        version_url: expect.stringMatching(/^https:\/\/.+\/version\.json$/),
      },
    });
    expect(rollBackRun([], null).operation).toEqual({
      type: "agent_update_rollback",
    });
    expect(rollBackRun([], HASH).operation).toEqual({
      rollback_sha256_hex: HASH,
      type: "agent_update_rollback",
    });
    expect(switchBuildRun(release)).toMatchObject({
      maxTimeoutSecs: 60,
      operation: {
        restart_agent: true,
        staged_sha256_hex: "c".repeat(64),
        type: "agent_update_activate",
      },
    });
  });
});

test.describe("registering a build", () => {
  const draft = {
    ...NEW_RELEASE,
    sha256: ` ${HASH} `,
    url: "https://example.org/agent",
    version: " 0.5.44 ",
  };

  test("asks for what the control plane needs", () => {
    expect(Object.keys(releaseProblems(NEW_RELEASE)).sort()).toEqual([
      "sha256",
      "url",
      "version",
    ]);
    expect(releaseProblems(draft)).toEqual({});
    expect(
      releaseProblems({
        ...draft,
        channel: "a/b",
        size: String(16 * 1024 * 1024 + 1),
        url: "http://example.org/agent",
      }),
    ).toEqual({
      channel: "No slashes",
      size: "A number of bytes, at most 16 MiB",
      url: "Has to start with https://",
    });
  });

  test("an older build is all or nothing", () => {
    expect(releaseProblems({ ...draft, rollbackSize: "12" })).toEqual({
      rollbackSha256: "Has to be 64 characters, 0-9 and a-f",
      rollbackUrl: "Has to start with https://",
    });
    expect(releaseRequest(draft)).toEqual({
      artifact_sha256_hex: HASH.toLowerCase(),
      artifact_url: "https://example.org/agent",
      channel: "stable",
      confirmed: true,
      name: "vpsman-agent",
      notes: null,
      rollback_artifact_sha256_hex: null,
      rollback_artifact_url: null,
      rollback_size_bytes: null,
      size_bytes: null,
      version: "0.5.44",
    });
    expect(
      releaseRequest({
        ...draft,
        rollbackSha256: HASH,
        rollbackSize: "12",
        rollbackUrl: "https://example.org/old",
        size: "34",
      }),
    ).toMatchObject({
      rollback_artifact_sha256_hex: HASH.toLowerCase(),
      rollback_artifact_url: "https://example.org/old",
      rollback_size_bytes: 12,
      size_bytes: 34,
    });
  });

  test("says whether other builds are allowed only when it is known", () => {
    expect(registrationRule(true, null)).toBe("Servers may only install these");
    expect(registrationRule(false, null)).toBe("Servers may also install others");
    expect(registrationRule(undefined, null)).toBeNull();
    expect(registrationRule(null, "timeout")).toBe(
      "Whether others are allowed could not be read",
    );
  });
});
