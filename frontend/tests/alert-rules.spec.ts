import { expect, test } from "@playwright/test";
import { checkWords } from "../src/panels/alerts/checkWords";
import { MEASURES } from "../src/panels/alerts/measures";
import { acceptedValues, offeredValues } from "../src/panels/alerts/checkValues";
import { alertProblemText } from "../src/panels/alerts/alertErrors";
import {
  asChoices,
  asText,
  choicesFor,
  withMeasure,
  withOwnEnd,
  withSource,
  withWait,
} from "../src/panels/alerts/checkSwitches";
import { withCompare } from "../src/panels/alerts/condition";
import { overlapWords } from "../src/panels/alerts/endOverlap";
import {
  draftFromRule,
  duplicateDraft,
  freeName,
  newCheck,
  newRuleDraft,
  previewProblems,
  previewRequest,
  ruleSelector,
  saveRequest,
  withCondition,
  withText,
  type CheckDraft,
  type RuleDraft,
} from "../src/panels/alerts/ruleDraft";
import {
  hasProblems,
  ruleProblems,
  textProblem,
  trialProblems,
} from "../src/panels/alerts/ruleProblems";
import {
  ruleServers,
  ruleWatches,
} from "../src/panels/alerts/ruleWords";
import {
  checksThatEnd,
  comingAlerts,
  listenersOf,
  listenerWords,
  ruleImpact,
  schedulesOf,
} from "../src/panels/alerts/ruleImpact";
import { STARTERS } from "../src/panels/alerts/starters";
import { ALL_SERVERS } from "../src/serverChoice";
import type {
  FleetAlertPolicyRecord,
  FleetAlertRecord,
  PolicyRuleRecord,
  ScheduleRecord,
  WebhookRuleRecord,
} from "../src/types";

function record(id: string, over: Partial<PolicyRuleRecord> = {}): PolicyRuleRecord {
  return {
    armed_after_evidence_seq: 0,
    armed_at: "2026-06-01T00:00:00Z",
    category: "resource",
    correlation_mode: "natural_key",
    created_at: "2026-06-01T00:00:00Z",
    detail_template: "{subject.display_name} is busy",
    enabled: true,
    evidence_source: "telemetry.combined",
    group_id: "rule-1",
    id,
    name: "CPU at or above 90%",
    resolve_condition_expression: null,
    resolve_meta_condition: null,
    rule_kind: "metric",
    rule_version: 1,
    severity: "critical",
    sort_order: 0,
    system_seed_key: null,
    title_template: "Resource policy threshold reached",
    traffic_selector: null,
    trigger_condition_expression: "cpu.utilization_ratio >= 0.90",
    trigger_meta_condition: { kind: "sustained", seconds: 300 },
    updated_at: "2026-06-01T00:00:00Z",
    ...over,
  };
}

const backupCheck = record("check-2", {
  category: "backup",
  correlation_mode: "global",
  evidence_source: "backup.failure",
  name: "Backups",
  resolve_meta_condition: { kind: "elapsed_since_trigger", seconds: 86_400 },
  rule_kind: "occurrence",
  sort_order: 1,
  trigger_condition_expression: "evidence.status = execution_failed",
  trigger_meta_condition: {
    confirmations: 3,
    kind: "count",
    within_seconds: 3_600,
  },
});
const rule: FleetAlertPolicyRecord = {
  active_critical_count: 1,
  active_info_count: 0,
  active_warning_count: 0,
  created_at: "2026-06-01T00:00:00Z",
  created_by: null,
  enabled: true,
  enabled_rule_count: 2,
  id: "rule-1",
  incomplete_vps_count: 0,
  last_evaluated_at: null,
  matched_vps_count: 12,
  name: "CPU limits",
  notes: null,
  rule_count: 2,
  rules: [record("check-1"), backupCheck],
  selector_expression: "tag:edge",
  updated_at: "2026-06-01T00:00:00Z",
  updated_by: null,
};

/* One line in the list ----------------------------------------------------------- */

test("a rule is one line in the list, however many checks it has", () => {
  const watches = (...checks: Array<Partial<PolicyRuleRecord>>) =>
    ruleWatches({
      ...rule,
      rules: checks.map((over, index) => record(`check-${index}`, over)),
    });
  expect(watches({})).toBe("CPU use is at least 90% for 5 min");
  // The rules that come with a new control plane.
  expect(
    watches(
      {
        severity: "warning",
        trigger_condition_expression:
          "memory.available_ratio <= 0.20 && memory.available_ratio > 0.10",
      },
      { trigger_condition_expression: "memory.available_ratio <= 0.10" },
    ),
  ).toBe("Free memory: 10% to 20% warning, at most 10% critical");
  const state = (evidence_source: string, trigger_condition_expression: string) =>
    ({ evidence_source, rule_kind: "state", trigger_condition_expression }) as const;
  expect(
    watches(
      state("agent.status", "evidence.status = never"),
      state("agent.status", "evidence.status = offline"),
      state("tunnel.adapter", "evidence.adapter.success = false"),
      { ...backupCheck },
    ),
  ).toBe("Connection, tunnels and backups (4 checks)");
  // Written as text, a condition still belongs somewhere.
  expect(
    watches(
      { trigger_condition_expression: "traffic.cycle.rx > 2 * traffic.cycle.tx" },
      { trigger_condition_expression: "cpu.load_1 > 2 || disk.available_ratio < 0.1" },
    ),
  ).toBe("Traffic and resources (2 checks)");
  expect(watches({}, { enabled: false })).toBe(
    "CPU use is at least 90% for 5 min",
  );
  expect(watches({ enabled: false })).toBe("Its check is off");
  expect(watches({ enabled: false }, { enabled: false })).toBe(
    "All checks are off",
  );
});

/* The request ------------------------------------------------------------------ */

test("opening a rule and saving it sends exactly what is stored", () => {
  const request = previewRequest(draftFromRule(rule));
  expect(request).toEqual({
    enabled: true,
    id: "rule-1",
    name: "CPU limits",
    notes: null,
    rules: [
      {
        category: "resource",
        correlation_mode: "natural_key",
        detail_template: "{subject.display_name} is busy",
        enabled: true,
        evidence_source: "telemetry.combined",
        id: "check-1",
        name: "CPU at or above 90%",
        resolve_condition_expression: null,
        resolve_meta_condition: null,
        rule_kind: "metric",
        severity: "critical",
        title_template: "Resource policy threshold reached",
        traffic_selector: null,
        trigger_condition_expression: "cpu.utilization_ratio >= 0.90",
        trigger_meta_condition: { kind: "sustained", seconds: 300 },
      },
      {
        category: "backup",
        correlation_mode: "global",
        detail_template: "{subject.display_name} is busy",
        enabled: true,
        evidence_source: "backup.failure",
        id: "check-2",
        name: "Backups",
        resolve_condition_expression: null,
        resolve_meta_condition: {
          kind: "elapsed_since_trigger",
          seconds: 86_400,
        },
        rule_kind: "occurrence",
        severity: "critical",
        title_template: "Resource policy threshold reached",
        traffic_selector: null,
        trigger_condition_expression: "evidence.status = execution_failed",
        trigger_meta_condition: {
          confirmations: 3,
          kind: "count",
          within_seconds: 3_600,
        },
      },
    ],
    selector_expression: "tag:edge",
  });
  expect([...checksThatEnd(rule, request)]).toEqual([]);
  expect(saveRequest(request, "hash")).toEqual({
    ...request,
    confirmed: true,
    preview_hash: "hash",
  });
});

test("the hidden count setting always follows the visible choices", () => {
  const backup = newCheck("backup");
  const mode = (check: typeof backup) =>
    previewRequest(newRuleDraft([check])).rules[0].correlation_mode;
  const times = { kind: "times", times: 3, within: 600 } as const;
  expect(mode(backup)).toBe("natural_key");
  expect(mode({ ...backup, hold: times })).toBe("subject");
  expect(mode({ ...backup, countAcross: "all", hold: times })).toBe("global");
  // "Right away" can be saved with this mode only, whatever was chosen before.
  expect(mode({ ...backup, countAcross: "all", hold: { kind: "now" } })).toBe(
    "natural_key",
  );
  expect(mode({ ...newCheck("job"), hold: times })).toBe("global");
  expect(mode({ ...newCheck("cpu"), hold: times })).toBe("natural_key");
});

test("every measure starts as a rule that can be saved", () => {
  for (const { id } of MEASURES) {
    const draft = newRuleDraft([newCheck(id)], "New rule");
    expect(ruleProblems(draft, new Set()), id).toEqual({ checks: {} });
    expect(checkWords(draft.checks[0]).whenText, id).toBeNull();
  }
});

test("the starting points open and close on their own conditions", () => {
  const request = (id: string) =>
    previewRequest(
      newRuleDraft([STARTERS.find((starter) => starter.id === id)!.check()]),
    ).rules[0];
  expect(request("cpu")).toMatchObject({
    evidence_source: "telemetry.combined",
    resolve_condition_expression: "cpu.utilization_ratio < 0.75",
    resolve_meta_condition: { kind: "sustained", seconds: 120 },
    severity: "warning",
    trigger_condition_expression: "cpu.utilization_ratio >= 0.9",
    trigger_meta_condition: { kind: "sustained", seconds: 300 },
  });
  expect(request("offline")).toMatchObject({
    evidence_source: "agent.status",
    resolve_condition_expression: "evidence.status = online",
    resolve_meta_condition: { kind: "sustained", seconds: 60 },
    severity: "critical",
    trigger_condition_expression: "evidence.status = offline",
    trigger_meta_condition: { kind: "sustained", seconds: 120 },
  });
  expect(request("job")).toMatchObject({
    correlation_mode: "natural_key",
    evidence_source: "job.terminal",
    resolve_condition_expression: null,
    resolve_meta_condition: { kind: "elapsed_since_trigger", seconds: 604_800 },
    severity: "critical",
    trigger_condition_expression:
      "evidence.status in [failed, agent_timeout, control_timeout]",
    trigger_meta_condition: null,
  });
  expect(new Set(STARTERS.map(({ id }) => id)).size).toBe(STARTERS.length);
});

test("changing what is measured keeps the words a person wrote", () => {
  const plain = withMeasure(newCheck("cpu"), "memory");
  expect(plain).toMatchObject({
    name: "Low memory",
    severity: "critical",
    title: "Low memory",
    when: "memory.available_ratio <= 0.1",
  });
  const written = withMeasure(
    { ...newCheck("cpu"), id: "check-1", severity: "info", title: "Busy" },
    "backup",
  );
  expect(written).toMatchObject({
    category: "backup",
    clear: "",
    closeAfter: 604_800,
    id: "check-1",
    kind: "occurrence",
    name: "Backup failed",
    severity: "info",
    title: "Busy",
  });
});

test("a copy has no identity, is off and gets a free name", () => {
  const copy = duplicateDraft(rule, new Set(["CPU limits", "CPU limits copy"]));
  expect(copy).toMatchObject({ enabled: false, id: null, name: "CPU limits copy 2" });
  const request = previewRequest(copy);
  expect(request.id).toBeUndefined();
  expect(request.rules.map(({ id }) => id)).toEqual([undefined, undefined]);
  expect(freeName("x".repeat(200), new Set()).length).toBeLessThanOrEqual(128);
});

/* Problems ---------------------------------------------------------------------- */

test("problems are found before anything is sent", () => {
  const valid: RuleDraft = newRuleDraft([newCheck("cpu")], "CPU");
  const key = valid.checks[0].key;
  const problem = (over: Partial<RuleDraft["checks"][number]>) =>
    ruleProblems({ ...valid, checks: [{ ...valid.checks[0], ...over }] }, new Set())
      .checks[key];
  expect(hasProblems(ruleProblems(valid, new Set()))).toBe(false);
  // Without an id the control plane would replace the rule with this name.
  expect(ruleProblems(valid, new Set(["CPU"])).name).toBe(
    "Another rule already has this name",
  );
  expect(ruleProblems({ ...valid, name: "CPU (edge)" }, new Set()).name).toBe(
    "Use letters, digits, spaces and . _ - : %",
  );
  expect(ruleProblems({ ...valid, servers: "" }, new Set()).servers).toBe(
    "Choose the servers this rule covers",
  );
  expect(ruleProblems({ ...valid, servers: "tag:" }, new Set()).servers).toBeTruthy();
  expect(problem({ hold: { kind: "for", seconds: null } })?.hold).toBeTruthy();
  expect(problem({ hold: { kind: "for", seconds: 2_592_001 } })?.hold).toBeTruthy();
  expect(
    problem({ hold: { kind: "times", times: 1_001, within: 60 } })?.hold,
  ).toBeTruthy();
  const limit = (value: string) =>
    problem(
      withCondition(
        valid.checks[0],
        "when",
        { compare: "at_least", measure: "cpu", unit: null, value },
        null,
      ),
    )?.when;
  expect(limit("150")).toBe("Enter a percentage up to 100");
  // Clearing the field keeps the choices and says what is missing.
  expect(limit("")).toBe("Enter a number");
  // Only the control plane can judge a calculated condition.
  expect(problem(withText(valid.checks[0], "when", "cpu.load_1 / 4 > 2"))).toBeUndefined();
  expect(problem(withText(valid.checks[0], "when", " "))?.when).toBe(
    "Say when this should raise an alert",
  );
  expect(problem({ choices: { clear: null, when: null }, clear: "" })?.clear).toBe(
    "Say when the alert ends",
  );
  expect(problem({ interfaces: "eth0" })?.interfaces).toBeTruthy();
  const traffic = { when: "traffic.cycle_percent >= 80" };
  expect(
    problem({ ...traffic, interfaces: "eth0+tx" })?.interfaces,
  ).toBeUndefined();
  // "Only these" was chosen, but not a single one.
  expect(problem({ ...traffic, interfaces: "," })?.interfaces).toBe(
    "Choose 1 to 16 interfaces by their exact names",
  );
  expect(problem({ title: "{evidence.backup_request_id}" })?.title).toBe(
    "{evidence.backup_request_id} is not available here",
  );
  expect(problem({ title: "50% {" })?.title).toBeTruthy();
  expect(problem({ detail: "" })?.detail).toBeTruthy();
});

test("a rule about jobs has to cover all servers", () => {
  const draft = { ...newRuleDraft([newCheck("job")], "Jobs"), servers: "tag:edge" };
  expect(ruleProblems(draft, new Set()).servers).toContain("all servers");
  expect(ruleProblems({ ...draft, servers: "*" }, new Set()).servers).toBeUndefined();
  // A check that is off does not matter.
  expect(
    ruleProblems(
      { ...draft, checks: draft.checks.map((check) => ({ ...check, enabled: false })) },
      new Set(),
    ).servers,
  ).toBeUndefined();
});

test("a message offers only values that will exist", () => {
  expect(acceptedValues(newCheck("cpu"))).toContain("subject.display_name");
  expect(acceptedValues(newCheck("job"))).not.toContain("subject.display_name");
  expect(acceptedValues(newCheck("job"))).toContain("evidence.job_id");
  const counted = {
    ...newCheck("backup"),
    countAcross: "all",
    hold: { kind: "times", times: 3, within: 60 },
  } as const;
  expect(acceptedValues(counted)).not.toContain("subject.display_name");
  expect(acceptedValues(counted)).not.toContain("evidence.client_id");
});

test("only values the condition needs are offered for a message", () => {
  const offered = offeredValues(newCheck("cpu")).map(({ text }) => text);
  expect(offered).toContain("{evidence.cpu.utilization_ratio}");
  // A server without a quota would never raise an alert with this in its text.
  expect(offered).not.toContain("{evidence.traffic.quota.total}");
  for (const { id } of MEASURES) {
    const check = newCheck(id);
    const accepted = acceptedValues(check);
    for (const { label, text } of offeredValues(check)) {
      expect(accepted, `${id}: ${label}`).toContain(text.slice(1, -1));
      expect(label, text).toBeTruthy();
    }
  }
});

test("all servers of a rule includes what belongs to no server", () => {
  // The picker writes "id:*", which jobs do not match; "*" covers everything.
  expect(ruleSelector(ALL_SERVERS)).toBe("*");
  expect(ruleSelector("tag:edge")).toBe("tag:edge");
  const jobs = newRuleDraft([newCheck("job")], "Failed jobs");
  expect(ruleProblems(jobs, new Set()).servers).toBeUndefined();
  expect(
    ruleProblems({ ...jobs, servers: ALL_SERVERS }, new Set()).servers,
  ).toMatch(/^Jobs do not belong to one server/);
  for (const selector_expression of ["*", ALL_SERVERS]) {
    expect(ruleServers({ ...rule, selector_expression })).toMatch(/^All /);
  }
});

test("a rule can be tried out before it has a name", () => {
  const [check] = newRuleDraft([newCheck("cpu")]).checks;
  const nameless = newRuleDraft([{ ...check, name: "" }]);
  const problems = ruleProblems(nameless, new Set());
  expect(hasProblems(problems)).toBe(true);
  expect(hasProblems(trialProblems(problems))).toBe(false);
  const wrong = ruleProblems(
    { ...nameless, servers: "tag:edge &&" },
    new Set(),
  );
  expect(trialProblems(wrong)).toMatchObject({ servers: expect.any(String) });
  const limitless = ruleProblems(
    newRuleDraft([{ ...check, hold: { kind: "for", seconds: 0 }, name: "" }]),
    new Set(),
  );
  expect(trialProblems(limitless).checks[check.key]).toEqual({
    hold: expect.any(String),
  });
});

test("mistakes in a written condition are explained before it is sent", () => {
  expect(textProblem("agent.status", "evidence.status == offline")).toBeNull();
  expect(textProblem("telemetry.combined", "cpu.load_1 / 4 > 2")).toBeNull();
  expect(textProblem("job.terminal", "evidence.target_count > 3 && failed")).toBe(
    "Compare a value, for example evidence.status = …",
  );
  expect(textProblem("agent.status", "evidence.reason = x")).toBe(
    "evidence.reason is not known here. Use evidence.status",
  );
  expect(textProblem("agent.status", "evidence.status = (")).toBeTruthy();
});

/* Choices and text ------------------------------------------------------------------- */

test("a condition keeps its stored text while its choices mean the same", () => {
  const [check] = draftFromRule(rule).checks;
  const stored = check.when;
  const at = (value: string) =>
    withCondition(
      check,
      "when",
      { compare: "at_least", measure: "cpu", unit: null, value },
      stored,
    );
  expect(at("80").when).toBe("cpu.utilization_ratio >= 0.8");
  // 0.90 stays 0.90: another text would close the open alerts of this check.
  expect(at("90").when).toBe("cpu.utilization_ratio >= 0.90");
  const written = withText(check, "when", "cpu.load_1 > 4 || cpu.load_saturation > 1");
  expect(written.choices.when).toBeNull();
  expect(choicesFor(written, "when")).toMatchObject({ same: false });
  expect(choicesFor(withText(check, "when", stored), "when")).toEqual({
    choice: check.choices.when,
    same: true,
    text: stored,
  });
});

test("an alert can end on a condition of its own", () => {
  const cpu = newCheck("cpu");
  const until = withOwnEnd(cpu, false);
  expect(until).toMatchObject({ clear: "", endsOwn: false });
  expect(previewRequest(newRuleDraft([until])).rules[0].resolve_condition_expression).toBeNull();
  expect(withOwnEnd(until, true).clear).toBe("cpu.utilization_ratio < 0.75");
  // Measures without a usual calmer limit end below the limit itself.
  expect(withOwnEnd(newCheck("traffic_total"), true).clear).toBe(
    "traffic.cycle.total < 500GB",
  );
  // Nothing to choose from, so it has to be written.
  expect(withOwnEnd(newCheck("tunnel_check"), true)).toMatchObject({
    choices: { clear: null },
    clear: "",
    endsOwn: true,
  });
});

/* Switching back and forth ------------------------------------------------------------ */

const cpuAt = (check: CheckDraft, part: "clear" | "when", value: string) =>
  withCondition(
    check,
    part,
    {
      compare: part === "when" ? "at_least" : "below",
      measure: "cpu",
      unit: null,
      value,
    },
    null,
  );

test("an end of its own comes back after the alert ended by itself", () => {
  const own = cpuAt(newCheck("cpu"), "clear", "40");
  const back = withOwnEnd(withOwnEnd(own, false), true);
  expect(back).toMatchObject({
    choices: own.choices,
    clear: "cpu.utilization_ratio < 0.4",
    endsOwn: true,
  });
  // The same for one that was written.
  const written = withText(own, "clear", "cpu.load_1 < 2 && cpu.load_saturation < 1");
  expect(withOwnEnd(withOwnEnd(written, false), true)).toMatchObject({
    choices: { clear: null },
    clear: "cpu.load_1 < 2 && cpu.load_saturation < 1",
  });
});

test("each kind of wait keeps its numbers", () => {
  const long = { ...newCheck("cpu"), hold: { kind: "for", seconds: 1_500 } } as const;
  const atOnce = withWait(long, "hold", "now");
  expect(atOnce.hold).toEqual({ kind: "now" });
  expect(withWait(atOnce, "hold", "for").hold).toEqual(long.hold);
  // Not set before, so the time that was set is taken over.
  const times = withWait(long, "hold", "times");
  expect(times.hold).toEqual({ kind: "times", times: 3, within: 1_500 });
  const five = {
    ...times,
    hold: { kind: "times", times: 5, within: 7_200 },
  } as const;
  const round = withWait(withWait(five, "hold", "for"), "hold", "times");
  expect(round.hold).toEqual(five.hold);
  // The two waits of a check have nothing to do with each other.
  expect(withWait(atOnce, "clearHold", "now").clearHold).toEqual({ kind: "now" });
  expect(withWait(withWait(atOnce, "clearHold", "now"), "clearHold", "for").clearHold).toEqual(
    long.clearHold,
  );
});

test("going back to what a check watched brings its settings back", () => {
  const first = {
    ...cpuAt(newCheck("cpu"), "when", "97"),
    hold: { kind: "for", seconds: 900 },
    id: "check-1",
    severity: "critical",
  } as const;
  const disk = withMeasure(first, "disk");
  // Time and severity mean the same for a disk, 97% used does not.
  expect(disk).toMatchObject({
    hold: first.hold,
    id: "check-1",
    severity: "critical",
    when: "disk.available_ratio <= 0.1",
  });
  const back = withMeasure(withMeasure(disk, "backup"), "cpu");
  expect(back).toMatchObject({
    choices: first.choices,
    hold: first.hold,
    id: "check-1",
    title: "High CPU use",
    when: "cpu.utilization_ratio >= 0.97",
  });
  // Changes made in between stay with what they were made for.
  const memory = withCondition(
    withMeasure(back, "memory"),
    "when",
    { compare: "at_most", measure: "memory", unit: null, value: "3" },
    null,
  );
  expect(withMeasure(withMeasure(memory, "cpu"), "memory").when).toBe(
    "memory.available_ratio <= 0.03",
  );
  expect(withMeasure(memory, "memory")).toBe(memory);
});

test("a limit that means the same is taken along", () => {
  const inbound = {
    ...withCondition(
      newCheck("traffic_in"),
      "when",
      { compare: "above", measure: "traffic_in", unit: "TB", value: "2" },
      null,
    ),
    interfaces: "eth0",
  };
  expect(withMeasure(inbound, "traffic_total")).toMatchObject({
    interfaces: "eth0",
    when: "traffic.cycle.total > 2TB",
  });
  // Memory and disk are both about what is left.
  const memory = withOwnEnd(
    withCondition(
      newCheck("memory"),
      "when",
      { compare: "at_most", measure: "memory", unit: null, value: "4" },
      null,
    ),
    false,
  );
  expect(withMeasure(memory, "disk")).toMatchObject({
    clear: "",
    endsOwn: false,
    when: "disk.available_ratio <= 0.04",
  });
  // Load and load per core are not on one scale, and interfaces are for traffic.
  const load = withCondition(
    newCheck("load"),
    "when",
    { compare: "at_least", measure: "load", unit: null, value: "32" },
    null,
  );
  expect(withMeasure(load, "load_per_core").when).toBe("cpu.load_saturation >= 1");
  expect(withMeasure(inbound, "cpu").interfaces).toBe("");
});

test("a text that says more than choices comes back after a look at the choices", () => {
  const own = cpuAt(newCheck("cpu"), "when", "85");
  const text = "cpu.utilization_ratio >= 0.85 || cpu.load_saturation > 2";
  const written = withText(asText(own, "when"), "when", text);
  const choices = asChoices(written, "when");
  // The choices made before, not some standard ones.
  expect(choices).toMatchObject({
    choices: { when: own.choices.when },
    when: "cpu.utilization_ratio >= 0.85",
  });
  expect(asText(choices, "when").when).toBe(text);
  // Once the choices are changed, the text says what they say.
  expect(asText(cpuAt(choices, "when", "60"), "when").when).toBe(
    "cpu.utilization_ratio >= 0.6",
  );
});

test("a stored text that choices cannot say has a way to choices and back", () => {
  const [, check] = draftFromRule({
    ...rule,
    rules: [
      rule.rules[0],
      record("check-2", { trigger_condition_expression: "cpu.load_1 > 4 || cpu.load_1 < 0.01" }),
    ],
  }).checks;
  expect(check.choices.when).toBeNull();
  const choices = asChoices(check, "when");
  expect(choices.choices.when).toMatchObject({ measure: "cpu" });
  expect(asText(choices, "when").when).toBe("cpu.load_1 > 4 || cpu.load_1 < 0.01");
});

test("other data for a written condition keeps it written, and each its own text", () => {
  const written = withText(newCheck("cpu"), "when", "cpu.load_1 > 4 || cpu.load_1 < 0.01");
  const connection = withSource(written, "agent.status");
  expect(connection).toMatchObject({
    choices: { when: null },
    source: "agent.status",
    when: "evidence.status = offline",
  });
  const edited = withText(connection, "when", "evidence.status in [offline, stale]");
  const back = withSource(edited, "telemetry.combined");
  expect(back).toMatchObject({ choices: { when: null }, when: written.when });
  expect(withSource(back, "agent.status").when).toBe(edited.when);
});

test("a range keeps its second number while one limit is enough", () => {
  const range = {
    compare: "between",
    from: "70",
    fromIncluded: true,
    measure: "cpu",
    to: "85",
    toIncluded: true,
    unit: null,
  } as const;
  const limit = withCompare(range, "above");
  expect(limit).toMatchObject({ compare: "above", value: "70" });
  expect(withCompare(withCompare(limit, "at_least"), "between")).toEqual({
    ...range,
    toIncluded: false,
  });
  // What was not set before is the end of the scale.
  const free = { compare: "at_most", measure: "disk", unit: null, value: "10" } as const;
  expect(withCompare(free, "between")).toMatchObject({ from: "0", to: "10" });
});

test("switches are never sent", () => {
  const check = withMeasure(withWait(withOwnEnd(newCheck("cpu"), false), "hold", "now"), "disk");
  const plain = withMeasure(newCheck("cpu"), "disk");
  expect(Object.keys(previewRequest(newRuleDraft([check])).rules[0])).toEqual(
    Object.keys(previewRequest(newRuleDraft([plain])).rules[0]),
  );
});

test("start and end conditions that meet are pointed out", () => {
  const cpu = newCheck("cpu");
  const when = (value: string) =>
    withCondition(
      cpu,
      "when",
      { compare: "at_least", measure: "cpu", unit: null, value },
      null,
    );
  expect(overlapWords(when("90"))).toBeNull();
  expect(overlapWords(when("75"))).toBeNull();
  expect(overlapWords(when("70"))).toBe("CPU use is at least 70% and below 75%");
  expect(overlapWords(when(""))).toBeNull();
  expect(overlapWords(withOwnEnd(when("70"), false))).toBeNull();
  const offline = newCheck("connection");
  expect(overlapWords(offline)).toBeNull();
  expect(
    overlapWords(
      withCondition(
        offline,
        "clear",
        { is: true, measure: "connection", states: ["online", "offline"] },
        null,
      ),
    ),
  ).toBe("Server is offline");
});

test("problems found by the control plane go to the right check", () => {
  const request = previewRequest(draftFromRule(rule));
  const preview = {
    category: "resource",
    false_count: 12,
    incomplete_count: 0,
    preview_mode: "current",
    resolve_condition_expression: null,
    resolve_meta_condition: null,
    rule_name: "CPU at or above 90%",
    severity: "critical",
    trigger_condition_expression: "cpu.utilization_ratio >= 0.90",
    trigger_meta_condition: null,
    true_count: 0,
  };
  const problems = previewProblems(request, {
    incomplete_vps_count: 0,
    invalid_rule_count: 1,
    matched_vps: [],
    matched_vps_count: 12,
    preview_hash: "hash",
    rule_previews: [preview],
    validation_errors: ["fleet_alert_policy_condition_invalid: unexpected end"],
  });
  expect([...problems]).toEqual([
    [1, "fleet_alert_policy_condition_invalid: unexpected end"],
  ]);
  expect(alertProblemText(problems.get(1) as string)).toBe(
    "This condition cannot be used: unexpected end",
  );
  expect(alertProblemText("some_new_code")).toBe("some new code");
});

/* What a change sets off -------------------------------------------------------------- */

test("alerts to expect are counted only for checks that start over", () => {
  const response = (counts: number[]) => ({
    incomplete_vps_count: 0,
    invalid_rule_count: 0,
    matched_vps: [],
    matched_vps_count: 12,
    preview_hash: "hash",
    rule_previews: counts.map((true_count) => ({ true_count }) as never),
    validation_errors: [],
  });
  const draft = draftFromRule(rule);
  const coming = (next: RuleDraft, counts: number[], base: typeof rule | null = rule) =>
    comingAlerts(base, previewRequest(next), response(counts));
  // Nothing that matters changed: alerts that are open already are not new.
  expect(coming({ ...draft, name: "Other" }, [4, 0])).toEqual({ count: 0, immediate: true });
  expect(coming({ ...draft, servers: "*" }, [4, 0])).toEqual({ count: 4, immediate: false });
  expect(coming({ ...draft, enabled: false }, [4, 0]).count).toBe(0);
  const disk = { ...newCheck("disk"), hold: { kind: "now" } } as const;
  expect(coming({ ...draft, checks: [...draft.checks, disk] }, [4, 0, 2])).toEqual({
    count: 2,
    immediate: true,
  });
  expect(coming(newRuleDraft([newCheck("cpu")]), [3], null)).toEqual({
    count: 3,
    immediate: false,
  });
  expect(coming(newRuleDraft([{ ...newCheck("cpu"), enabled: false }]), [3], null).count).toBe(0);
});

test("only changes that matter close open alerts", () => {
  const ends = (change: (draft: RuleDraft) => RuleDraft) => [
    ...checksThatEnd(rule, previewRequest(change(draftFromRule(rule)))),
  ];
  const check = (over: Partial<RuleDraft["checks"][number]>) =>
    ends((draft) => ({
      ...draft,
      checks: [{ ...draft.checks[0], ...over }, draft.checks[1]],
    }));
  expect(ends((draft) => ({ ...draft, name: "Other", notes: "x" }))).toEqual([]);
  expect(ends((draft) => ({ ...draft, checks: [...draft.checks].reverse() }))).toEqual(
    [],
  );
  expect(ends((draft) => ({ ...draft, checks: [...draft.checks, newCheck("disk")] }))).toEqual(
    [],
  );
  expect(ends((draft) => ({ ...draft, enabled: false }))).toEqual([
    "check-1",
    "check-2",
  ]);
  expect(ends((draft) => ({ ...draft, servers: "tag:eu" }))).toEqual([
    "check-1",
    "check-2",
  ]);
  expect(ends((draft) => ({ ...draft, checks: draft.checks.slice(1) }))).toEqual([
    "check-1",
  ]);
  for (const over of [
    { severity: "warning" },
    { title: "CPU" },
    { name: "CPU" },
    { enabled: false },
    { hold: { kind: "for", seconds: 301 } },
    { when: "cpu.utilization_ratio >= 0.9" },
  ] as const) {
    expect(check(over), JSON.stringify(over)).toEqual(["check-1"]);
  }
});

const openAlert = {
  category: "resource",
  client_id: "edge-1",
  evidence: {
    policy: { id: "rule-1", name: "CPU limits" },
    policy_rule: { id: "check-1", name: "CPU at or above 90%" },
  },
  id: "policy-alert:1",
  lifecycle: {
    last_confirmed_at: "2026-06-02T10:00:00Z",
    resolution_actor_id: null,
    resolution_note: null,
    resolution_reason: null,
    resolved_at: null,
    state: "persisting",
    trigger_generation: 1,
    triggered_at: "2026-06-02T10:00:00Z",
  },
  operator_state: "muted",
  record_kind: "condition",
  severity: "critical",
} as unknown as FleetAlertRecord;

function webhook(name: string, expression: string, enabled = true) {
  return { enabled, expression, id: name, name } as WebhookRuleRecord;
}
function schedule(name: string, event_expression: string, enabled = true) {
  return {
    deleted_at: null,
    enabled,
    event_expression,
    id: name,
    name,
    trigger_kind: "event",
  } as ScheduleRecord;
}

test("the consequences name the alerts, webhooks and schedules", () => {
  const impact = ruleImpact({
    alerts: [openAlert, { ...openAlert, evidence: {}, id: "policy-alert:2" }],
    checkIds: new Set(["check-1"]),
    reason: "policy_disabled",
    rule,
    schedules: [
      schedule("recovers", "alert.resolved && alert.resolution_reason = condition_recovered"),
      schedule("any end", "alert.resolved && alert.category:resource"),
      schedule("off", "alert.resolved", false),
    ],
    servers: new Map(),
    webhooks: [
      webhook("all", "alert.triggered || alert.resolved"),
      webhook("starts", "alert.triggered"),
      webhook("off", "alert.resolved", false),
    ],
  });
  // Muted alerts close too, and that is sent.
  expect(impact.ends.map(({ id }) => id)).toEqual(["policy-alert:1"]);
  expect(impact.webhooks.map(({ name }) => name)).toEqual(["all"]);
  expect(impact.schedules.map(({ name }) => name)).toEqual(["any end"]);
});

test("a rule says who is told about it", () => {
  const listeners = listenersOf(rule, rule.rules, [
    webhook("all", "alert.triggered || alert.resolved"),
    webhook("starts", "alert.triggered && alert.severity:critical"),
    webhook("edge", "alert.triggered && tag:edge"),
    webhook("warnings", "alert.triggered && alert.severity:warning"),
    webhook("off", "alert.resolved", false),
  ]);
  expect(listeners.map((listener) => [listener.webhook.name, listenerWords(listener)])).toEqual([
    ["all", "when it starts and clears"],
    ["starts", "when it starts"],
    ["edge", "when it starts, for some servers"],
    ["off", "when it clears, but it is off"],
  ]);
  expect(
    schedulesOf(rule, rule.rules, [
      schedule("limit", "alert.triggered && alert.category:resource"),
      schedule("traffic", "alert.triggered && alert.category:traffic"),
    ]).map(({ name }) => name),
  ).toEqual(["limit"]);
});
