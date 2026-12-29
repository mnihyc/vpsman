import { expect, test } from "@playwright/test";
import {
  answersQuestion,
  cleanupCount,
  cleanupExpression,
  cleanupProblem,
  cleanupResult,
  cleanupTypes,
  cutoffDate,
  earlierDates,
  fileTypeLabel,
  FIRST_CHOICE,
  type CleanupChoice,
} from "../src/panels/settings/fileCleanup";
import {
  outdatedLists,
  tooManyLists,
  type SavedList,
} from "../src/panels/settings/savedServerLists";
import {
  evaluateSearchExpression,
  parseSearchExpression,
} from "../src/searchExpression";
import type {
  AgentView,
  ArtifactCleanupPreviewRecord,
  MonitoringShareView,
  PingTargetView,
  ScheduleRecord,
  ServerJobRecord,
} from "../src/types";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-29T03:30:00Z");

/* Which files a clean-up is about ------------------------------------------------------ */

/** Asks the question the way the control plane reads it. */
function matches(expression: string, file: Record<string, number | string>) {
  const parsed = parseSearchExpression(expression);
  expect(parsed.error, expression).toBeNull();
  return evaluateSearchExpression(parsed.expression, {
    all: [],
    fields: Object.fromEntries(
      Object.entries(file).map(([key, value]) => [`artifact.${key}`, [value]]),
    ),
  });
}

const choice = (next: Partial<CleanupChoice>): CleanupChoice => ({
  ...FIRST_CHOICE,
  ...next,
});

test("finds exactly the days before a date in the text of a time", () => {
  const dates = Array.from({ length: 900 }, (_, index) =>
    new Date(Date.parse("2025-10-02T12:00:00Z") + index * DAY_MS)
      .toISOString()
      .slice(0, 10),
  );
  for (const cutoff of ["2026-01-01", "2026-10-10", "2026-12-29", "2027-03-01"]) {
    const pattern = new RegExp(earlierDates(cutoff).slice(1, -1));
    expect(
      dates.filter((date) => pattern.test(`${date} 10:15:42.268432+00`)),
      cutoff,
    ).toEqual(dates.filter((date) => date < cutoff));
  }
});

test("asks for files by age, state, path and condition at once", () => {
  const expression = cleanupExpression(
    choice({
      condition: "artifact.size > 100",
      path: ' backups/"old"\\ ',
    }),
    NOW,
  );
  expect(cutoffDate(30, NOW)).toBe("2026-11-29");
  const file = {
    created_at: "2026-11-28 23:59:59+00",
    object: 'backups/"old"\\7.tar',
    size: 101,
    status: "active",
  };
  expect(matches(expression, file)).toBe(true);
  expect(matches(expression, { ...file, created_at: "2026-11-29 00:00:00+00" })).toBe(false);
  expect(matches(expression, { ...file, object: "backups/7.tar" })).toBe(false);
  expect(matches(expression, { ...file, size: 100 })).toBe(false);
  expect(matches(expression, { ...file, status: "creating" })).toBe(false);
});

test("a condition of one's own cannot widen the choice", () => {
  const expression = cleanupExpression(
    choice({ condition: 'artifact.size > 5 || artifact.client = "a"' }),
    NOW,
  );
  expect(
    matches(expression, {
      client: "a",
      created_at: "2026-12-28 10:00:00+00",
      size: 9,
      status: "active",
    }),
  ).toBe(false);
});

test("says what is missing before it asks", () => {
  expect(cleanupProblem(FIRST_CHOICE)).toBeNull();
  expect(cleanupProblem(choice({ types: [] }))).toContain("kind of file");
  for (const days of [null, -1, 1.5, 3651]) {
    expect(cleanupProblem(choice({ days }))).toBe("Enter 0 to 3650 days.");
  }
});

test("counts only files that a clean-up can delete", () => {
  const states = (state: CleanupChoice["state"]) =>
    ["active", "creating", "delete_failed", "deleting"].filter((status) =>
      matches(cleanupExpression(choice({ days: 0, state }), NOW), {
        created_at: "2026-12-28 10:00:00+00",
        status,
      }),
    );
  expect(states("active")).toEqual(["active"]);
  expect(states("delete_failed")).toEqual(["delete_failed"]);
  expect(states("both")).toEqual(["active", "delete_failed"]);
});

const preview = (
  next: Partial<ArtifactCleanupPreviewRecord> = {},
): ArtifactCleanupPreviewRecord => ({
  domains: ["job_output", "file_transfer"],
  expression: 'artifact.status = "active"',
  matched_bytes: 4_000,
  matched_count: 5,
  newest_created_at: "2026-05-20 03:00:00+00",
  oldest_created_at: "2026-02-11 03:00:00+00",
  preview_hash: "a".repeat(64),
  reference_protected_count: 2,
  representative_objects: [
    {
      domain: "job_output",
      object_key: "job-output/1",
      size_bytes: 1,
      status: "active",
    },
  ],
  retained_count: 3,
  ...next,
});

test("counts what is deleted, not what matches", () => {
  expect(cleanupCount(preview())).toEqual({ deleted: 3, kept: 2 });
  expect(cleanupCount(preview({ matched_count: 0 }))).toEqual({
    deleted: 0,
    kept: 0,
  });
});

test("does not offer to delete by an incomplete answer", () => {
  for (const missing of [
    { oldest_created_at: null },
    { newest_created_at: undefined },
    { retained_count: null },
    { reference_protected_count: undefined },
    { representative_objects: [] },
  ]) {
    expect(cleanupCount(preview(missing)), JSON.stringify(missing)).toBeNull();
  }
  expect(
    cleanupCount(
      preview({ full_list_download_url: "/list", representative_objects: [] }),
    ),
  ).not.toBeNull();
});

test("only takes an answer to its own question", () => {
  const answer = preview();
  const types = ["file_transfer", "job_output"];
  expect(answersQuestion(answer, answer.expression, types)).toBe(true);
  expect(answersQuestion(answer, "artifact.size > 1", types)).toBe(false);
  expect(answersQuestion(answer, answer.expression, ["job_output"])).toBe(false);
  expect(
    answersQuestion(answer, answer.expression, ["job_output", "backup_artifact"]),
  ).toBe(false);
});

test("tells what became of a clean-up", () => {
  const job = (next: Partial<ServerJobRecord>) =>
    ({
      deleted_count: 0,
      matched_count: 5,
      metadata: { domains: ["job_output", 7] },
      status: "completed",
      ...next,
    }) as ServerJobRecord;
  expect(cleanupResult(job({ status: "queued" }))).toBe("5 files to check");
  expect(cleanupResult(job({ deleted_count: 2, status: "running" }))).toBe(
    "2 of 5 files deleted so far",
  );
  expect(cleanupResult(job({ deleted_count: 5 }))).toBe("5 files deleted");
  expect(cleanupResult(job({ deleted_count: 3 }))).toBe("3 of 5 files deleted");
  expect(cleanupResult(job({ status: "canceled" }))).toBe("Nothing deleted");
  expect(cleanupTypes(job({}))).toEqual(["job_output"]);
  expect(cleanupTypes(job({ metadata: null }))).toEqual([]);
  expect(fileTypeLabel("file_transfer_handoff")).toBe("Transferred files");
});

/* Saved server lists ----------------------------------------------------------------------- */

const agent = (id: string, tags: string[]): AgentView =>
  ({ display_name: id, id, status: "online", tags }) as AgentView;

const AGENTS = [
  agent("a", ["edge"]),
  agent("b", ["edge"]),
  agent("c", ["core"]),
];

const schedule = (next: Partial<ScheduleRecord> = {}): ScheduleRecord =>
  ({
    command_type: "shell_argv",
    id: "s1",
    name: "Nightly",
    operation: { argv: ["uptime"], pty: false, type: "shell" },
    operation_error: null,
    selector_expression: "tag:edge",
    target_client_ids: ["a"],
    trigger_kind: "cron",
    updated_at: "2026-06-01T00:00:00Z",
    ...next,
  }) as ScheduleRecord;

const ping = (next: Partial<PingTargetView> = {}): PingTargetView =>
  ({
    id: "p1",
    name: "Gateway",
    selector_expression: "tag:edge",
    target_client_ids: ["a", "b"],
    target_update_available: false,
    target_update_evidence_available: true,
    updated_at: "2026-06-01T00:00:00Z",
    ...next,
  }) as PingTargetView;

const share = (next: Partial<MonitoringShareView> = {}): MonitoringShareView =>
  ({
    id: "m1",
    name: "Status page",
    selector_expression: "tag:edge",
    status: "active",
    target_client_ids: ["a"],
    target_update_available: true,
    target_update_evidence_available: true,
    updated_at: "2026-06-01T00:00:00Z",
    ...next,
  }) as MonitoringShareView;

function lists({
  pingTargets = [],
  schedules = [],
  shares = [],
  known = true,
}: {
  known?: boolean;
  pingTargets?: PingTargetView[];
  schedules?: ScheduleRecord[];
  shares?: MonitoringShareView[];
}): SavedList[] {
  return outdatedLists({
    agents: AGENTS,
    context: { available: known, rulesByClient: new Map() },
    pingTargets,
    schedules,
    shares,
  });
}

test("lists only what no longer matches its own filter", () => {
  expect(lists({ schedules: [schedule({ target_client_ids: ["b", "a"] })] })).toEqual([]);
  const [outdated] = lists({
    schedules: [schedule({ target_client_ids: ["c", "a"] })],
  });
  expect(outdated).toMatchObject({
    blocked: null,
    difference: { added: ["b"], removed: ["c"] },
    what: "Schedule",
  });
  expect(
    lists({ schedules: [schedule({ command_type: "backup" })] })[0].what,
  ).toBe("Backup plan");
});

test("a filter that matches nobody can be saved as an empty list", () => {
  const [empty] = lists({
    schedules: [schedule({ selector_expression: "tag:gone" })],
  });
  expect(empty).toMatchObject({
    blocked: null,
    difference: { added: [], removed: ["a"] },
  });
});

test("says why a list cannot be updated here", () => {
  const blocked = (next: Partial<ScheduleRecord>, known = true) =>
    lists({ known, schedules: [schedule(next)] })[0]?.blocked;
  expect(blocked({ selector_expression: "tag:(" })).toContain("has a mistake");
  expect(blocked({ operation_error: "unknown field" })).toContain(
    "command is not valid",
  );
  expect(blocked({ operation: null })).toContain("command is not valid");
  // A schedule that reacts to alerts keeps its command elsewhere.
  expect(blocked({ operation: null, trigger_kind: "event" })).toBeNull();
  expect(blocked({ selector_expression: " " })).toContain("names no servers");
  expect(
    blocked({ selector_expression: "vps.rules:traffic.reset_day = 1" }, false),
  ).toContain("cannot be checked right now");
});

test("believes the control plane about ping targets and shared pages", () => {
  expect(lists({ pingTargets: [ping()], shares: [share({ target_update_available: false })] })).toEqual([]);
  // It says that something changed, although this browser sees no difference.
  expect(
    lists({ pingTargets: [ping({ target_update_available: true })] })[0],
  ).toMatchObject({ blocked: null, difference: { added: [], removed: [] } });
  // This browser sees a difference the control plane has not noticed yet.
  expect(lists({ pingTargets: [ping({ target_client_ids: ["a"] })] })).toHaveLength(1);
  const [unsure] = lists({
    shares: [share({ target_update_evidence_available: false })],
  });
  expect(unsure).toMatchObject({ difference: null });
  expect(unsure.blocked).toContain("cannot be checked right now");
  expect(lists({ shares: [share({ status: "revoked" as never })] })).toEqual([]);
});

test("schedules come first, and too many at once are refused", () => {
  const all = lists({
    pingTargets: [ping({ target_update_available: true })],
    schedules: [schedule({ id: "s2", name: "Z" }), schedule({ name: "A" })],
    shares: [share()],
  });
  expect(all.map((list) => list.name)).toEqual([
    "A",
    "Z",
    "Gateway",
    "Status page",
  ]);
  expect(tooManyLists(all)).toBeNull();
  const [one] = all;
  expect(tooManyLists(Array.from({ length: 1_000 }, () => one))).toBeNull();
  expect(tooManyLists(Array.from({ length: 1_001 }, () => one))).toContain(
    "At most 1,000",
  );
});
