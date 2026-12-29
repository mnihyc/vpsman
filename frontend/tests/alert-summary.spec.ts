import { expect, test } from "@playwright/test";
import {
  alertCause,
  alertCheckWords,
  alertDataSource,
  alertRule,
  alertSummary,
  alertText,
  alertValues,
} from "../src/panels/alerts/alertSummary";
import type { FleetAlertRecord, JsonValue } from "../src/types";

/** The shape the control plane stores with an alert. */
function alert({
  atStart,
  atEnd,
  check = {},
  source,
  ...rest
}: Partial<FleetAlertRecord> & {
  atEnd?: JsonValue;
  atStart?: JsonValue;
  check?: Record<string, JsonValue>;
  source: JsonValue;
}): FleetAlertRecord {
  return {
    category: "resource",
    client_id: "edge-1",
    detail: "text from the rule",
    escalation_level: 0,
    evidence: {
      policy: { id: "rule-1", name: "CPU limits" },
      policy_rule: {
        id: "check-1",
        name: "CPU at or above 90%",
        resolve_condition_expression: null,
        resolve_meta_condition: { kind: "immediate", window_seconds: 0 },
        rule_kind: "metric",
        rule_version: 1,
        system_seed_key: null,
        trigger_condition_expression: "cpu.utilization_ratio >= 0.90",
        trigger_meta_condition: { kind: "sustained", window_seconds: 300 },
        ...check,
      },
      source,
      ...(atStart ? { trigger_evidence_snapshot: { source: atStart } } : {}),
      ...(atEnd ? { resolution_evidence_snapshot: { source: atEnd } } : {}),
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
    muted_until_unix: null,
    observed_at: "2026-06-02T10:00:00Z",
    operator_state: "open",
    record_kind: "condition",
    severity: "critical",
    state_actor_id: null,
    state_reason: null,
    state_revision: 0,
    state_updated_at: null,
    status: "policy_condition",
    target_id: "edge-1",
    target_kind: "client",
    title: "Resource policy threshold reached",
    ...rest,
  };
}

const cpu = (ratio: number | null) => ({
  cpu: { load_1: 3.456, load_saturation: 0.8, utilization_ratio: ratio },
  disk: { available_ratio: 0.4 },
  memory: { available_ratio: 0.081 },
  traffic: { cycle: { total: 512_300_000_000 }, cycle_percent: 81.27, quota: {} },
});

test("a general title is replaced by the measured fact", () => {
  expect(alertSummary(alert({ source: cpu(0.9412) }))).toEqual({
    note: "limit 90%",
    title: "CPU use 94.1%",
  });
  expect(
    alertSummary(
      alert({
        check: {
          trigger_condition_expression:
            "memory.available_ratio <= 0.20 && memory.available_ratio > 0.10",
        },
        source: cpu(0.5),
      }),
    ),
  ).toEqual({ note: "above 10% and at most 20%", title: "Free memory 8.1%" });
  expect(
    alertSummary(
      alert({
        check: { trigger_condition_expression: "traffic.cycle.total >= 500GB" },
        source: cpu(0.5),
        title: "Traffic quota threshold reached",
      }),
    ),
  ).toEqual({ note: "limit 500 GB", title: "Traffic this period 512.3 GB" });
});

test("a condition with several numbers shows all of them", () => {
  expect(
    alertSummary(
      alert({
        check: {
          trigger_condition_expression:
            "cpu.utilization_ratio > 0.9 || cpu.load_1 > 3",
        },
        source: cpu(0.5),
      }),
    ),
  ).toEqual({ note: "", title: "CPU use 50%, CPU load 3.46" });
});

test("a missing value is never shown as zero", () => {
  expect(alertSummary(alert({ source: cpu(null) }))).toEqual({
    note: "",
    title: "CPU use is at least 90%",
  });
});

test("a title an operator wrote stays as written", () => {
  expect(
    alertSummary(alert({ source: cpu(0.94), title: "Database host is busy" })),
  ).toEqual({ note: "text from the rule", title: "Database host is busy" });
});

test("a text that only repeats the condition becomes the measured fact", () => {
  const mechanical = {
    ...alert({ source: cpu(0.94), title: "Database host is busy" }),
    detail: "edge-1 matched policy condition cpu.utilization_ratio >= 0.90",
  };
  expect(alertSummary(mechanical)).toEqual({
    note: "CPU use 94%, limit 90%",
    title: "Database host is busy",
  });
  expect(alertText(mechanical)).toBeNull();
  // Without stored data there is no fact, so the text is all there is.
  const bare = { ...mechanical, evidence: {} };
  expect(alertSummary(bare).note).toBe(mechanical.detail);
});

test("server, tunnel, job and backup problems name what happened", () => {
  const cases: Array<[JsonValue, string, string, string, string]> = [
    [{ status: "offline" }, "Agent is not online", "client", "Server offline", ""],
    [
      { status: "stale" },
      "Agent is not online",
      "client",
      "Server not responding",
      "",
    ],
    [
      { status: "never" },
      "Agent is not online",
      "client",
      "Server has never connected",
      "",
    ],
    [
      { status: "revoked" },
      "VPS access revoked",
      "client",
      "Server access revoked",
      "",
    ],
    [
      {
        adapter: { success: false },
        interface: "wg0",
        plan: { id: "plan-1", interface: "wg0", name: "fra-sfo" },
        reason: "adapter exited",
        status: "tunnel_adapter_failed",
      },
      "Tunnel adapter status failed",
      "tunnel",
      "Tunnel check failed",
      "fra-sfo: adapter exited",
    ],
    [
      {
        interface: "wg0",
        reason: "counters are not readable",
        status: "tunnel_traffic_degraded",
        traffic: { status: "missing" },
      },
      "Tunnel interface counters are degraded",
      "tunnel",
      "Tunnel traffic cannot be measured",
      "wg0: counters are not readable",
    ],
    [
      {
        command_type: "process_restart",
        job_id: "job-1",
        status: "agent_timeout",
        target_count: 12,
      },
      "Job requires operator attention",
      "job",
      "Restart process timed out",
      "12 servers",
    ],
    [
      {
        backup_request_id: "backup-1",
        paths: ["/etc", "/srv", "/home"],
        status: "execution_failed",
      },
      "Backup request failed",
      "backup_request",
      "Backup failed",
      "/etc and 2 more",
    ],
    [
      {
        command_type: "package_update_apply",
        hint: "The agent has no root access",
        job_id: "job-2",
        status: "skipped",
      },
      "Operation skipped because the agent lacks a required capability",
      "job_target",
      "Install OS updates skipped",
      "The agent has no root access",
    ],
  ];
  for (const [source, title, target_kind, expected, note] of cases) {
    expect(alertSummary(alert({ source, target_kind, title }))).toEqual({
      note,
      title: expected,
    });
  }
});

test("an alert that waits for the problem to stay away still names it", () => {
  const offline = alert({
    atStart: { status: "offline" },
    source: { status: "online" },
    title: "Agent is not online",
  });
  expect(alertSummary(offline)).toEqual({
    note: "online again",
    title: "Server offline",
  });
  const tunnel = {
    adapter: { success: false },
    interface: "gre1",
    reason: "gre1_not_found",
  };
  const title = "Tunnel adapter status failed";
  expect(alertSummary(alert({ source: tunnel, title })).note).toBe(
    "gre1: gre1 not found",
  );
  expect(
    alertSummary(
      alert({
        atStart: tunnel,
        source: { ...tunnel, adapter: { success: true }, reason: null },
        title,
      }),
    ),
  ).toEqual({ note: "gre1: works again", title: "Tunnel check failed" });
});

test("without stored data the alert keeps its own words", () => {
  expect(
    alertSummary({
      ...alert({ source: {} }),
      detail: "adapter exited",
      evidence: { interface: "tun0" },
      title: "Tunnel adapter status failed",
    }),
  ).toEqual({ note: "adapter exited", title: "Tunnel adapter status failed" });
});

test("the values at the start, now and at the end stay apart", () => {
  expect(
    alertValues(
      alert({ atEnd: cpu(0.42), atStart: cpu(0.92), source: cpu(0.94) }),
    ),
  ).toEqual([
    { atEnd: "42%", atStart: "92%", label: "CPU use", latest: "94%" },
  ]);
  expect(alertValues(alert({ source: { status: "offline" } }))).toEqual([]);
});

test("the reason is the rule as it was when the alert was confirmed", () => {
  const words = alertCheckWords(alert({ source: cpu(0.94) }));
  expect(words?.when).toBe("CPU use is at least 90% for 5 min");
  expect(words?.clears).toBe("Clears as soon as it is no longer true");
  expect(alertRule(alert({ source: cpu(0.94) }))).toEqual({
    checkId: "check-1",
    checkName: "CPU at or above 90%",
    expression: "cpu.utilization_ratio >= 0.90",
    ruleId: "rule-1",
    ruleName: "CPU limits",
  });
  const counted = alert({
    check: {
      resolve_meta_condition: {
        kind: "elapsed_since_trigger",
        window_seconds: 604_800,
      },
      rule_kind: "occurrence",
      trigger_condition_expression: "evidence.status = execution_failed",
      trigger_meta_condition: {
        confirmations: 3,
        kind: "count",
        window_seconds: 3_600,
      },
    },
    source: { backup_request_id: "b", status: "execution_failed" },
  });
  expect(alertCheckWords(counted)?.when).toBe(
    "Backup fails 3 times within 1 h on the same server",
  );
  expect(alertCheckWords({ ...counted, client_id: null })?.when).toBe(
    "Backup fails 3 times within 1 h in total",
  );
  expect(alertCheckWords(counted)?.clears).toBe("Closes by itself after 7 days");
});

test("the way to the cause follows what the alert is about", () => {
  const offline = alert({ source: { status: "offline" } });
  expect(alertCause(offline)).toEqual({ id: "edge-1", kind: "server" });
  expect(
    alertCause(
      alert({
        source: { plan: { id: "plan-1" }, traffic: { status: "x" } },
        target_id: "edge-1:wg0",
        target_kind: "tunnel",
      }),
    ),
  ).toEqual({ id: "plan-1", kind: "tunnel" });
  expect(
    alertCause(
      alert({ source: {}, target_id: "job-1:edge-1", target_kind: "job_target" }),
    ),
  ).toEqual({ id: "job-1", kind: "job" });
  expect(
    alertCause(
      alert({
        client_id: null,
        source: {},
        target_id: "global:job.terminal",
        target_kind: "policy_source",
      }),
    ),
  ).toBeNull();
  expect(alertDataSource(offline)).toBe("agent.status");
});
