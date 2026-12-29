import { expect, test } from "@playwright/test";
import {
  cronInList,
  describeCron,
  describeCronInSentence,
  nextCronRuns,
  readCadence,
  writeCadence,
} from "../src/schedules/cadence";
import {
  fromWallTime,
  pauseChoices,
  pauseProblem,
  toWallTime,
} from "../src/schedules/pauseUntil";
import {
  changeBlocked,
  scheduleChangeIntent,
} from "../src/schedules/scheduleChanges";
import {
  createScheduleRequest,
  draftFromSchedule,
  draftWhat,
  freezeSchedule,
  NEW_SCHEDULE,
  scheduleDraftProblems,
  scheduleSaveIntent,
  updateScheduleRequest,
  type ScheduleDraft,
} from "../src/schedules/scheduleDraft";
import {
  nextRunAt,
  scheduleErrorText,
  scheduleState,
} from "../src/schedules/scheduleState";
import {
  assertOrderedOutcomes,
  resolveServerLists,
  serverListDelta,
  updateServerLists,
} from "../src/schedules/serverLists";
import { alertCommandProblem } from "../src/schedules/alertCommand";
import { canonicalSchedulePrivilegeIntent } from "../src/privilege";
import { formatMoment } from "../src/utils";
import type {
  AgentView,
  CommandTemplateRecord,
  ScheduleRecord,
} from "../src/types";

const HASH = "a".repeat(64);
const NOW = Date.parse("2026-03-10T12:00:00Z");
const assertion = {
  assertion_hex: "00",
  expires_unix: 2,
  issued_unix: 1,
  nonce_hex: "11",
};

function schedule(overrides: Partial<ScheduleRecord> = {}): ScheduleRecord {
  return {
    cadence_error: null,
    catch_up_limit: 4,
    catch_up_policy: "run_all_limited",
    command_type: "shell_argv",
    created_at: "2026-01-01T00:00:00Z",
    cron_expr: "0 3 * * *",
    deferred_until: null,
    definition_revision: 7,
    deleted_at: null,
    enabled: true,
    event_argv_template: null,
    event_armed_at: null,
    event_expression: null,
    failure_count: 0,
    id: "51515151-6161-4717-8abc-defdefdefdef",
    last_error: null,
    last_run_at: null,
    max_failures: 2,
    max_timeout_secs: null,
    name: "nightly check",
    next_run_at: "2026-03-11 03:00:00+00",
    next_runs: ["2026-03-11T03:00:00+00:00", "2026-03-12T03:00:00+00:00"],
    operation: { argv: ["uptime"], pty: false, type: "shell" },
    operation_payload_hash: HASH,
    retry_delay_secs: 777,
    run_on: "all_at_once",
    selector_expression: "tag:edge",
    target_client_ids: ["agent-b", "agent-a"],
    timezone: "UTC",
    trigger_kind: "cron",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

test.describe("cron in words", () => {
  for (const [expression, words] of [
    ["* * * * *", "Every minute"],
    ["*/5 * * * *", "Every 5 minutes"],
    ["0,30 * * * *", "Every 30 minutes"],
    ["0 * * * *", "Every hour"],
    ["15 * * * *", "Every hour at :15"],
    ["0 */6 * * *", "Every 6 hours"],
    ["30 */6 * * *", "Every 6 hours at :30"],
    ["0 9-17 * * 1-5", "Every hour from 09:00 to 17:00 UTC on weekdays"],
    [
      "*/15 9-17 * * *",
      "Every 15 minutes from 09:00 to 17:45 UTC",
    ],
    ["0 3 * * *", "Every day at 03:00 UTC"],
    ["30 1,13 * * *", "Every day at 01:30 and 13:30 UTC"],
    ["0 3 * * 1", "Every Monday at 03:00 UTC"],
    ["0 3 * * 7", "Every Sunday at 03:00 UTC"],
    ["0 3 * * SUN,WED", "Every Wednesday and Sunday at 03:00 UTC"],
    ["0 3 * * 1-5", "Every weekday at 03:00 UTC"],
    ["0 3 1 * *", "On day 1 of every month at 03:00 UTC"],
    ["0 3 1,15 * *", "On day 1 and 15 of every month at 03:00 UTC"],
    ["0 3 1 JAN *", "Every year on 1 January at 03:00 UTC"],
    ["0 3 1 1,7 *", "On day 1 of January and July at 03:00 UTC"],
    [
      "0 3 1 * 1",
      "On day 1 of every month and every Monday at 03:00 UTC",
    ],
    ["0 3 L * *", "Custom time"],
    ["5/15 * * * *", "Custom time"],
    ["not a cron", "Custom time"],
  ] as const) {
    test(expression, () => {
      expect(describeCron(expression)).toBe(words);
    });
  }

  test("a list puts the time first and leaves UTC to its heading", () => {
    for (const [expression, words] of [
      ["0 3 * * *", "03:00 every day"],
      ["30 2 * * 1-5", "02:30 every weekday"],
      ["30 1,13 * * *", "01:30 and 13:30 every day"],
      ["30 4 1 * *", "04:30 on day 1 of every month"],
      ["0 3 1 JAN *", "03:00 every year on 1 January"],
      ["*/15 * * * *", "Every 15 minutes"],
      ["0 9-17 * * 1-5", "Every hour from 09:00 to 17:00 on weekdays"],
      ["0 3 L * *", null],
      ["7 1,2,3,5,8 * * *", null],
    ] as const) {
      expect(cronInList(expression)).toBe(words);
    }
  });

  test("reads well inside a sentence", () => {
    expect(describeCronInSentence("0 3 * * *")).toBe("every day at 03:00 UTC");
    expect(describeCronInSentence("0 3 L * *")).toBe(
      "at a custom time (0 3 L * *)",
    );
  });
});

test.describe("simple cadence forms", () => {
  for (const expression of [
    "* * * * *",
    "*/20 * * * *",
    "45 * * * *",
    "10 */8 * * *",
    "5 23 * * *",
    "0 4 * * 1,3,5",
    "0 4 31 * *",
  ]) {
    test(`${expression} keeps its text when nothing changes`, () => {
      const form = readCadence(expression);
      expect(form).not.toBeNull();
      expect(form && writeCadence(form)).toBe(expression);
    });
  }

  test("only offers a form that runs at the same times", () => {
    expect(readCadence("*/7 * * * *")).toBeNull();
    expect(readCadence("0 */5 * * *")).toBeNull();
    expect(readCadence("0 9-17 * * *")).toBeNull();
    expect(readCadence("0 3 1 1 *")).toBeNull();
    expect(readCadence("0 3 1 * 1")).toBeNull();
    expect(readCadence("0 3 L * *")).toBeNull();
    // Every weekday, written as a day of the month or the week, is every day.
    expect(readCadence("0 3 * * 0-6")).toEqual({
      every: "day",
      hour: 3,
      minute: 0,
    });
    expect(readCadence("0 3 * * 7")).toEqual({
      days: [0],
      every: "week",
      hour: 3,
      minute: 0,
    });
  });
});

test.describe("next runs", () => {
  const from = new Date("2026-03-10T12:00:30Z");
  const iso = (expression: string, count = 3) =>
    nextCronRuns(expression, count, from)?.map((run) => run.toISOString());

  test("are strictly in the future and in order", () => {
    expect(iso("0 12 * * *", 2)).toEqual([
      "2026-03-11T12:00:00.000Z",
      "2026-03-12T12:00:00.000Z",
    ]);
    expect(iso("1 12 * * *", 1)).toEqual(["2026-03-10T12:01:00.000Z"]);
  });

  test("match either day rule when both are given", () => {
    expect(iso("0 0 13 * 5", 3)).toEqual([
      "2026-03-13T00:00:00.000Z",
      "2026-03-20T00:00:00.000Z",
      "2026-03-27T00:00:00.000Z",
    ]);
  });

  test("find leap days and days that exist only in some months", () => {
    expect(iso("0 0 29 2 *", 5)?.map((run) => run.slice(0, 10))).toEqual([
      "2028-02-29",
      "2032-02-29",
      "2036-02-29",
      "2040-02-29",
      "2044-02-29",
    ]);
    expect(iso("0 0 31 * *", 2)?.map((run) => run.slice(0, 10))).toEqual([
      "2026-03-31",
      "2026-05-31",
    ]);
  });

  test("are empty for dates that never come and unknown for other syntax", () => {
    expect(nextCronRuns("0 0 31 2 *", 3, from)).toEqual([]);
    expect(nextCronRuns("0 0 L * *", 3, from)).toBeNull();
    expect(nextCronRuns("0 0 * * MON#2", 3, from)).toBeNull();
  });
});

test.describe("pause until", () => {
  test("converts between the operator's clock and the instant", () => {
    const zone = "Europe/Berlin";
    // One day in winter time, one in summer time.
    expect(fromWallTime("2026-01-12T09:00", zone)?.toISOString()).toBe(
      "2026-01-12T08:00:00.000Z",
    );
    expect(fromWallTime("2026-07-12T09:00", zone)?.toISOString()).toBe(
      "2026-07-12T07:00:00.000Z",
    );
    expect(toWallTime(new Date("2026-07-12T07:00:00Z"), zone)).toBe(
      "2026-07-12T09:00",
    );
    expect(fromWallTime("", zone)).toBeNull();
  });

  test("offers the next morning and the next Monday on the local calendar", () => {
    const zone = "Asia/Tokyo";
    // Thursday 23:30 in Tokyo, still Thursday afternoon in UTC.
    const choices = pauseChoices(zone, new Date("2026-03-12T14:30:00Z"));
    expect(choices).toEqual([
      { label: "1 hour", value: "2026-03-13T00:30" },
      { label: "4 hours", value: "2026-03-13T03:30" },
      { label: "Tomorrow 09:00", value: "2026-03-13T09:00" },
      { label: "Monday 09:00", value: "2026-03-16T09:00" },
    ]);
    const sunday = pauseChoices("UTC", new Date("2026-03-15T10:00:00Z"));
    expect(sunday.map((choice) => choice.label)).not.toContain("Monday 09:00");
  });

  test("needs a future time and a short reason", () => {
    const now = new Date("2026-03-10T12:00:00Z");
    expect(pauseProblem("2026-03-10T12:00", "", "UTC", now).until).toBeTruthy();
    expect(pauseProblem("2026-03-10T12:01", "", "UTC", now)).toEqual({});
    expect(
      pauseProblem("2026-03-11T00:00", "x".repeat(241), "UTC", now).reason,
    ).toBeTruthy();
  });
});

test("a moment is written with as much of the date as it needs", () => {
  const now = Date.parse("2026-12-29T12:00:00Z");
  const words = (value: string) => formatMoment(value, now, "UTC");
  expect(words("2026-12-29T14:05:00Z")).toMatch(/^(2:05\sPM|14:05)$/);
  expect(words("2027-01-01T09:00:00Z")).toMatch(/^Fri/);
  // Around New Year a near date needs no year either.
  expect(words("2027-01-20T09:00:00Z")).toMatch(/20/);
  expect(words("2027-01-20T09:00:00Z")).not.toContain("2027");
  expect(words("2027-09-01T09:00:00Z")).toContain("2027");
  expect(words("not a time")).toBe("not a time");
});

test.describe("schedule state", () => {
  const code = (overrides: Partial<ScheduleRecord>) =>
    scheduleState(schedule(overrides), NOW).code;

  test("says what an operator has to know first", () => {
    expect(code({})).toBe("on");
    expect(code({ operation: null, operation_error: "bad" })).toBe(
      "command_invalid",
    );
    expect(code({ cadence_error: "schedule_cron_invalid" })).toBe(
      "time_invalid",
    );
    expect(
      code({
        cadence_error: "schedule_cron_no_future_occurrence",
        enabled: false,
      }),
    ).toBe("time_never");
    expect(code({ enabled: false })).toBe("paused");
    expect(code({ enabled: false, failure_count: 3 })).toBe(
      "paused_after_failures",
    );
    expect(code({ enabled: false, failure_count: 3, max_failures: -1 })).toBe(
      "paused",
    );
    expect(
      code({ enabled: false, last_error: "actor_authority_revoked" }),
    ).toBe("owner_revoked");
    expect(code({ deferred_until: "2026-03-20 09:00:00+00" })).toBe(
      "paused_until",
    );
    expect(code({ deferred_until: "2026-03-01 09:00:00+00" })).toBe("on");
    expect(code({ next_run_at: "2026-03-10 09:00:00+00" })).toBe("overdue");
    // The worker wakes up every 30 s; a run that is just due is not late.
    expect(code({ next_run_at: "2026-03-10 11:59:00+00" })).toBe("on");
    expect(
      code({ failure_count: 1, next_run_at: "2026-03-10 12:05:00+00" }),
    ).toBe("retrying");
    expect(code({ failure_count: 1 })).toBe("failing");
  });

  test("covers schedules that wait for an alert", () => {
    const event: Partial<ScheduleRecord> = {
      cron_expr: null,
      event_expression: "alert.triggered",
      next_run_at: null,
      next_runs: [],
      operation: null,
      trigger_kind: "event",
    };
    expect(code(event)).toBe("not_listening");
    expect(code({ ...event, event_armed_at: "2026-03-01T00:00:00Z" })).toBe(
      "listening",
    );
    expect(code({ ...event, event_argv_template: ["{alert.title}"] })).toBe(
      "command_invalid",
    );
  });

  test("shows the run the worker will really do next", () => {
    expect(nextRunAt(schedule(), NOW)).toBe("2026-03-11 03:00:00+00");
    expect(nextRunAt(schedule({ enabled: false }), NOW)).toBeNull();
    // A run that falls into the pause happens as soon as the pause ends.
    expect(
      nextRunAt(schedule({ deferred_until: "2026-03-12T09:00:00Z" }), NOW),
    ).toBe("2026-03-12T09:00:00Z");
    expect(
      nextRunAt(schedule({ deferred_until: "2026-03-10T18:00:00Z" }), NOW),
    ).toBe("2026-03-11 03:00:00+00");
  });

  test("puts stored errors into words", () => {
    // The job itself says that it timed out.
    expect(scheduleErrorText("agent_timeout")).toBeNull();
    expect(scheduleErrorText("actor_authority_revoked")).toContain("lost");
    expect(scheduleErrorText("disk is full")).toBe("Disk is full");
    expect(scheduleErrorText(" ")).toBeNull();
  });
});

test.describe("schedule changes", () => {
  const intent = (
    change: Parameters<typeof scheduleChangeIntent>[1],
    overrides: Partial<ScheduleRecord> = {},
  ) =>
    JSON.parse(
      canonicalSchedulePrivilegeIntent(
        scheduleChangeIntent(schedule(overrides), change, HASH),
      ),
    ) as Record<string, unknown>;

  test("sign the stored definition and only change what the action changes", () => {
    const stored = { deferred_until: "2026-04-01 00:00:00+00" };
    expect(intent({ type: "pause" }, stored)).toEqual({
      version: 3,
      action: "schedule.disable",
      schedule_id: "51515151-6161-4717-8abc-defdefdefdef",
      definition_revision: 7,
      name: "nightly check",
      command_type: "shell_argv",
      operation_payload_hash: HASH,
      selector_expression: "tag:edge",
      resolved_targets: ["agent-a", "agent-b"],
      trigger_kind: "cron",
      run_on: "all_at_once",
      cron_expr: "0 3 * * *",
      timezone: "UTC",
      event_expression: null,
      enabled: false,
      catch_up_policy: "run_all_limited",
      catch_up_limit: 4,
      retry_delay_secs: 777,
      max_failures: 2,
      deferred_until: "2026-04-01 00:00:00+00",
      deleted: false,
    });
    expect(intent({ type: "resume" }, { enabled: false })).toMatchObject({
      action: "schedule.enable",
      deleted: false,
      enabled: true,
    });
    expect(intent({ type: "run" }, { enabled: false })).toMatchObject({
      action: "schedule.apply_now",
      enabled: false,
    });
    expect(intent({ type: "delete" }, stored)).toMatchObject({
      action: "schedule.delete",
      deferred_until: "2026-04-01 00:00:00+00",
      deleted: true,
      enabled: false,
    });
    expect(
      intent(
        { reason: "", type: "pause_until", until: "2026-05-01T00:00:00.000Z" },
        stored,
      ),
    ).toMatchObject({
      action: "schedule.defer",
      deferred_until: "2026-05-01T00:00:00.000Z",
      enabled: true,
    });
  });

  test("leave out an unset time limit and send a set one", () => {
    expect(intent({ type: "pause" })).not.toHaveProperty("max_timeout_secs");
    expect(intent({ type: "pause" }, { max_timeout_secs: 90 })).toMatchObject({
      max_timeout_secs: 90,
    });
  });

  test("say why something is not possible", () => {
    expect(changeBlocked(schedule(), "run")).toBeNull();
    expect(
      changeBlocked(schedule({ target_client_ids: [] }), "run"),
    ).toBeTruthy();
    expect(
      changeBlocked(
        schedule({
          event_expression: "alert.triggered",
          operation: null,
          trigger_kind: "event",
        }),
        "run",
      ),
    ).toBeTruthy();
    expect(
      changeBlocked(schedule({ cadence_error: "schedule_cron_invalid" }), "resume"),
    ).toBeTruthy();
    // A broken or empty schedule can still be paused and deleted.
    const broken = schedule({
      operation: null,
      operation_error: "x",
      target_client_ids: [],
    });
    expect(changeBlocked(broken, "pause_until")).toBeTruthy();
    expect(changeBlocked(broken, "pause")).toBeNull();
    expect(changeBlocked(broken, "delete")).toBeNull();
  });
});

test.describe("schedule form", () => {
  const draft = (overrides: Partial<ScheduleDraft> = {}): ScheduleDraft => ({
    ...NEW_SCHEDULE,
    command: "uptime",
    name: " nightly check ",
    servers: " tag:edge ",
    ...overrides,
  });
  const context = (base: ScheduleRecord | null = null) => {
    const resolved: string[] = [];
    return {
      base,
      kept: base?.operation ?? null,
      previewAlertCommand: async () => ({
        previews: [
          {
            context: {
              alert_category: "traffic",
              alert_severity: "warning",
              alert_title: "Quota",
              event_kind: "alert.triggered",
              policy_name: "Quota",
              policy_rule_name: "80 %",
            },
            elements: [],
            rendered_argv: ["/bin/true"],
            rendered_hash: HASH,
          },
        ],
        template_argv: ["/bin/true"],
        template_hash: HASH,
        uses_default_noop: true,
      }),
      resolved,
      resolveServers: async ({
        selector_expression,
      }: {
        selector_expression: string;
      }) => {
        resolved.push(selector_expression);
        return {
          targets: [{ id: "agent-new" } as AgentView],
        } as never;
      },
      templates: [] as CommandTemplateRecord[],
    };
  };

  test("a new schedule asks the control plane which servers match", async () => {
    const ctx = context();
    const snapshot = await freezeSchedule(draft(), ctx);
    expect(ctx.resolved).toEqual(["tag:edge"]);
    expect(createScheduleRequest(snapshot, assertion)).toEqual({
      name: "nightly check",
      operation: { argv: ["uptime"], pty: false, type: "shell" },
      event_argv_template: null,
      selector_expression: "tag:edge",
      target_client_ids: ["agent-new"],
      trigger_kind: "cron",
      run_on: "all_at_once",
      cron_expr: "0 * * * *",
      timezone: "UTC",
      event_expression: null,
      enabled: true,
      catch_up_policy: "skip_missed",
      catch_up_limit: 1,
      retry_delay_secs: 300,
      max_failures: -1,
      max_timeout_secs: null,
      confirmed: true,
      privilege_assertion: assertion,
    });
    expect(scheduleSaveIntent(snapshot, HASH)).toMatchObject({
      action: "schedule.create",
      commandType: "shell_argv",
      deferredUntil: null,
      definitionRevision: null,
      scheduleId: null,
    });
  });

  test("an edit keeps the saved servers unless the choice changes", async () => {
    const base = schedule();
    const same = context(base);
    const kept = await freezeSchedule(
      { ...draftFromSchedule(base), cron: "0 4 * * *" },
      same,
    );
    expect(same.resolved).toEqual([]);
    expect(kept.targetClientIds).toEqual(["agent-b", "agent-a"]);
    expect(updateScheduleRequest(kept, assertion)).toMatchObject({
      cron_expr: "0 4 * * *",
      expected_definition_revision: 7,
      expected_selector_expression: "tag:edge",
      expected_target_client_ids: ["agent-b", "agent-a"],
      retry_delay_secs: 777,
      target_client_ids: ["agent-b", "agent-a"],
    });
    const changed = context(base);
    const next = await freezeSchedule(
      { ...draftFromSchedule(base), servers: "tag:core" },
      changed,
    );
    expect(changed.resolved).toEqual(["tag:core"]);
    expect(next.targetClientIds).toEqual(["agent-new"]);
    expect(next.expected?.targetClientIds).toEqual(["agent-b", "agent-a"]);
  });

  test("a choice without servers cannot be saved", async () => {
    await expect(
      freezeSchedule(draft(), {
        ...context(),
        resolveServers: async () => ({ targets: [] }) as never,
      }),
    ).rejects.toThrow("No server matches");
  });

  test("an alert schedule sends its own shape", async () => {
    const snapshot = await freezeSchedule(
      draft({
        command: "/usr/bin/logger '{alert.title}'",
        eventExpression: " alert.triggered ",
        trigger: "event",
      }),
      context(),
    );
    expect(createScheduleRequest(snapshot, assertion)).toMatchObject({
      catch_up_limit: null,
      catch_up_policy: null,
      cron_expr: null,
      event_argv_template: ["/usr/bin/logger", "{alert.title}"],
      event_expression: "alert.triggered",
      operation: null,
      retry_delay_secs: null,
      run_on: "triggered_only",
      timezone: null,
    });
    expect(snapshot.commandType).toBe("shell");
  });

  test("an alert schedule needs a command the control plane can fill in", async () => {
    const ctx = context();
    await expect(
      freezeSchedule(draft({ trigger: "event", what: "nothing" }), {
        ...ctx,
        previewAlertCommand: async () => ({
          ...(await ctx.previewAlertCommand()),
          previews: [],
        }),
      }),
    ).rejects.toThrow("could not fill in");
  });

  test("opening a script or terminal command for editing retains its exact operation", async () => {
    for (const operation of [
      { argv: ["top"], pty: true, type: "shell" as const },
      {
        script: "\n  set -eu\n  printf '%s' 'literal space ' \n",
        type: "shell_script" as const,
      },
    ]) {
      const base = schedule({ operation });
      const opened = draftFromSchedule(base);
      expect(opened.what).toBe(
        operation.type === "shell" ? "command" : "script",
      );
      expect((await freezeSchedule(opened, context(base))).operation).toEqual(
        operation,
      );
    }
    const script = draft({ what: "script", script: "date" });
    expect(
      draftWhat({ ...script, trigger: "event" }, [], null).problem,
    ).toContain("alert");
    expect(
      draftWhat({ ...script, script: "x".repeat(16384) + " " }, [], null)
        .problem,
    ).toContain("16 KiB");
  });

  test("a saved operation without an editor can be kept as it is", () => {
    const base = schedule({
      operation: { type: "process_list", limit: 30 },
    });
    const opened = draftFromSchedule(base);
    expect(opened.what).toBe("keep");
    expect(draftWhat(opened, [], base.operation).operation).toEqual(
      base.operation,
    );
    expect(draftWhat(opened, [], null).problem).toBeTruthy();
  });

  test("reports each field that needs work", () => {
    const problems = scheduleDraftProblems(
      draft({
        command: "'open",
        cron: "0 3 * *",
        maxFailures: 101,
        missedRuns: "run_all_limited",
        missedRunsLimit: 26,
        name: "",
        retryDelaySecs: 0,
        timeLimitSecs: 0,
      }),
      {
        kept: null,
        mayUseAlerts: true,
        serversProblem: "Choose servers",
        templates: [],
      },
    );
    expect(Object.keys(problems).sort()).toEqual([
      "failures",
      "missedRuns",
      "name",
      "retry",
      "servers",
      "timeLimit",
      "what",
      "when",
    ]);
  });
});

test.describe("alert commands", () => {
  test("are programs with simple placeholders in their arguments", () => {
    expect(alertCommandProblem(null)).toBeNull();
    expect(
      alertCommandProblem(["/usr/bin/logger", "{alert.title}"]),
    ).toBeNull();
    for (const argv of [
      [],
      [""],
      ["{alert.title}"],
      ["/bin/echo", ""],
      ["/bin/echo", "{alert.unknown}"],
      ["/bin/echo", "{alert.title"],
      ["/bin/echo", "[if alert.triggered]x[endif]"],
      ["/bin/echo", "a\0b"],
      ["/bin/echo", "x".repeat(16_385)],
      Array.from({ length: 129 }, () => "x"),
    ]) {
      expect(alertCommandProblem(argv)).toBeTruthy();
    }
  });
});

test.describe("saved server lists", () => {
  test("ask once per choice and return only real changes", async () => {
    const requests: string[][] = [];
    const updates = await resolveServerLists(
      [
        schedule({ id: "one" }),
        schedule({ id: "two", target_client_ids: ["agent-a", "agent-c"] }),
        schedule({ id: "three", selector_expression: "tag:gone" }),
      ],
      async ({ items }) => {
        requests.push(items.map((item) => item.selector_expression));
        return {
          outcomes: items.map(({ selector_expression }) => {
            const target_client_ids =
              selector_expression === "tag:edge" ? ["agent-c", "agent-a"] : [];
            return {
              selector_expression,
              target_client_ids,
              target_count: target_client_ids.length,
            };
          }),
        };
      },
    );
    expect(requests).toEqual([["tag:edge", "tag:gone"]]);
    expect(
      updates.map((update) => [update.schedule.id, update.targetClientIds]),
    ).toEqual([
      ["one", ["agent-c", "agent-a"]],
      ["three", []],
    ]);
    expect(serverListDelta(["agent-a", "agent-b"], ["agent-a", "agent-c"])).toEqual(
      { added: ["agent-c"], removed: ["agent-b"] },
    );
  });

  test("review every schedule, then isolate refused and unconfirmed changes across API pages", async () => {
    const many = Array.from({ length: 1_001 }, (_, index) =>
      schedule({
        id: "schedule-" + index,
        selector_expression: "tag:pool-" + index,
      }),
    );
    const resolved: number[] = [];
    const changes = await resolveServerLists(many, async ({ items }) => {
      resolved.push(items.length);
      return {
        outcomes: items.map((item) => ({
          ...item,
          target_client_ids: ["agent-b"],
          target_count: 1,
        })),
      };
    });
    expect(resolved).toEqual([1_000, 1]);
    expect(changes).toHaveLength(1_001);
    const sent: string[][] = [];
    const result = await updateServerLists(
      changes,
      { superKeyHex: "00".repeat(32) },
      async ({ items }) => {
        sent.push(items.map((item) => item.schedule_id));
        if (sent.length === 2) throw new Error("Lost response");
        return {
          outcomes: items.map(({ schedule_id }, i) =>
            i === 20
              ? {
                  schedule_id,
                  status: "rejected" as const,
                  error_code: "schedule_snapshot_stale",
                }
              : { schedule_id, status: "updated" as const },
          ),
        };
      },
    );
    expect(sent.flat()).toEqual(many.map((row) => row.id));
    expect(result.updated).toBe(999);
    expect(result.remaining.map((item) => item.schedule.id)).toEqual([
      "schedule-20",
      "schedule-1000",
    ]);
    expect(result.problems.join(" ")).toContain("Lost response");
  });

  test("refuse answers that do not belong to the question", async () => {
    await expect(
      resolveServerLists([schedule()], async () => ({ outcomes: [] })),
    ).rejects.toThrow();
    expect(() =>
      assertOrderedOutcomes([{ schedule: schedule() }], {
        outcomes: [{ schedule_id: "other", status: "updated" }],
      }),
    ).toThrow();
  });
});
