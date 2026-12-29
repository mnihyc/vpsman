import { expect, test } from "@playwright/test";
import {
  checkEventFacts,
  eventMatch,
  type AlertEventFacts,
} from "../src/panels/alerts/eventMatch";
import {
  defaultWebhookFilter,
  readWebhookFilter,
  webhookFilterText,
  writeWebhookFilter,
  type AlertFilter,
  type WebhookFilter,
} from "../src/panels/alerts/webhookFilter";
import { serverWords, webhookWords } from "../src/panels/alerts/webhookWords";
import { parseSearchExpression } from "../src/searchExpression";
import type { AgentView } from "../src/types";

const alerts = defaultWebhookFilter("alerts") as AlertFilter;
const names = {
  check: () => "Agent offline",
  rule: (id: string) => (id === "gone" ? null : "CPU limits"),
  schedule: () => "Nightly backup",
  server: (id: string) => (id === "lab-1" ? "Lab 1" : id),
};

/* Choices and expression ------------------------------------------------------- */

const READABLE: ReadonlyArray<readonly [string, WebhookFilter, string]> = [
  [
    "alert.triggered",
    { ...alerts, clears: false },
    "Alert starts",
  ],
  [
    "alert.triggered || alert.resolved",
    alerts,
    "Alert starts or clears",
  ],
  [
    "alert.severity:critical",
    { ...alerts, severities: ["critical"] },
    "Alert starts or clears, critical",
  ],
  [
    "alert.triggered && alert.category:resource",
    { ...alerts, categories: ["resource"], clears: false },
    "Alert starts, Resources",
  ],
  [
    '(alert.triggered||alert.resolved) && alert.severity in [critical, warning] && policy.id = "5d1c"',
    {
      ...alerts,
      rule: { id: "5d1c", kind: "rule" },
      severities: ["critical", "warning"],
    },
    "Alert starts or clears, critical or warning, rule CPU limits",
  ],
  [
    "alert.resolved && policy_rule.id = gone && (tag:edge || tag:eu) && !id:lab-1",
    {
      ...alerts,
      rule: { id: "gone", kind: "check" },
      servers: "(tag:edge || tag:eu) && !id:lab-1",
      starts: false,
    },
    "Alert clears, check Agent offline, servers with the tag edge or eu without Lab 1",
  ],
  [
    "alert.triggered && (tag:edge || tag:eu)",
    { ...alerts, clears: false, servers: "tag:edge || tag:eu" },
    "Alert starts, servers with the tag edge or eu",
  ],
  [
    'event.kind = "job.status" && (job.status:failed || job.status:agent_timeout)',
    {
      results: ["failed", "agent_timeout"],
      schedule: null,
      servers: "",
      topic: "jobs",
    },
    "Job ends: failed or timed out",
  ],
  [
    'event.kind = "job.status" && job.source_schedule_id = "7f"',
    { results: [], schedule: "7f", servers: "", topic: "jobs" },
    "Job ends, schedule Nightly backup",
  ],
  [
    "vps.status.become_offline || vps.status.become_online",
    { becomes: ["offline", "online"], servers: "", topic: "servers" },
    "Server goes offline or comes online",
  ],
  [
    "schedule.failed && schedule.id:7f",
    { events: ["failed"], schedule: "7f", servers: "", topic: "schedules" },
    "Scheduled run fails, schedule Nightly backup",
  ],
  [
    "interval.5min && tag:edge",
    { every: "5min", servers: "tag:edge", topic: "timer" },
    "Every 5 min, servers with the tag edge",
  ],
  [
    "interval.5min && id:*",
    { every: "5min", servers: "id:*", topic: "timer" },
    "Every 5 min, any server",
  ],
];

test("stored webhook conditions are offered as choices and kept as written", () => {
  for (const [text, filter, words] of READABLE) {
    const read = readWebhookFilter(text);
    expect(read, text).toEqual(filter);
    expect(webhookFilterText(read, text), text).toBe(text);
    expect(webhookWords(read, names), text).toBe(words);
    // Writing the choices and reading them again changes nothing.
    const written = writeWebhookFilter(read);
    expect(parseSearchExpression(written).error, written).toBeNull();
    expect(writeWebhookFilter(readWebhookFilter(written)), text).toBe(written);
  }
});

test("chosen servers are named in words, anything else stays an expression", () => {
  for (const [expression, words] of [
    ["", ""],
    ["id:*", "any server"],
    ["id:* && !id:lab-1", "any server without Lab 1"],
    ["tag:role:db", "servers with the tag role:db"],
    ["tag:edge && tag:eu", "servers with the tags edge and eu"],
    ["id:lab-1 || id:web-2", "server Lab 1 or web-2"],
    ["tag:edge || id:lab-1", "servers with the tag edge or server Lab 1"],
    ["id:a || id:b || id:c || id:d", "4 chosen servers"],
    ["tag:edge && !tag:eu", "servers tag:edge && !tag:eu"],
  ]) {
    expect(serverWords(expression, names.server), expression).toBe(words);
  }
});

test("a changed choice writes a new condition around the same servers", () => {
  const stored = "(tag:edge || tag:eu) && alert.triggered";
  const filter = readWebhookFilter(stored) as AlertFilter;
  expect(webhookFilterText({ ...filter, severities: ["critical"] }, stored)).toBe(
    "alert.triggered && alert.severity:critical && (tag:edge || tag:eu)",
  );
});

test("the order in which choices were ticked does not matter", () => {
  expect(
    writeWebhookFilter({
      ...alerts,
      categories: ["job", "backup"],
      severities: ["critical", "warning"],
    }),
  ).toBe(
    writeWebhookFilter({
      ...alerts,
      categories: ["backup", "job"],
      severities: ["warning", "critical"],
    }),
  );
});

test("conditions with another meaning stay an expression", () => {
  for (const text of [
    // Also matches the events of single servers and of schedules.
    "job.status:failed",
    "job.status.become_failed",
    "alert.triggered || job.created",
    "alert.triggered && job.status:failed",
    "alert.triggered && !alert.severity:info",
    "alert.triggered && alert.severity != info",
    "alert.triggered && (alert.severity:critical || tag:edge)",
    "alert.triggered && alert.severity:surprise",
    "alert.triggered && alert.severity:critical && alert.severity:warning",
    'alert.triggered && policy.name = "CPU*"',
    'alert.triggered && policy.id = "a" && policy_rule.id = "b"',
    'alert.triggered && policy.id in ["a", "b"]',
    "alert.triggered # only the start",
    "interval.1min || interval.5min",
    "vps.status.become_stale",
    'policy.id = "a"',
    "tag:edge",
    "alert.triggered &&",
    "",
  ]) {
    expect(readWebhookFilter(text), text).toEqual({ text, topic: "custom" });
    expect(webhookFilterText(readWebhookFilter(text), text), text).toBe(
      text.trim(),
    );
    expect(webhookWords(readWebhookFilter(text), names)).toBeNull();
  }
});

/* Who gets told -------------------------------------------------------------------- */

const server = {
  display_name: "Edge 1",
  id: "edge-1",
  last_seen_at: null,
  status: "online",
  tags: ["edge", "country:de"],
} as unknown as AgentView;

const cpu: AlertEventFacts = checkEventFacts(
  { id: "rule-1", name: "CPU limits" },
  {
    category: "resource",
    correlation_mode: "natural_key",
    evidence_source: "telemetry.combined",
    id: "check-1",
    name: "CPU at or above 90%",
    rule_kind: "metric",
    severity: "critical",
  },
  "alert.triggered",
);
const job: AlertEventFacts = checkEventFacts(
  { id: "rule-2", name: "Jobs" },
  {
    category: "job",
    correlation_mode: "natural_key",
    evidence_source: "job.terminal",
    id: "check-2",
    name: "Job failed",
    rule_kind: "occurrence",
    severity: "critical",
  },
  "alert.triggered",
);

test("a webhook's condition is compared with the alert, not guessed", () => {
  for (const [expression, answer] of [
    ["alert.triggered", "yes"],
    ["alert.resolved", "no"],
    ["alert.triggered || alert.resolved", "yes"],
    ["alert.triggered && alert.severity:critical", "yes"],
    ["alert.triggered && alert.severity:warning", "no"],
    ["alert.triggered && !alert.severity:warning", "yes"],
    ["alert.triggered && alert.category in [resource, traffic]", "yes"],
    ['alert.triggered && policy.id = "rule-1"', "yes"],
    ['alert.triggered && policy.name = "CPU*"', "yes"],
    ['alert.triggered && policy_rule.id = "check-2"', "no"],
    ["alert.triggered && alert.record_kind = condition", "yes"],
    ["job.created", "no"],
    // Which server it will be is not known in advance.
    ["alert.triggered && tag:edge", "depends"],
    ["alert.triggered && !tag:edge", "depends"],
    ["alert.resolved && tag:edge", "no"],
    ["alert.triggered || tag:edge", "yes"],
    // Neither are the measured values.
    ["alert.triggered && evidence.cpu.utilization_ratio > 0.95", "depends"],
    ["alert.triggered &&", "no"],
  ] as const) {
    expect(eventMatch(expression, cpu), expression).toBe(answer);
  }
});

test("a known server settles what depended on it", () => {
  const known = { ...cpu, server };
  expect(eventMatch("alert.triggered && tag:edge", known)).toBe("yes");
  expect(eventMatch("alert.triggered && tag:lab", known)).toBe("no");
  expect(eventMatch("alert.triggered && country:de && id:edge-1", known)).toBe(
    "yes",
  );
});

test("alerts about jobs never reach a webhook that mentions servers", () => {
  expect(eventMatch("alert.triggered", job)).toBe("yes");
  for (const expression of [
    "alert.triggered && tag:edge",
    "alert.triggered && !tag:edge",
    "alert.triggered || tag:edge",
    "alert.triggered && *",
  ]) {
    expect(eventMatch(expression, job), expression).toBe("no");
  }
});

test("a known end settles conditions about how the alert ended", () => {
  const recovery =
    "alert.resolved && alert.resolution_reason = condition_recovered";
  const ends = { ...cpu, edge: "alert.resolved" } as const;
  expect(eventMatch(recovery, ends)).toBe("depends");
  expect(eventMatch(recovery, { ...ends, resolutionReason: "policy_changed" })).toBe(
    "no",
  );
  expect(
    eventMatch(recovery, { ...ends, resolutionReason: "condition_recovered" }),
  ).toBe("yes");
});
