import { expect, test } from "@playwright/test";
import { targetLink } from "../src/panels/activity/activityLinks";
import {
  activityEntries,
  calendarDay,
  dayLabel,
  filtersFromTab,
  matchesFilters,
  matchesText,
  matchesType,
  NO_FILTERS,
  oldestResult,
  PEOPLE_ONLY,
  searchesFor,
  type ActivityEntry,
} from "../src/panels/activity/activityLog";
import { activityCsv } from "../src/panels/activity/exportActivity";
import { logNames } from "../src/panels/activity/logNames";
import {
  cleanupPreviewRequest,
  cleanupReview,
  cleanupWords,
  countOf,
  EXPORT_ONLY,
  HISTORY_KINDS,
  historyKind,
  keptFor,
  policyRequest,
  retentionDraft,
  retentionProblems,
  sameDraft,
} from "../src/panels/activity/historyKinds";
import type {
  AuditLogRecord,
  HistoryRetentionPolicyRecord,
  HistoryRetentionPruneDomainRecord,
  JobHistoryRecord,
  JsonValue,
} from "../src/types";
import type { TerminalSessionRecord } from "../src/typesTerminal";

const server = (id: string) => id.replace("v-", "edge-");
const NOBODY = { operators: [], schedules: [] };
const names = logNames([], server, NOBODY);
const NO_JOBS = new Map<string, JobHistoryRecord>();
const NO_TERMINALS = new Map<string, TerminalSessionRecord>();
const OLGA = "aaaaaaaa-0000-4000-8000-000000000001";

let sequence = 0;
test.beforeEach(() => {
  sequence = 0;
});

/** `time` is a time of day on 2026-06-02, in UTC. */
function row(
  time: string,
  action: string,
  metadata: JsonValue = {},
  overrides: Partial<AuditLogRecord> = {},
): AuditLogRecord {
  sequence += 1;
  return {
    action,
    actor_id: null,
    command_hash: null,
    created_at: `2026-06-02 ${time}+00`,
    id: `entry-${sequence}`,
    metadata,
    target: "",
    ...overrides,
  };
}

function entriesOf(
  rows: AuditLogRecord[],
  jobs = NO_JOBS,
  clientId: string | null = null,
): ActivityEntry[] {
  const names = logNames(rows, server, NOBODY);
  return activityEntries(rows, jobs, NO_TERMINALS, names, clientId);
}

test("a job is one line with the results of all its servers", () => {
  const request = row(
    "10:00:00",
    "job.dispatch_requested",
    {
      client_ids: ["v-1", "v-2", "v-3"],
      command_type: "shell_script",
      job_id: "job-1",
      operator_username: "olga",
      target_count: 3,
    },
    { actor_id: OLGA },
  );
  const [entry, ...rest] = entriesOf([
    row("10:01:00", "job.target_result", {
      client_id: "v-2",
      job_id: "job-1",
      status: "failed",
    }),
    row("10:00:30", "job.target_result", {
      client_id: "v-1",
      job_id: "job-1",
      status: "completed",
    }),
    request,
  ]);
  expect(rest).toEqual([]);
  expect(entry).toMatchObject({
    at: request.created_at,
    clientIds: ["v-1", "v-2", "v-3"],
    id: request.id,
    kind: "job",
    outcome: { label: "1 of 3 failed", tone: "warn" },
    person: "olga",
    personKey: OLGA,
  });
  expect(entry.audits).toHaveLength(3);
});

test("a job whose request is not loaded is described by the job itself", () => {
  const job = {
    actor_id: OLGA,
    command_type: "network_speed_test",
    created_at: "2026-06-02 09:59:00+00",
    id: "job-1",
    status: "completed",
    target_count: 2,
  } as JobHistoryRecord;
  const [entry] = entriesOf(
    [
      row("10:01:00", "job.target_result", {
        client_id: "v-2",
        job_id: "job-1",
        status: "completed",
      }),
    ],
    new Map([[job.id, job]]),
  );
  expect(entry).toMatchObject({
    at: job.created_at,
    outcome: {label:"Succeeded", tone:"ok"},
    person: "Operator aaaaaaaa",
    personKey: OLGA,
    what: "Speed test on 2 servers",
  });
});

test("the log of one server gives the result there", () => {
  const rows = [
    row("10:00:20", "job.target_result", {
      client_id: "v-2",
      job_id: "job-1",
      status: "failed",
    }),
    row("10:00:10", "job.target_result", {
      client_id: "v-1",
      job_id: "job-1",
      status: "completed",
    }),
    row("10:00:00", "job.dispatch_requested", {
      client_ids: ["v-1", "v-2", "v-3"],
      command_type: "runtime_config_sync",
      job_id: "job-1",
    }),
  ];
  const job = new Map([
    [
      "job-1",
      {
        command_type: "runtime_config_sync",
        id: "job-1",
        status: "partial_success",
        target_count: 3,
      } as JobHistoryRecord,
    ],
  ]);
  const on = (clientId: string | null) => entriesOf(rows, job, clientId)[0];
  expect(on(null).outcome?.label).toBe("1 of 3 failed");
  expect(on("v-2")).toMatchObject({
    background: false,
    outcome: { label: "Failed", tone: "bad" },
  });
  expect(on("v-1")).toMatchObject({
    background: true,
    outcome: { label: "Succeeded", tone: "ok" },
  });
  // The outcome of the job does not say how the third server fared.
  expect(on("v-3").outcome?.label).toBe("No result recorded");
  // Until the job is over, its result there is only still to come.
  for (const [status, label] of [
    ["queued", "Waiting"],
    ["running", "Running"],
  ] as const) {
    job.set("job-1", { ...job.get("job-1")!, status });
    expect(on("v-3").outcome).toMatchObject({ label, tone: "info" });
    expect(on("v-2").outcome?.label).toBe("Failed");
  }

  // Jobs are looked up as far back as there are results, and no further.
  const terminal = row(
    "01:00:00",
    "terminal.open",
    { client_id: "v-1", terminal_session_id: "t-1" },
    { target: "terminal:v-1:t-1" },
  );
  expect(oldestResult([...rows, terminal], "v-1")).toBe(rows[1].created_at);
  expect(oldestResult([terminal], "v-1")).toBeNull();
});

test("stopped, skipped and failed targets keep their meanings and duplicate events count once", () => {
  const results = [
    row("10:03:00", "job.target_result", {
      job_id: "mixed",
      client_id: "v-1",
      status: "canceled",
    }),
    row("10:02:30", "job.target_result", {
      job_id: "mixed",
      client_id: "v-1",
      status: "failed",
    }),
    row("10:02:00", "job.target_result", {
      job_id: "mixed",
      client_id: "V-1",
      status: "skipped",
    }),
    row("10:00:00", "job.dispatch_requested", {
      job_id: "mixed",
      client_ids: ["v-1", "V-1", "v-2"],
      command_type: "shell_argv",
    }),
  ];
  const stopped = entriesOf(results, NO_JOBS, "v-1")[0];
  expect(stopped.outcome).toEqual({ label: "Stopped", tone: "off" });
  expect(entriesOf(results, NO_JOBS, "V-1")[0].outcome?.label).toBe("Skipped");
  expect(stopped.audits).toHaveLength(4);
  const csv = activityCsv(results, logNames(results, server, NOBODY));
  expect(csv).toContain("Stopped");
  expect(csv).toContain("Skipped");
  expect(entriesOf(results)[0].outcome).toEqual({
    label: "1 stopped, 1 skipped",
    tone: "off",
  });
  expect(
    matchesFilters(stopped, { ...NO_FILTERS, result: "problem" }, null),
  ).toBe(false);
  results.push(
    row(
      "10:03:10",
      "job.target_result",
      { job_id: "mixed", status: "agent_timeout" },
      { target: "client:v-2" },
    ),
  );
  expect(entriesOf(results, NO_JOBS, "v-2")[0].outcome).toEqual({
    label: "Timed out",
    tone: "bad",
  });
  expect(entriesOf(results)[0].outcome).toEqual({
    label: "1 failed, 1 stopped, 1 skipped",
    tone: "warn",
  });
});

test("a confirmed subset is never reported as a successful fleet run", () => {
  const entries = entriesOf([
    row("10:01:00", "job.target_result", {
      job_id: "slow",
      client_id: "v-1",
      status: "completed",
    }),
    row("10:00:00", "job.dispatch_requested", {
      job_id: "slow",
      target_count: 2,
      client_ids: ["v-1", "v-2"],
    }),
  ]);
  expect(entries[0].outcome).toEqual({
    label: "1 of 2 succeeded",
    tone: "off",
  });
  // A result without a request is evidence only about that one target.
  expect(
    entriesOf(
      entries[0].audits.filter((item) => item.action === "job.target_result"),
    )[0].outcome?.label,
  ).toBe("1 succeeded");
});

test("a scheduled job is named by its schedule, also without its request", () => {
  const result = row("04:00:09", "job.target_result", {
    client_id: "v-1",
    job_id: "job-7",
    status: "completed",
  });
  const [entry] = activityEntries(
    [result],
    new Map([
      [
        "job-7",
        {
          actor_id: OLGA,
          command_type: "shell_argv",
          created_at: "2026-06-02 04:00:00+00",
          id: "job-7",
          source_schedule_id: "schedule-1",
          status: "completed",
          target_count: 1,
        } as JobHistoryRecord,
      ],
    ]),
    NO_TERMINALS,
    logNames([result], server, {
      operators: [],
      schedules: [{ id: "schedule-1", name: "Nightly cleanup" }],
    }),
    "v-1",
  );
  expect(entry).toMatchObject({
    detail: "schedule Nightly cleanup",
    person: "Schedule",
    what: "Command on edge-1",
  });
});

test("a job's requester is named if any entry knows the name", () => {
  const job = {
    actor_id: OLGA,
    command_type: "shell_script",
    created_at: "2026-06-02 09:59:00+00",
    id: "job-1",
    status: "completed",
    target_count: 1,
  } as JobHistoryRecord;
  const result = row("10:01:00", "job.target_result", {
    client_id: "v-2",
    job_id: "job-1",
    status: "completed",
  });
  const signedIn = row(
    "08:00:00",
    "operator_auth.login_success",
    { operator_username: "olga" },
    { actor_id: OLGA },
  );
  const [entry] = entriesOf([result, signedIn], new Map([[job.id, job]]));
  expect(entry.person).toBe("olga");
  // Nothing at all is known about this job: say so instead of "System".
  expect(entriesOf([result])[0]).toMatchObject({
    person: "Unknown",
    what: "Job on edge-2",
  });
});

test("steps on the way to something else are told apart from jobs", () => {
  const isStep = (type: string, status: string, job = NO_JOBS) =>
    entriesOf(
      [
        row("10:00:01", "job.target_result", {
          client_id: "v-1",
          job_id: "job-1",
          status,
        }),
        row("10:00:00", "job.dispatch_requested", {
          client_ids: ["v-1"],
          command_type: type,
          job_id: "job-1",
        }),
      ],
      job,
    )[0].background;
  const loaded = (command_type: string, status: string) =>
    new Map([
      [
        "job-1",
        {
          command_type,
          created_at: "2026-06-02 10:00:00+00",
          id: "job-1",
          status,
          target_count: 1,
        } as JobHistoryRecord,
      ],
    ]);
  expect(isStep("file_transfer_start", "completed")).toBe(false);
  expect(isStep("file_transfer_chunk", "completed")).toBe(true);
  // Settings are worth a line only if they did not arrive, even while the
  // list of jobs still says that they are on their way.
  expect(isStep("runtime_config_sync", "completed")).toBe(true);
  expect(isStep("runtime_config_sync", "failed")).toBe(false);
  expect(
    isStep(
      "runtime_config_sync",
      "failed",
      loaded("runtime_config_sync", "running"),
    ),
  ).toBe(false);

  const result = row("10:00:01", "job.target_result", {
    client_id: "v-1",
    job_id: "job-1",
    status: "completed",
  });
  expect(
    entriesOf([result], loaded("file_list_dir", "completed"))[0].background,
  ).toBe(true);
  // What nobody knows is not hidden.
  expect(entriesOf([result])[0].background).toBe(false);
});

test("a run of a schedule is one line, and not its owner's doing", () => {
  const run = row(
    "04:00:00",
    "schedule.due_materialized",
    {
      job_id: "job-7",
      materialized_targets: ["v-1", "v-2"],
      operation_type: "shell",
      operator_username: "olga",
      origin_kind: "worker",
      result: "requested",
      schedule_id: "schedule-1",
      schedule_name: "Nightly cleanup",
    },
    { actor_id: OLGA, target: "schedule:schedule-1" },
  );
  const failed = row("04:00:09", "job.target_result", {
    client_id: "v-2",
    job_id: "job-7",
    status: "failed",
  });
  const unlocked = row(
    "03:00:00",
    "privilege.unlock",
    { operator_username: "olga" },
    { actor_id: OLGA },
  );
  const lines = entriesOf([failed, run, unlocked]);
  expect(lines).toHaveLength(2);
  expect(lines[0]).toMatchObject({
    clientIds: ["v-1", "v-2"],
    detail: "schedule Nightly cleanup",
    kind: "job",
    outcome: { label: "1 of 2 failed", tone: "warn" },
    person: "Schedule",
    personKey: "Schedule",
    what: "Command on edge-1 and edge-2",
  });
  expect(matchesType(lines[0], "jobs")).toBe(true);

  const shown = (person: string) =>
    lines
      .filter((line) => matchesFilters(line, { ...NO_FILTERS, person }, null))
      .map((line) => line.person);
  expect(shown(PEOPLE_ONLY)).toEqual(["olga"]);
  expect(shown(OLGA)).toEqual(["olga"]);
  expect(shown("Schedule")).toEqual(["Schedule"]);
});

test("the log names what its later entries only give the id of", () => {
  const NOC = "99999999-aaaa-4bbb-8ccc-000000000002";
  const tunnel = "tunnel_plan:61616161-0000-4000-8000-000000000001";
  const rows = [
    row("12:00:00", "operator_session.revoked", {
      revoked_operator_session_id: "session-9",
    }),
    row("11:00:00", "network.tunnel_connection_assessed", {}, { target: tunnel }),
    row("10:30:00", "network.tunnel_plan_updated", { name: "tokyo-paris" }, { target: tunnel }),
    row("10:00:00", "network.tunnel_plan_created", { name: "test" }, { target: tunnel }),
    row(
      "09:30:00",
      "operator_auth.login_success",
      { operator_session_id: "session-9", operator_username: "noc" },
      { actor_id: NOC, target: `operator:${NOC}` },
    ),
    row(
      "09:00:00",
      "operator.disabled",
      { target_operator_id: NOC },
      { target: `operator:${NOC}` },
    ),
  ];
  expect(entriesOf(rows).map((entry) => entry.what)).toEqual([
    "Ended a session of noc",
    "Rated the tunnel tokyo-paris",
    "Changed the tunnel tokyo-paris",
    "Created the tunnel test",
    "Signed in",
    "Disabled the account noc",
  ]);
});

test("a deleted server keeps the name it had in the log", () => {
  const rows = [
    row("12:00:00", "agent.deleted", {}, { target: "client:old-7" }),
    row(
      "11:00:00",
      "agent.alias_updated",
      { new_display_name: "paris-02", old_display_name: "test" },
      { target: "client:old-7" },
    ),
    row(
      "10:00:00",
      "agent_identity.upserted",
      { client_id: "old-7", requested_display_name: "test" },
      { target: "client:old-7" },
    ),
    row("09:00:00", "agent.suspended", {}, { target: "client:v-1" }),
  ];
  expect(entriesOf(rows).map((entry) => entry.what)).toEqual([
    "Deleted the server paris-02 (old-7)",
    "Renamed test to paris-02",
    "Added the server paris-02 (old-7)",
    "Suspended edge-1",
  ]);
});

test("a row with unusable data is still listed, and says only what it knows", () => {
  const rows = [null, [], "text", 7, { job_id: 456, terminal_session_id: {} }].map(
    (metadata) =>
      row("10:00:00", "job.dispatch_requested", metadata as JsonValue, {
        target: "api:/api/v1/jobs",
      }),
  );
  const entries = entriesOf([...rows, row("10:00:00", "terminal.input")]);
  expect(entries).toHaveLength(6);
  for (const entry of entries) {
    expect(entry.clientIds).toEqual([]);
    expect(entry.outcome).toBeNull();
    expect(entry.what).not.toMatch(/undefined|null|NaN|\[object/);
    expect(matchesFilters(entry, { ...NO_FILTERS, ip: "1" }, "UTC")).toBe(false);
  }
});

test("a search looks at names, ids and everything an entry records", () => {
  const [entry] = entriesOf([
    row(
      "10:00:00",
      "client_key.revoked",
      { operator_username: "olga", reason: "lost host rebuild" },
      { actor_id: OLGA, target: "client:v-1" },
    ),
  ]);
  for (const text of ["", "  ", "edge-1", "v-1", "OLGA revoked", "rebuild lost"]) {
    expect(matchesText(entry, text, names), text).toBe(true);
  }
  expect(matchesText(entry, "olga edge-2", names)).toBe(false);
});

test("a terminal is one line from the job that opened it to its last input", () => {
  const terminal = { client_id: "v-1", terminal_session_id: "term-1" };
  const [entry, ...rest] = entriesOf([
    row("10:14:00", "terminal.close", terminal),
    row("10:05:00", "terminal.input", terminal, {
      actor_id: OLGA,
    }),
    row("10:00:10", "terminal.open", { ...terminal, job_id: "job-7" }),
    row("10:00:00", "job.dispatch_requested", { job_id: "job-7" }),
  ]);
  expect(rest).toEqual([]);
  expect(entry).toMatchObject({
    detail: "14 min",
    kind: "terminal",
    outcome: null,
    what: "Terminal on edge-1",
  });
  expect(entry.at).toContain("10:00:00");
});

test("terminal grouping keeps the server and session together for matching event and job IDs",()=>{
  const terminal_session_id="61616161-2222-4333-8444-555555555555";
  const logs=["Edge","edge"].flatMap((client_id,i)=>[
    row("10:00:00","job.dispatch_requested",{job_id:"job-"+i,client_ids:[client_id]}),
    row("10:00:01","terminal.open",{job_id:"job-"+i,client_id,terminal_session_id}),
    row("10:01:00","terminal.input",{client_id,terminal_session_id}),
  ]);
  const entries = entriesOf(logs);
  expect(entries).toHaveLength(2);
  const scope=filtersFromTab("terminal:"+terminal_session_id+":Edge")!;
  expect(searchesFor("all",scope)).toEqual([{ q: terminal_session_id }]);
  const exact=entries.filter(entry=>matchesFilters(entry,scope,null));
  expect(exact).toHaveLength(1);
  expect(exact[0].clientIds).toEqual(["Edge"]);
  expect(exact[0].audits).toHaveLength(3);
  expect(filtersFromTab("session:"+terminal_session_id)?.server).toBe("");
});

test("equal failed sign-ins within an hour are one line", () => {
  const failure = (time: string, reason = "bad_password") =>
    row(time, "operator_auth.login_failure", {
      attempted_username: "root",
      reason,
      remote_ip: "203.0.113.9",
      result: "failure",
    });
  const entries = entriesOf([
    failure("12:30:00"),
    failure("12:00:00"),
    failure("11:20:00"),
    failure("11:10:00", "unknown_user"),
    failure("09:00:00"),
  ]);
  expect(entries.map((entry) => [entry.kind, entry.detail])).toEqual([
    // Each follows the one before within an hour, even if the ends do not.
    ["failed-sign-ins", "3 times"],
    ["event", null],
    ["event", null],
  ]);
});

test("rows of several requests are put in order before they are grouped", () => {
  const terminal = { client_id: "v-1", terminal_session_id: "term-1" };
  const [entry] = entriesOf([
    row("10:00:00", "terminal.open", terminal),
    row("10:30:00", "terminal.close", terminal),
    row("10:10:00", "terminal.input", terminal),
  ]);
  expect(entry.detail).toBe("30 min");
  expect(entry.audits.map((audit) => audit.action)).toEqual([
    "terminal.close",
    "terminal.input",
    "terminal.open",
  ]);
});

test("every entry belongs to one kind of activity", () => {
  const kindOf = (action: string, metadata: JsonValue = {}) => {
    const [entry] = entriesOf([row("10:00:00", action, metadata)]);
    return (
      ["jobs", "terminal", "servers", "sign-ins", "team", "settings"] as const
    ).filter((type) => matchesType(entry, type));
  };
  expect(kindOf("job.dispatch_requested")).toEqual(["jobs"]);
  expect(kindOf("schedule.due_materialized")).toEqual(["jobs"]);
  expect(kindOf("schedule.updated")).toEqual(["settings"]);
  expect(kindOf("terminal.input", { terminal_session_id: "t" })).toEqual([
    "terminal",
  ]);
  expect(kindOf("client_key.revoked")).toEqual(["servers"]);
  expect(kindOf("backup.execution_failed")).toEqual(["servers"]);
  expect(kindOf("backup_policy.upserted")).toEqual(["settings"]);
  expect(kindOf("operator_auth.login_failure")).toEqual(["sign-ins"]);
  expect(kindOf("privilege.unlock")).toEqual(["sign-ins"]);
  expect(kindOf("operator.updated")).toEqual(["team"]);
  expect(kindOf("operator_totp.enabled")).toEqual(["team"]);
  expect(kindOf("network.tunnel_plan_updated")).toEqual(["settings"]);
});

test("filters narrow the log by person, server, result, address and session", () => {
  const [entry] = entriesOf([
    row(
      "10:00:00",
      "terminal.input",
      {
        client_id: "v-1",
        operator_session_id: "88888888-aaaa",
        remote_ip: "198.51.100.7",
        result: "failed",
      },
      { actor_id: OLGA },
    ),
  ]);
  const matches = (filters: Partial<typeof NO_FILTERS>) =>
    matchesFilters(entry, { ...NO_FILTERS, ...filters }, "UTC");
  expect(matches({})).toBe(true);
  expect(matches({ person: OLGA })).toBe(true);
  expect(matches({ person: "System" })).toBe(false);
  expect(matches({ server: "v-1" })).toBe(true);
  expect(matches({ server: "v-2" })).toBe(false);
  expect(matches({ result: "problem" })).toBe(true);
  expect(matches({ ip: "198.51" })).toBe(true);
  expect(matches({ ip: "10." })).toBe(false);
  expect(matches({ session: "88888888" })).toBe(true);
  expect(matches({ session: "99999999" })).toBe(false);
});

test("days are those of the operator's time zone", () => {
  const [entry] = entriesOf([row("23:30:00", "privilege.unlock")]);
  expect(calendarDay(entry.at, "UTC")).toBe("2026-06-02");
  expect(calendarDay(entry.at, "Asia/Tokyo")).toBe("2026-06-03");
  const on = { ...NO_FILTERS, from: "2026-06-03", to: "2026-06-03" };
  expect(matchesFilters(entry, on, "UTC")).toBe(false);
  expect(matchesFilters(entry, on, "Asia/Tokyo")).toBe(true);
});

test("days have names a person would use", () => {
  const now = new Date("2026-06-02T12:00:00Z");
  expect(dayLabel("2026-06-02", "UTC", now)).toBe("Today");
  expect(dayLabel("2026-06-01", "UTC", now)).toBe("Yesterday");
  expect(dayLabel("2026-05-31", "UTC", now)).toBe("Sunday, May 31");
  expect(dayLabel("2025-12-24", "UTC", now)).toBe("Wednesday, December 24, 2025");
  // Yesterday is a day of the calendar, also across the end of a month.
  expect(dayLabel("2026-05-31", "UTC", new Date("2026-06-01T01:00:00Z"))).toBe(
    "Yesterday",
  );
});

test("an address opens the log for one person, server or session", () => {
  expect(filtersFromTab(`person:${OLGA}`)).toEqual({
    ...NO_FILTERS,
    person: OLGA,
  });
  // Server ids may contain colons themselves.
  expect(filtersFromTab("server:v:1")).toEqual({ ...NO_FILTERS, server: "v:1" });
  expect(filtersFromTab("jobs")).toBeNull();
  expect(filtersFromTab("person:")).toBeNull();
  expect(filtersFromTab(null)).toBeNull();
});

test("a narrow question is also asked of the control plane", () => {
  expect(searchesFor("all", NO_FILTERS)).toEqual([]);
  // All kinds of one type are found by one request.
  expect(searchesFor("terminal", NO_FILTERS)).toEqual([
    { action: "terminal." },
  ]);
  expect(searchesFor("team", NO_FILTERS)).toEqual([
    { action: "operator.,operator_totp" },
  ]);
  expect(searchesFor("jobs", { ...NO_FILTERS, person: OLGA })).toEqual([
    { actor: OLGA },
  ]);
  // Terminals are recorded under an address of their own.
  expect(searchesFor("all", { ...NO_FILTERS, server: "v-1" })).toEqual([
    { target: "client:v-1" },
    { target: "terminal:v-1:" },
  ]);
  // "System" is a word of this console, not something the log contains.
  expect(searchesFor("all", { ...NO_FILTERS, person: "System" })).toEqual([]);
});

test("an entry links to the page of what it is about, unless that is gone", () => {
  const link = (action: string, target: string) =>
    targetLink(row("10:00:00", action, {}, { target }));
  expect(link("operator.updated", `operator:${OLGA}`)).toMatchObject({
    item: OLGA,
    label: "Open account",
    view: "Access",
  });
  expect(link("schedule.deleted", "schedule:1")).toBeNull();
  expect(link("ping_target.targets_bulk_updated", "ping_target:bulk")).toBeNull();
  expect(link("suite_config.updated", "suite")).toBeNull();
});

test("an exported table is safe to open in a spreadsheet", () => {
  const csv = activityCsv(
    [
      row(
        "10:00:00",
        "command_template.upserted",
        { name: '=HYPERLINK("x"), "y"', operator_username: "-olga" },
        { actor_id: OLGA, target: "command_template:1" },
      ),
    ],
    names,
  );
  const [header, line] = csv.split("\r\n");
  expect(header).toBe(
    "Time,Who,What,Servers,Result,From,Action,Target,Event ID,Job ID",
  );
  expect(line).toContain("2026-06-02T10:00:00.000Z,'-olga,");
  expect(line).toContain('"Saved the command =HYPERLINK(""x""), ""y"""');
});

/* Retention ----------------------------------------------------------------- */

const policy: HistoryRetentionPolicyRecord = {
  built_in_default: false,
  domain: "job_outputs",
  enabled: true,
  export_enabled: true,
  metadata_only: false,
  notes: null,
  prune_limit: 5000,
  retention_days: 30,
  updated_at: "2026-06-02T10:00:00Z",
  updated_by: null,
};

test("a period reads as people say it", () => {
  expect([1, 30, 180, 365, 400, 730, 3650].map(keptFor)).toEqual([
    "1 day",
    "30 days",
    "180 days",
    "1 year",
    "400 days",
    "2 years",
    "10 years",
  ]);
  expect(countOf(1, "entry")).toBe("1 entry");
  expect(countOf(1240, "entry")).toBe("1,240 entries");
  expect(countOf(2, "stored file")).toBe("2 stored files");
});

test("the limits of the control plane are checked before saving", () => {
  const draft = retentionDraft(policy);
  const output = historyKind("job_outputs");
  const traffic = historyKind("traffic_counter_rollups");
  expect(retentionProblems(draft, output)).toEqual({});
  for (const days of ["0", "3651", "1.5", "", "abc", "-1"]) {
    expect(retentionProblems({ ...draft, days }, output).days, days).toBe(
      "Enter 1 to 3,650 days.",
    );
  }
  // A billing month has to stay complete.
  expect(retentionProblems({ ...draft, days: "31" }, traffic).days).toBe(
    "Enter 32 to 3,650 days.",
  );
  expect(retentionProblems({ ...draft, days: "32" }, traffic)).toEqual({});
  expect(retentionProblems({ ...draft, limit: "100001" }, output).limit).toBe(
    "Enter 1 to 100,000.",
  );
});

test("saving changes only edited settings and supports explicit note removal", () => {
  const draft = { ...retentionDraft(policy), days: " 14 ", metadataOnly: true };
  expect(sameDraft(draft, retentionDraft(policy))).toBe(false);
  expect(policyRequest(policy, draft)).toEqual({
    confirmed: true,
    domain: "job_outputs",
    metadata_only: true,
    retention_days: 14,
  });
  expect(policyRequest({...policy,notes:"Keep for support"},retentionDraft(policy))).toEqual({
    confirmed:true,domain:"job_outputs",clear_notes:true,
  });
  expect(retentionProblems({...draft,note:"文".repeat(334)},historyKind("job_outputs")).note).toBeTruthy();
});

function preview(
  change: Partial<HistoryRetentionPruneDomainRecord> = {},
): HistoryRetentionPruneDomainRecord {
  return {
    cutoff_unix: 1_780_000_000,
    domain: "job_outputs",
    enabled: true,
    matched_rows: 1240,
    metadata_only: false,
    object_delete_attempted: false,
    object_delete_errors: [],
    object_keys: ["a", "b"],
    pruned_rows: 0,
    retention_days: 30,
    status: "dry_run",
    ...change,
  };
}

test("a cleanup deletes exactly what was shown", () => {
  const asked = cleanupPreviewRequest(policy);
  expect(asked).toEqual({
    confirmed: false,
    domain: "job_outputs",
    dry_run: true,
    metadata_only: false,
    preview_hash: null,
  });
  const answer = {
    dry_run: true,
    metadata_only_requested: false,
    preview_hash: "a".repeat(64),
  };
  expect(
    cleanupReview(asked, { ...answer, domains: [preview()] })?.request,
  ).toEqual({
    confirmed: true,
    domain: "job_outputs",
    dry_run: false,
    metadata_only: false,
    preview_hash: "a".repeat(64),
  });
  expect(cleanupReview(asked,{...answer,domains:[preview({metadata_only:true})]})).toBeNull();
  expect(cleanupReview(asked,{...answer,dry_run:false,domains:[preview()]})).toBeNull();
  // An answer about something else is no review.
  expect(
    cleanupReview(asked, {
      ...answer,
      domains: [preview({ domain: "audit_logs" })],
    }),
  ).toBeNull();
});

test("a cleanup says what goes, with the period the control plane used", () => {
  const words = (change: Partial<HistoryRetentionPruneDomainRecord>) =>
    cleanupWords(
      { preview: preview(change), request: cleanupPreviewRequest(policy) },
      5000,
    ).join(" ");
  expect(words({ retention_days: 90 })).toBe(
    "They are older than 90 days. 2 stored files are deleted with them. This cannot be undone.",
  );
  expect(words({ metadata_only: true })).toContain(
    "2 stored files stay, but nothing refers to them any more.",
  );
  expect(words({ object_keys: [] })).not.toContain("stored file");
  expect(words({ matched_rows: 5000 })).toContain(
    "That is as many as one cleanup deletes.",
  );
});

test("everything the control plane keeps can be named and exported", () => {
  expect(HISTORY_KINDS.map((kind) => kind.domain).sort()).toEqual([
    "audit_logs",
    "client_status_history",
    "gateway_sessions",
    "job_outputs",
    "network_observations",
    "system_metric_rollups",
    "telemetry_network_rates",
    "telemetry_ping_rollups",
    "telemetry_rollups",
    "traffic_counter_rollups",
  ]);
  const exported = [
    ...HISTORY_KINDS.map((kind) => kind.exportName ?? kind.domain),
    ...EXPORT_ONLY.map((kind) => kind.domain),
  ];
  // The export does not know the name the retention policy uses for traffic.
  expect(exported).toContain("traffic_counter_samples");
  expect(exported).not.toContain("traffic_counter_rollups");
  expect(new Set(exported).size).toBe(13);
  expect(historyKind("brand_new_history")).toMatchObject({
    label: "Brand new history",
    minimumDays: 1,
  });
});
