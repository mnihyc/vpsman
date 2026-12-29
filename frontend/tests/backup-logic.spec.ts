import { expect, test } from "@playwright/test";
import { freezeBackupJob } from "../src/backups/backupJob";
import {
  backupRows,
  contentsText,
  needsJobState,
  storedBytes,
  writtenNote,
} from "../src/backups/backupRows";
import {
  BACKUP_PRESETS,
  backupOperation,
  NEW_BACKUP_SCOPE,
  parsePaths,
  presetIncluded,
  scopeProblem,
  togglePreset,
} from "../src/backups/backupScope";
import { scheduleFromPlan } from "../src/backups/planSchedule";
import {
  cleanupPreviewRequest,
  cleanupRequest,
  summarizeCleanup,
} from "../src/backups/cleanup";
import {
  createPlanRequest,
  draftFromPlan,
  freezePlan,
  NEW_PLAN,
  planDraftProblems,
  planSaveIntent,
  updatePlanRequest,
} from "../src/backups/planDraft";
import {
  serverProtections,
  summarizeProtection,
} from "../src/backups/protection";
import {
  afterCommandProblem,
  copiedFiles,
  copyPath,
  freezeRestoreJob,
  replacementPayloadText,
  restoreFolder,
} from "../src/backups/restore";
import {
  restoreOutcome,
  undoOperation,
  undoOutcome,
} from "../src/backups/restoreOutcome";
import { backupRunState, downloadName } from "../src/backups/runState";
import { sameJobOrNew, signJob } from "../src/frozenJob";
import { scheduleState } from "../src/schedules/scheduleState";
import {
  canonicalSchedulePrivilegeIntent,
  operationPayloadHashHex,
} from "../src/privilege";
import type {
  AgentView,
  BackupArtifactRecord,
  BackupPolicyPruneResponse,
  BackupPolicyRecord,
  BackupRequestRecord,
  JobOutputRecord,
} from "../src/types";
import type { FileTransferSessionRecord } from "../src/typesFileTransfer";

const HASH = "a".repeat(64);
const NOW = Date.parse("2026-03-10T12:00:00Z");
const assertion = {
  assertion_hex: "00",
  expires_unix: 2,
  issued_unix: 1,
  nonce_hex: "11",
};

function plan(overrides: Partial<BackupPolicyRecord> = {}): BackupPolicyRecord {
  return {
    cadence_error: null,
    catch_up_limit: 4,
    catch_up_policy: "run_all_limited",
    created_at: "2026-01-01T00:00:00Z",
    cron_expr: "0 3 * * *",
    definition_revision: 5,
    enabled: true,
    failure_count: 0,
    follow_symlinks: false,
    include_config: true,
    keep_last: 7,
    last_error: null,
    last_run_at: null,
    max_failures: 9,
    missing_path_policy: "skip",
    name: "nightly config",
    next_run_at: "2026-03-11T03:00:00Z",
    next_runs: ["2026-03-11T03:00:00Z", "2026-03-12T03:00:00Z"],
    paths: ["/etc/ssh"],
    retention_days: 30,
    retry_delay_secs: 777,
    rotation_generation: "keys/v2",
    schedule_id: "plan-1",
    selector_expression: "tag:edge",
    target_client_ids: ["agent-a"],
    timezone: "UTC",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function backup(
  overrides: Partial<BackupRequestRecord> = {},
): BackupRequestRecord {
  return {
    actor_id: null,
    artifact_id: "file-1",
    client_id: "agent-a",
    command_scope: "backup",
    created_at: "2026-03-10T03:00:00Z",
    follow_symlinks: false,
    id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
    include_config: true,
    missing_path_policy: "skip",
    note: null,
    paths: ["/etc/ssh"],
    payload_hash: HASH,
    source_job_id: "job-1",
    source_schedule_id: "plan-1",
    status: "artifact_metadata_recorded",
    ...overrides,
  };
}

function file(
  overrides: Partial<BackupArtifactRecord> = {},
): BackupArtifactRecord {
  return {
    client_id: "agent-a",
    content_available: true,
    created_at: "2026-03-10T03:01:00Z",
    id: "file-1",
    object_key: "backups/agent-a/x.tar",
    sha256_hex: "B".repeat(64),
    size_bytes: 512,
    status: "active",
    ...overrides,
  };
}

test.describe("what to back up", () => {
  test("presets add and remove only their own paths", () => {
    const [system, web] = BACKUP_PRESETS;
    const start = {
      followSymlinks: false,
      includeAgentSettings: true,
      paths: "/srv/app\n/etc/hosts",
      skipMissing: false,
    };
    const withWeb = togglePreset(start, web);
    expect(withWeb.paths.split("\n")).toEqual([
      "/srv/app",
      "/etc/hosts",
      "/etc/nginx",
      "/etc/caddy",
    ]);
    // Hardly any server has every folder of a preset.
    expect(withWeb.skipMissing).toBe(true);
    const withBoth = togglePreset(withWeb, system);
    expect(presetIncluded(system, withBoth.paths)).toBe(true);
    expect(parsePaths(withBoth.paths)).toHaveLength(9);
    const withoutWeb = togglePreset(withBoth, web);
    expect(presetIncluded(web, withoutWeb.paths)).toBe(false);
    expect(parsePaths(withoutWeb.paths)).toContain("/srv/app");
  });

  test("bad lines are reported, not dropped", () => {
    const scope = { ...NEW_BACKUP_SCOPE, includeAgentSettings: false };
    expect(scopeProblem(scope)).toBeNull();
    expect(scopeProblem({ ...scope, paths: "etc/nginx" })).toContain(
      "must start with /",
    );
    expect(scopeProblem({ ...scope, paths: "/etc/../root" })).toContain("..");
    expect(scopeProblem({ ...scope, paths: " \n" })).toContain("Choose what");
    expect(
      scopeProblem({ ...scope, includeAgentSettings: true, paths: "" }),
    ).toBeNull();
    expect(
      scopeProblem({
        ...scope,
        paths: Array.from({ length: 65 }, (_, index) => `/p${index}`).join(
          "\n",
        ),
      }),
    ).toContain("64");
  });

  test("becomes one privileged job for all chosen servers", async () => {
    const job = freezeBackupJob(
      " tag:edge ",
      [{ id: "agent-a" }, { id: "agent-b" }],
      {
        followSymlinks: true,
        includeAgentSettings: false,
        paths: "/etc/hosts, /etc/hosts\n/etc/ssh",
        skipMissing: false,
      },
    );
    expect(job).toMatchObject({
      argv: [],
      command: "backup",
      confirmed: true,
      destructive: true,
      force_unprivileged: false,
      max_timeout_secs: 3600,
      operation: {
        follow_symlinks: true,
        include_config: false,
        missing_path_policy: "fail",
        paths: ["/etc/hosts", "/etc/ssh"],
        type: "backup",
      },
      privileged: true,
      selector_expression: "tag:edge",
      target_client_ids: ["agent-a", "agent-b"],
    });
    const material = { superKeyHex: "1".repeat(64) };
    const first = await signJob(job, material);
    const second = await signJob(job, material);
    // Signing again, e.g. after a failed request, is still the same job.
    expect(second.job_id).toBe(first.job_id);
    expect(first.privilege_assertion?.assertion_hex).toMatch(/^[0-9a-f]{64}$/);
  });

  test("the same request again is the same job, another one is not", () => {
    const freeze = (over: Partial<typeof NEW_BACKUP_SCOPE> = {}) =>
      freezeBackupJob("id:agent-a", [{ id: "agent-a" }], {
        ...NEW_BACKUP_SCOPE,
        ...over,
      });
    const first = freeze();
    const again = freeze();
    expect(again.job_id).not.toBe(first.job_id);
    expect(sameJobOrNew(null, first)).toBe(first);
    expect(sameJobOrNew(first, again)).toBe(first);
    const other = freeze({ paths: "/etc/hosts" });
    expect(sameJobOrNew(first, other)).toBe(other);
  });
});

test.describe("backup plans", () => {
  const resolver = (ids: string[]) => {
    const asked: string[] = [];
    return {
      asked,
      resolve: async (request: { selector_expression: string }) => {
        asked.push(request.selector_expression);
        return { targets: ids.map((id) => ({ id })) } as never;
      },
    };
  };

  test("a new plan starts empty and is saved with the usual defaults", async () => {
    const servers = resolver(["agent-a", "agent-b"]);
    const snapshot = await freezePlan(
      { ...NEW_PLAN, name: " nightly ", servers: "tag:edge" },
      null,
      servers.resolve,
    );
    expect(createPlanRequest(snapshot, assertion)).toEqual({
      name: "nightly",
      selector_expression: "tag:edge",
      target_client_ids: ["agent-a", "agent-b"],
      paths: parsePaths(NEW_BACKUP_SCOPE.paths),
      include_config: true,
      follow_symlinks: false,
      missing_path_policy: "skip",
      retention_days: 30,
      keep_last: 7,
      rotation_generation: null,
      cron_expr: "0 3 * * *",
      timezone: "UTC",
      enabled: true,
      catch_up_policy: "skip_missed",
      catch_up_limit: 1,
      retry_delay_secs: 300,
      max_failures: -1,
      confirmed: true,
      privilege_assertion: assertion,
    });
    expect(servers.asked).toEqual(["tag:edge"]);
  });

  test("an edit resends what it did not change and keeps the saved servers", async () => {
    const base = plan();
    const servers = resolver(["agent-z"]);
    const snapshot = await freezePlan(
      { ...draftFromPlan(base), keepDays: 60 },
      base,
      servers.resolve,
    );
    expect(servers.asked).toEqual([]);
    expect(updatePlanRequest(snapshot, assertion)).toMatchObject({
      catch_up_limit: 4,
      catch_up_policy: "run_all_limited",
      expected_definition_revision: 5,
      expected_selector_expression: "tag:edge",
      expected_target_client_ids: ["agent-a"],
      max_failures: 9,
      retention_days: 60,
      retry_delay_secs: 777,
      rotation_generation: "keys/v2",
      target_client_ids: ["agent-a"],
    });
  });

  test("the signed text has no time limit", async () => {
    const base = plan();
    const snapshot = await freezePlan(
      draftFromPlan(base),
      base,
      resolver([]).resolve,
    );
    const intent = JSON.parse(
      canonicalSchedulePrivilegeIntent(
        planSaveIntent(
          snapshot,
          await operationPayloadHashHex(snapshot.operation),
        ),
      ),
    ) as Record<string, unknown>;
    expect(intent).not.toHaveProperty("max_timeout_secs");
    expect(intent).toMatchObject({
      action: "backup_policy.update",
      command_type: "backup",
      deferred_until: null,
      definition_revision: 5,
      run_on: "all_at_once",
      schedule_id: "plan-1",
      trigger_kind: "cron",
    });
  });

  test("reports each field that needs work", () => {
    expect(
      Object.keys(
        planDraftProblems(
          {
            ...NEW_PLAN,
            cron: "daily",
            keepDays: 0,
            keepNewest: 1001,
            label: "no spaces allowed",
            scope: { ...NEW_BACKUP_SCOPE, paths: "relative" },
          },
          "Choose servers",
        ),
      ).sort(),
    ).toEqual([
      "keepDays",
      "keepNewest",
      "label",
      "name",
      "scope",
      "servers",
      "when",
    ]);
  });
});

test.describe("is a server protected", () => {
  const code = (
    records: Partial<Parameters<typeof serverProtections>[1]>,
    now = NOW,
  ) =>
    serverProtections(
      [{ id: "agent-a" } as AgentView],
      { artifacts: [], backups: [], plans: [], truncated: false, ...records },
      now,
    )[0].code;

  test("counts only backups that can be restored", () => {
    const good = { artifacts: [file()], backups: [backup()], plans: [plan()] };
    expect(code(good)).toBe("protected");
    expect(code({...good,artifacts:[file({client_id:"other"})]})).toBe("unconfirmed");
    expect(code({...good,backups:[backup({artifact_output_at:"2026-02-01T04:00:00Z"})]})).toBe("late");
    expect(code({ ...good, artifacts: [file({ status: "missing" })] })).toBe(
      "unconfirmed",
    );
    expect(code({ ...good, artifacts: [] })).toBe("unconfirmed");
  });

  test("lets a plan miss one run before the server is late", () => {
    const records = {
      artifacts: [file()],
      backups: [backup()],
      plans: [plan()],
    };
    // Made at 03:00. The run after the next one, and an hour to do it.
    const due = Date.parse("2026-03-12T04:00:00Z");
    expect(code(records, due)).toBe("protected");
    expect(code(records, due + 1)).toBe("late");
    // Without an active plan a backup is good for a week.
    const paused = { ...records, plans: [plan({ enabled: false })] };
    const week = Date.parse("2026-03-17T03:00:00Z");
    expect(code(paused, week)).toBe("protected");
    expect(code(paused, week + 1)).toBe("late");
  });

  test("does not count hours in which no plan runs", () => {
    const records = {
      artifacts: [file()],
      backups: [backup({ created_at: "2026-03-13T17:00:20Z" })],
      plans: [plan({ cron_expr: "0 9-17 * * 1-5" })],
    };
    expect(code(records, Date.parse("2026-03-16T08:00:00Z"))).toBe("protected");
    expect(code(records, Date.parse("2026-03-16T11:00:01Z"))).toBe("late");
  });

  test("a pause changes the next attempt without making old backups fresh", () => {
    const deferred = plan({
      deferred_until: "2026-03-16T00:00:00Z",
      max_timeout_secs: 7200,
    });
    const records = { artifacts: [file()], backups: [backup()], plans: [deferred] };
    const now = Date.parse("2026-03-14T04:00:01Z");
    const schedule = scheduleFromPlan(deferred);
    expect(code(records, now)).toBe("late");
    expect(scheduleState(schedule, now).code).toBe("paused_until");
    expect(schedule.max_timeout_secs).toBe(7200);
  });

  test("gives a new plan the time to make its first backups", () => {
    const records = {
      artifacts: [file()],
      backups: [backup({ created_at: "2026-02-01T00:00:00Z" })],
      plans: [plan({ created_at: "2026-03-10T10:00:00Z" })],
    };
    expect(code(records)).toBe("protected");
    expect(code(records, Date.parse("2026-03-12T04:00:01Z"))).toBe("late");
  });

  test("asks the next runs when only the control plane can read the time", () => {
    const records = {
      artifacts: [file()],
      backups: [backup()],
      plans: [
        plan({
          cron_expr: "0 3 * * 2#2",
          // The first of them is the next run, as the API writes both.
          next_run_at: "2026-03-17 03:00:00+00",
          next_runs: [
            "2026-03-17T03:00:00.944602839+00:00",
            "2026-03-24T03:00:00.944602839+00:00",
          ],
        }),
      ],
    };
    expect(code(records, Date.parse("2026-03-24T03:59:59Z"))).toBe("protected");
    expect(code(records, Date.parse("2026-03-24T04:00:01Z"))).toBe("late");
  });

  test("tells a failed run apart from no backup at all", () => {
    const failed = backup({
      artifact_id: null,
      created_at: "2026-03-10T10:00:00Z",
      id: "newer",
      status: "execution_failed",
    });
    expect(code({ artifacts: [file()], backups: [failed, backup()] })).toBe(
      "last_failed",
    );
    expect(code({ backups: [failed] })).toBe("no_good_backup");
    expect(
      code({
        backups: [
          backup({ artifact_id: null, status: "requested_metadata_only" }),
        ],
      }),
    ).toBe("unconfirmed");
    expect(code({ plans: [plan()] })).toBe("unconfirmed");
    expect(
      code({ plans: [plan({ last_run_at: "2026-03-10T03:00:00Z" })] }),
    ).toBe("no_good_backup");
    expect(code({})).toBe("none");
    expect(
      code({ plans: [plan({ cadence_error: "schedule_cron_invalid" })] }),
    ).toBe("none");
  });

  test("claims nothing about a server the list does not reach", () => {
    const failed = backup({ artifact_id: null, status: "execution_failed" });
    expect(code({ truncated: true })).toBe("unknown");
    expect(code({ backups: [failed], truncated: true })).toBe("unknown");
    const good = { artifacts: [file()], backups: [backup()] };
    expect(code({ ...good, truncated: true })).toBe("protected");
    // The list starts with the newest, so an old good backup is the last one.
    const old = Date.parse("2026-04-10T03:00:00Z");
    expect(code({ ...good, truncated: true }, old)).toBe("late");
  });

  test("adds up for the page summary", () => {
    const servers = ["agent-a", "agent-b"].map((id) => ({ id }) as AgentView);
    const records = {
      artifacts: [file()],
      backups: [backup()],
      plans: [],
      truncated: false,
    };
    const summary = summarizeProtection(
      serverProtections(servers, records, NOW),
    );
    expect(summary).toMatchObject({ attention: 1, protected: 1, total: 2 });
    expect(summary.counts.none).toBe(1);
    // What is not known is no reason for alarm.
    expect(
      summarizeProtection(
        serverProtections(servers, { ...records, truncated: true }, NOW),
      ),
    ).toMatchObject({ attention: 0, protected: 1, total: 2 });
  });
});

test.describe("state of one backup", () => {
  test("uses the job to tell running from cleaned up", () => {
    const open = backup({
      artifact_id: null,
      status: "requested_metadata_only",
    });
    expect(backupRunState(open, null, "running")).toMatchObject({
      code: "running",
      pulse: true,
    });
    expect(backupRunState(open, null, "completed").code).toBe("no_file");
    expect(backupRunState(open, null, null).code).toBe("no_file");
    expect(backupRunState(open, null, "agent_timeout")).toMatchObject({
      code: "failed",
      label: "Timed out",
    });
    expect(backupRunState(backup(), file(), "completed").code).toBe("ready");
    expect(
      backupRunState(backup(), file({ content_available: false }), null).code,
    ).toBe("file_missing");
    expect(
      backupRunState(backup({ status: "execution_canceled" }), null, null).code,
    ).toBe("stopped");
  });

  test("tells a clean-up by its plan from a file that is missing", () => {
    const open = backup({
      artifact_id: null,
      status: "requested_metadata_only",
    });
    const pruned = {...open, artifact_pruned_at:"2026-03-11T00:00:00Z"};
    expect(backupRunState(pruned, null, "completed")).toMatchObject({
      code: "cleaned_up",
      detail: expect.stringContaining("Cleanup removed the link"),
      tone: "off",
    });
    expect(backupRunState(open,null,"completed").code).toBe("no_file");
    // A job that failed never had a file that could be cleaned up.
    expect(backupRunState(open, null, "failed").code).toBe("failed");
    expect(backupRunState(open, null, "running").code).toBe("running");
  });

  test("history joins files and jobs and keeps unproven cleanup visible as missing", () => {
    const open = {
      artifact_id: null,
      status: "requested_metadata_only",
    } as const;
    const rows = backupRows(
      [
        backup(),
        backup({ ...open, id: "running", source_job_id: "job-2" }),
        backup({ ...open, created_at: "2026-01-01T03:00:00Z", id: "expired" }),
        backup({
          ...open,
          created_at: "2026-01-02T03:00:00Z",
          id: "by-hand",
          source_schedule_id: null,
        }),
      ],
      [file(), file({ created_at: "2026-01-03T00:00:00Z", id: "orphan" })],
      new Map([["job-2", "running"]]),
    );
    expect(rows.map((row) => [row.id, row.state.code])).toEqual([
      ["aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", "ready"],
      ["running", "running"],
      ["orphan", "file_only"],
      ["by-hand", "no_file"],
      ["expired", "no_file"],
    ]);
    expect(rows[2]).toMatchObject({ backup: null, clientId: "agent-a" });
    expect(storedBytes(rows)).toBe(1024);
    expect(needsJobState(backup())).toBe(false);
    expect(needsJobState(backup({ ...open }))).toBe(true);
    expect(needsJobState(backup({ ...open, source_job_id: null }))).toBe(false);
  });

  test("says what is inside in a few words", () => {
    const paths = ["/etc/nginx", "/etc/ssh"];
    expect(contentsText({ include_config: true, paths })).toBe(
      "/etc/nginx and 2 more",
    );
    expect(contentsText({ include_config: false, paths: ["/etc"] })).toBe(
      "/etc",
    );
    expect(contentsText({ include_config: true, paths: [] })).toBe(
      "Agent settings",
    );
  });

  test("shows the notes that somebody wrote", () => {
    expect(writtenNote({ note: "before the move" })).toBe("before the move");
    expect(
      writtenNote({ note: "auto-linked from backup job 47338ceb-bb94" }),
    ).toBeNull();
    expect(writtenNote({ note: null })).toBeNull();
  });

  test("a plan alone tells most of its schedule", () => {
    const record = plan({ failure_count: 2, last_error: "job_failed" });
    const schedule = scheduleFromPlan(record);
    expect(schedule).toMatchObject({
      command_type: "backup",
      cron_expr: record.cron_expr,
      definition_revision: record.definition_revision,
      id: record.schedule_id,
      operation: { paths: record.paths, type: "backup" },
      target_client_ids: record.target_client_ids,
      trigger_kind: "cron",
    });
    expect(
      scheduleState(schedule, Date.parse(record.next_run_at) - 1),
    ).toMatchObject({
      label: "2 failed runs in a row",
    });
    expect(
      scheduleState(scheduleFromPlan({ ...record, enabled: false })).code,
    ).toMatch(/^paused/);
  });

  test("names downloads after server, backup and file", () => {
    expect(
      downloadName(file({ client_id: "edge/01", id: "0123456789" }), backup()),
    ).toBe("edge_01-aaaaaaaa-01234567.tar");
  });
});

test.describe("cleaning up", () => {
  const preview: BackupPolicyPruneResponse = {
    dry_run: true,
    metadata_only_requested: false,
    policies: [
      {
        cutoff_unix: 1,
        enabled: true,
        keep_last: 7,
        matched_rows: 12,
        metadata_only: false,
        name: "nightly config",
        object_delete_attempted: false,
        object_delete_errors: [],
        object_keys: [],
        pruned_rows: 0,
        retention_days: 30,
        schedule_id: "plan-1",
        status: "dry_run",
      },
    ],
    preview_hash: HASH,
  };

  test("deletes exactly what was previewed", () => {
    const choice = { recordsOnly: false, scheduleId: "plan-1" };
    expect(cleanupPreviewRequest(choice)).toEqual({
      confirmed: false,
      dry_run: true,
      metadata_only: false,
      preview_hash: null,
      schedule_id: "plan-1",
    });
    expect(cleanupRequest(choice, preview)).toEqual({
      confirmed: true,
      dry_run: false,
      metadata_only: false,
      preview_hash: HASH,
      schedule_id: "plan-1",
    });
  });

  test("shows per plan what goes and what stays", () => {
    const summary = summarizeCleanup(preview);
    expect(summary).toMatchObject({ errors: [], matched: 12, removed: 0 });
    expect(summary.plans[0]).toMatchObject({
      keeps: "30 days, always the newest 7",
      label: "12 to remove",
      name: "nightly config",
    });
  });
});

test.describe("restoring", () => {
  const upload = {
    client_id: "agent-b",
    direction: "upload",
    observed_at: "2026-03-10T11:00:00Z",
    path: "/tmp/x.tar",
    session_id: "50505050-2222-4333-8444-555555555555",
    sha256_hex: "b".repeat(64),
    size_bytes: 512,
    status: "completed",
  } as FileTransferSessionRecord;

  test("only accepts a finished copy of exactly this file on this server", () => {
    expect(copiedFiles([upload], file(), "agent-b")).toHaveLength(1);
    for (const other of [
      { client_id: "agent-c" },
      { direction: "download" },
      { status: "transferring" },
      { size_bytes: 513 },
      { sha256_hex: "c".repeat(64) },
      { path: "relative.tar" },
    ]) {
      expect(
        copiedFiles(
          [{ ...upload, ...other } as FileTransferSessionRecord],
          file(),
          "agent-b",
        ),
      ).toEqual([]);
    }
    expect(copiedFiles([upload], null, "agent-b")).toEqual([]);
  });

  test("writes to a folder of its own and signs a test like a restore", () => {
    const [copy] = copiedFiles([upload], file(), "agent-b");
    const run = {
      afterCommand: "/bin/systemctl reload 'my app'",
      copy,
      dryRun: true,
      folder: restoreFolder(backup().id, "agent-b"),
      scope: backup(),
      serverId: "agent-b",
      timeLimitSecs: 60,
      withoutRoot: false,
    };
    const test1 = freezeRestoreJob(run);
    expect(test1).toMatchObject({
      command: "restore",
      confirmed: true,
      destructive: false,
      force_unprivileged: false,
      max_timeout_secs: 60,
      operation: {
        archive_path: "/tmp/x.tar",
        archive_sha256_hex: "b".repeat(64),
        archive_size_bytes: 512,
        archive_transfer_session_id: upload.session_id,
        destination_root:
          "/var/lib/vpsman/restores/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee/agent-b",
        dry_run: true,
        include_config: true,
        paths: ["/etc/ssh"],
        post_restore_argv: ["/bin/systemctl", "reload", "my app"],
        source_backup_request_id: backup().id,
        type: "restore",
      },
      privileged: true,
      selector_expression: "id:agent-b",
      target_client_ids: ["agent-b"],
    });
    const live = freezeRestoreJob({ ...run, dryRun: false });
    expect(live.destructive).toBe(true);
    expect(live.job_id).not.toBe(test1.job_id);
    expect(copyPath(backup().id)).toBe(
      "/tmp/vpsman-restore-aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.tar",
    );
    expect(() => freezeRestoreJob({ ...run, folder: null })).toThrow("folder");
  });

  test("a command afterwards has to be one the agent accepts", () => {
    expect(afterCommandProblem("  ")).toBeNull();
    expect(afterCommandProblem("/usr/bin/systemctl restart nginx")).toBeNull();
    expect(afterCommandProblem("systemctl restart nginx")).toContain(
      "full path",
    );
    expect(afterCommandProblem("/bin/sh -c 'unfinished")).toBeTruthy();
    const parts = (count: number) => [
      "/bin/echo",
      ...Array(count - 1).fill("x"),
    ];
    expect(afterCommandProblem(parts(32).join(" "))).toBeNull();
    expect(afterCommandProblem(parts(33).join(" "))).toBe("At most 32 parts");
  });

  test("signs a replacement over the fields in the agreed order", () => {
    expect(
      replacementPayloadText(
        {
          actor_id: null,
          command_scope: "",
          created_at: "",
          destination_root: "/r",
          id: "draft",
          include_config: true,
          note: null,
          paths: ["/etc/ssh"],
          payload_hash: "",
          source_backup_request_id: "backup",
          source_client_id: "old",
          status: "planned_metadata_only",
          target_client_id: "new",
        },
        null,
      ),
    ).toBe(
      '{"destination_root":"/r","include_config":true,"note":null,"paths":["/etc/ssh"],"restore_plan_id":"draft","source_backup_request_id":"backup","source_client_id":"old","target_client_id":"new","version":1}',
    );
  });

  const report = (
    status: Record<string, unknown>,
    exitCode = 0,
  ): JobOutputRecord[] => [
    {
      client_id: "agent-b",
      created_at: "",
      data_base64: Buffer.from(JSON.stringify(status)).toString("base64"),
      done: true,
      exit_code: exitCode,
      job_id: "job",
      seq: 1,
      stream: "status",
    },
  ];
  const restoredFile = {
    archive_path: "/etc/ssh/sshd_config",
    destination_path: "/r/etc/ssh/sshd_config",
    rollback_path: null,
    sha256_hex: HASH,
    size_bytes: 12,
  };

  test("reads what a test and a restore found", () => {
    expect(
      restoreOutcome(
        report({ matched_count: 14, status: "rehearsed", type: "restore" }),
        "agent-b",
      ),
    ).toEqual({ files: 14, kind: "tested" });
    expect(
      restoreOutcome(
        report({
          destination_root: "/r",
          restored_count: 1,
          restored_files: [restoredFile],
          rollback_available: true,
          status: "restored",
          type: "restore",
        }),
        "agent-b",
      ),
    ).toEqual({
      failedCommand: null,
      files: 1,
      folder: "/r",
      kind: "restored",
      undoable: true,
    });
    expect(restoreOutcome(report({ type: "backup" }), "agent-b")).toBeNull();
    expect(restoreOutcome(report({ type: "restore" }), "agent-x")).toBeNull();
  });

  test("a restore can be undone although its command failed afterwards", () => {
    const failed = report(
      {
        post_restore: {
          exit_code: 3,
          status: "failed",
          stderr_preview: "unit not found\n",
          stdout_preview: "",
        },
        restored_count: 1,
        restored_files: [restoredFile],
        rollback_available: true,
        status: "post_restore_failed",
        type: "restore",
      },
      1,
    );
    expect(restoreOutcome(failed, "agent-b")).toMatchObject({
      failedCommand: {
        how: "ended with exit code 3",
        printed: "unit not found",
      },
      undoable: true,
    });
    expect(undoOperation("job-9", "agent-b", failed)).toEqual({
      restored_files: [
        {
          archive_path: "/etc/ssh/sshd_config",
          destination_path: "/r/etc/ssh/sshd_config",
          restored_sha256_hex: HASH,
          restored_size_bytes: 12,
          rollback_path: null,
        },
      ],
      source_restore_job_id: "job-9",
      type: "restore_rollback",
    });
  });

  test("large restores keep all files and require a complete, eligible manifest", () => {
    const manifest = (count: number) => ({
      type: "restore",
      status: "restored",
      restored_count: count,
      restored_files: Array.from({ length: count }, (_, i) => ({
        ...restoredFile,
        destination_path: `/r/${i}/${"文".repeat(75)}`,
        archive_path: `/src/${i}/${"文".repeat(75)}`,
      })),
      rollback_available: true,
    });
    const data = Buffer.from(JSON.stringify(manifest(64)));
    const chunks = data.toString("base64").match(/.{1,20000}/g)!;
    const rows = [
      ...report({
        type: "restore",
        status: "restored",
        restored_count: 64,
        report_parts: chunks.length,
        report_bytes: data.length,
      }),
      ...chunks
        .map((data, index) => ({
          ...report({ type: "restore_report_part", data, index })[0],
          done: false,
          exit_code: null,
        }))
        .reverse(),
    ];
    expect(restoreOutcome(rows, "agent-b")).toMatchObject({
      files: 64,
      undoable: true,
    });
    expect(undoOperation("job", "agent-b", rows)).toMatchObject({
      restored_files: expect.arrayContaining([
        expect.objectContaining({
          destination_path: manifest(64).restored_files[63].destination_path,
        }),
      ]),
    });
    expect(restoreOutcome(rows.slice(0, -1), "agent-b")).toMatchObject({
      files: 64,
      undoable: false,
      incompleteReport: true,
    });
    expect(() => undoOperation("job", "agent-b", rows.slice(0, -1))).toThrow(
      "complete restore report",
    );
    expect(() => undoOperation("job", "agent-b", [...rows, rows[1]])).toThrow();
    const extended = report(manifest(65));
    expect(restoreOutcome(extended, "agent-b")).toMatchObject({
      files: 65,
      undoable: true,
    });
    expect(
      undoOperation("job", "agent-b", extended).restored_files,
    ).toHaveLength(65);
    const oldAgent = report({ ...manifest(65), rollback_available: false });
    expect(restoreOutcome(oldAgent, "agent-b")).toMatchObject({
      files: 65,
      undoable: false,
    });
    expect(() => undoOperation("job", "agent-b", oldAgent)).toThrow(
      "agent did not offer undo",
    );
  });

  test("a test run has nothing to undo", () => {
    expect(() =>
      undoOperation(
        "job-9",
        "agent-b",
        report({
          matched_count: 1,
          rollback_available: false,
          status: "rehearsed",
          type: "restore",
        }),
      ),
    ).toThrow("nothing to undo");
    expect(() => undoOperation("job-9", "agent-b", [])).toThrow();
  });

  test("an undo lists the files it could not put back", () => {
    expect(
      undoOutcome(
        report(
          {
            failed_count: 1,
            failures: [
              { destination_path: "/r/etc/hosts", error: "file changed" },
            ],
            rolled_back_count: 3,
            status: "partial_failure",
            type: "restore_rollback",
          },
          1,
        ),
        "agent-b",
      ),
    ).toEqual({
      failures: [{ path: "/r/etc/hosts", reason: "file changed" }],
      undone: 3,
    });
  });
});
