import { expect, test } from "@playwright/test";
import {
  canFetchLists,
  freezeChecks,
  freezeInstalls,
  installBlocked,
  readInstallResult,
  serversToUpdate,
  serverUpdates,
  systemLabel,
  updatesNeedAttention,
  updatesRank,
  updatesState,
  updatesSummary,
  type ServerUpdates,
} from "../src/osUpdates/packagePlans";
import type {
  AgentView,
  HostPackageCapabilityRecord,
  HostPackageUpdatePlanRecord,
} from "../src/types";

const APT: HostPackageCapabilityRecord = {
  can_apply: true,
  can_plan_cached: true,
  can_refresh_metadata: true,
  distro_id: "debian",
  distro_version: "12",
  provider: "apt",
  reason: null,
  status: "supported",
};
const PACMAN: HostPackageCapabilityRecord = {
  ...APT,
  can_refresh_metadata: false,
  distro_id: "arch",
  distro_version: null,
  provider: "pacman",
  reason: "Arch needs a full upgrade right after new lists",
};

function server(id: string, part: Partial<AgentView> = {}): AgentView {
  return {
    capabilities: { max_job_timeout_secs: 7200 },
    display_name: id,
    id,
    process_incarnation_id: "one",
    status: "online",
    tags: [],
    ...part,
  } as AgentView;
}

function packages(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    architecture: "amd64",
    candidate_version: "2",
    current_version: "1",
    name: `package-${index}`,
    repository: null,
  }));
}

function plan(
  part: Partial<HostPackageUpdatePlanRecord> = {},
): HostPackageUpdatePlanRecord {
  return {
    capability: APT,
    client_id: "a",
    evidence_error: null,
    last_attempt: {
      completed_at: "2026-06-02T10:05:00Z",
      job_id: "job",
      message: "completed",
      status: "completed",
    },
    metadata_refresh_requested: true,
    metadata_refreshed: true,
    observed_at: "2026-06-02T10:05:00Z",
    packages: packages(2),
    plan_hash: "a".repeat(64),
    reboot_required_before: false,
    source_job_id: "job",
    truncated: false,
    ...part,
  };
}

function row(
  part: Partial<HostPackageUpdatePlanRecord> = {},
  machine = server("a"),
): ServerUpdates {
  return { plan: plan(part), server: machine };
}

const attempt = (status: string, message: string | null = null) => ({
  completed_at: null,
  job_id: "later",
  message,
  status,
});

test("each stored list says in words what it means", () => {
  const codeOf = (part: Partial<HostPackageUpdatePlanRecord>) =>
    updatesState(plan(part)).code;
  expect(updatesState(plan())).toMatchObject({
    code: "updates",
    label: "2 updates",
    tone: null,
  });
  expect(updatesState(plan({ packages: packages(1) })).label).toBe("1 update");
  expect(codeOf({ packages: [] })).toBe("current");
  expect(codeOf({ truncated: true })).toBe("too_many");
  expect(codeOf({ evidence_error: "snapshot_invalid" })).toBe("unreadable");
  expect(codeOf({ last_attempt: null, observed_at: null })).toBe("unchecked");
  expect(
    updatesState(
      plan({
        capability: {
          ...APT,
          provider: null,
          reason: "Two",
          status: "ambiguous",
        },
      }),
    ),
  ).toMatchObject({
    code: "unsupported",
    detail: "Two",
    label: "More than one package manager",
  });
});

test("the summary never counts an unknown server as one without updates", () => {
  const waiting = plan();
  const current = plan({ packages: [] });
  const never = plan({ last_attempt: null, observed_at: null, packages: [] });
  const checking = plan({ ...never, last_attempt: attempt("running") });
  const unreadable = plan({ evidence_error: "snapshot_invalid", packages: [] });
  const restart = plan({ packages: [], reboot_required_before: true });
  expect(updatesSummary([])).toBeNull();
  expect(updatesSummary([waiting, waiting, never])).toBe(
    "2 of 3 servers have updates, 1 not checked",
  );
  expect(updatesSummary([waiting, restart])).toBe(
    "1 of 2 servers has updates, 1 needs a restart",
  );
  expect(updatesSummary([current, current])).toBe(
    "All 2 servers are up to date",
  );
  expect(updatesSummary([current])).toBe("1 server is up to date");
  expect(updatesSummary([current, current, checking])).toBe(
    "2 of 3 servers are up to date, 1 not checked",
  );
  expect(updatesSummary([never, checking])).toBe("2 servers, none checked yet");
  expect(updatesSummary([never])).toBe("1 server, not checked yet");
  expect(updatesSummary([unreadable])).toBe("1 server");
});

test("a check that is still running is not a failed one", () => {
  for (const status of ["queued", "dispatching", "running"]) {
    expect(updatesState(plan({ last_attempt: attempt(status) })).code).toBe(
      "checking",
    );
  }
  const failed = updatesState(
    plan({ last_attempt: attempt("failed", "apt_failed: No such host") }),
  );
  expect(failed.code).toBe("check_failed");
  expect(failed.detail).toContain("No such host");
  expect(failed.detail).toContain("from an earlier check");
  // The first check of a server has no earlier list to show.
  expect(
    updatesState(
      plan({
        last_attempt: attempt("failed"),
        observed_at: null,
        packages: [],
      }),
    ).detail,
  ).not.toContain("earlier");
});

test("an installation wins over what the list says", () => {
  expect(updatesState(plan(), { installing: true }).code).toBe("installing");
  const failed = updatesState(plan(), { installFailure: "No space left" });
  expect(failed).toMatchObject({ code: "install_failed", tone: "bad" });
  expect(updatesNeedAttention(failed)).toBe(true);
  expect(updatesNeedAttention(updatesState(plan()))).toBe(false);
});

test("servers with the most updates come first, settled ones last", () => {
  const ranks = [
    plan({ truncated: true }),
    plan({ packages: packages(9) }),
    plan({ packages: packages(2) }),
    plan({ last_attempt: attempt("failed"), packages: [] }),
    plan({
      capability: null,
      last_attempt: null,
      observed_at: null,
      packages: [],
    }),
    plan({ capability: { ...APT, status: "unsupported" }, packages: [] }),
    plan({ packages: [] }),
  ].map((item) => updatesRank(item, updatesState(item)));
  expect([...ranks].sort((left, right) => right - left)).toEqual(ranks);
  expect(new Set(ranks).size).toBe(ranks.length);
});

test("installing needs a reachable server and a complete, readable list", () => {
  expect(installBlocked(row())).toBeNull();
  expect(installBlocked(row({}, server("a", { status: "offline" })))).toBe(
    "Offline",
  );
  expect(installBlocked(row({ evidence_error: "bad" }))).toMatch(/Check/);
  expect(installBlocked(row({ plan_hash: null }))).toMatch(/Check/);
  expect(installBlocked(row({ packages: [] }))).toMatch(/nothing/);
  expect(installBlocked(row({ truncated: true }))).toMatch(/more updates/);
  expect(
    installBlocked(
      row({ capability: { ...APT, can_apply: false, reason: "Not root" } }),
    ),
  ).toBe("Not root");
});

test("the next server is the one with the most updates that can be installed", () => {
  const rows = [
    row({ packages: packages(3) }, server("b")),
    row({ packages: packages(8) }, server("off", { status: "offline" })),
    row({ packages: packages(5) }, server("c")),
    row({ packages: [] }, server("d")),
    row({ packages: packages(3) }, server("a")),
  ];
  expect(serversToUpdate(rows).map((item) => item.server.id)).toEqual([
    "c",
    "a",
    "b",
  ]);
});

test("servers without a stored list get an empty one", () => {
  const rows = serverUpdates([server("a"), server("b")], [plan()]);
  expect(rows.map((item) => updatesState(item.plan).code)).toEqual([
    "updates",
    "unchecked",
  ]);
});

test("a check fetches new lists only where that is known to work", () => {
  const rows = [
    row({}, server("apt")),
    row({ capability: PACMAN }, server("arch")),
    row({ capability: null, observed_at: null }, server("fresh")),
    row({}, server("gone", { status: "offline" })),
  ];
  expect(rows.map(canFetchLists)).toEqual([true, false, false, true]);
  const [fetching, asking, ...rest] = freezeChecks(rows, true);
  expect(rest).toEqual([]);
  expect(fetching).toMatchObject({
    confirmed: false,
    destructive: false,
    max_timeout_secs: 900,
    operation: {
      expected_provider: "apt",
      refresh_metadata: true,
      type: "package_update_plan",
    },
    privileged: true,
    selector_expression: "id:apt",
    target_client_ids: ["apt"],
  });
  expect(asking).toMatchObject({
    max_timeout_secs: 180,
    operation: { expected_provider: null, refresh_metadata: false },
    privileged: false,
    target_client_ids: ["arch", "fresh"],
  });
  expect(freezeChecks(rows, false)).toHaveLength(1);
  expect(freezeChecks([rows[3]], true)).toEqual([]);
});

test("the time limit of a check fits every agent in it", () => {
  const slow = server("slow");
  slow.capabilities.max_job_timeout_secs = 600;
  const [job] = freezeChecks([row({}, server("a")), row({}, slow)], true);
  expect(job.max_timeout_secs).toBe(600);
});

test("the selector text of a large check stays within what the API accepts", () => {
  const rows = Array.from({ length: 300 }, (_, index) =>
    row(
      {},
      server(`0f0f0f0f-1111-4222-8333-${String(index).padStart(12, "0")}`),
    ),
  );
  const [job] = freezeChecks(rows, true);
  expect(job.target_client_ids).toHaveLength(300);
  expect(new TextEncoder().encode(job.selector_expression).length).toBeLessThan(
    2049,
  );
});

test("an installation is bound to the reviewed list of one server", () => {
  expect(freezeInstalls([row({}, server("a"))])).toMatchObject({
    command: "package_update_apply",
    confirmed: true,
    destructive: true,
    force_unprivileged: false,
    max_timeout_secs: 3600,
    operation: {
      plan_hash: "a".repeat(64),
      provider: "apt",
      type: "package_update_apply",
    },
    privileged: true,
    selector_expression: "id:a",
    target_client_ids: ["a"],
  });
  expect(() => freezeInstalls([row({ plan_hash: null })])).toThrow(/Check/);
});

test("only a complete report about an installation is accepted", () => {
  const report = {
    accepted_plan_hash: "a".repeat(64),
    applied_package_count: 2,
    completed: true,
    provider: "apt",
    reboot_required_after: true,
    remaining_packages: [],
    type: "package_update_apply",
  };
  expect(readInstallResult(JSON.stringify(report))).toEqual(report);
  expect(() => readInstallResult("no json")).toThrow(/cannot be read/);
  expect(() =>
    readInstallResult(JSON.stringify({ ...report, type: "other" })),
  ).toThrow(/incomplete/);
});

test("distributions have their own names", () => {
  expect(systemLabel(plan())).toBe("Debian 12");
  expect(systemLabel(plan({ capability: PACMAN }))).toBe("Arch Linux");
  expect(systemLabel(plan({ capability: null }))).toBeNull();
});

test("a later installation consumes a list even outside the recent jobs window", () => {
  for (const [status, code] of [
    ["running", "installing"],
    ["completed", "installed"],
    ["failed", "install_failed"],
  ] as const) {
    const [item] = serverUpdates(
      [server("a")],
      [
        plan({
          install_since_check: {
            ...attempt(status),
            reboot_required_after: true,
          },
        }),
      ],
    );
    expect(updatesState(item.plan).code).toBe(code);
    expect(item.plan.reboot_required_before).toBe(true);
    expect(item.plan.packages).toHaveLength(0);
    expect(installBlocked(item)).toBeTruthy();
    expect(updatesSummary([item.plan])).not.toContain("up to date");
  }
});

test("install cannot use a different server's plan or exceed the tightest agent deadline", () => {
  expect(() => freezeInstalls([row({}, server("b"))])).toThrow(/Check/);
  const a = server("a");
  a.capabilities.max_job_timeout_secs = 120;
  const rows = [row({}, a), row({ client_id: "b" }, server("b"))];
  expect(freezeInstalls(rows).max_timeout_secs).toBe(120);
  expect(() => freezeInstalls(rows, 121)).toThrow(/120/);
});
