import { expect, test } from "@playwright/test";
import { JOB_COMMAND_TYPES } from "../src/generated/protocolContracts";
import { jobKindOptions } from "../src/panels/alerts/jobKinds";
import {
  conditionProblem,
  conditionText,
  defaultClear,
  defaultCondition,
  readCondition,
  shiftDecimal,
  writeCondition,
  type Condition,
} from "../src/panels/alerts/condition";
import {
  measuredValue,
  MEASURES,
  type DataSource,
} from "../src/panels/alerts/measures";

/** Every check that ships with the control plane (migration 0013). */
const SHIPPED: ReadonlyArray<readonly [DataSource, string, Condition]> = [
  [
    "telemetry.combined",
    "traffic.cycle_percent >= 80",
    { compare: "at_least", measure: "traffic_quota", unit: null, value: "80" },
  ],
  [
    "telemetry.combined",
    "cpu.utilization_ratio >= 0.75 && cpu.utilization_ratio < 0.90",
    {
      compare: "between",
      from: "75",
      fromIncluded: true,
      measure: "cpu",
      to: "90",
      toIncluded: false,
      unit: null,
    },
  ],
  [
    "telemetry.combined",
    "cpu.utilization_ratio >= 0.90",
    { compare: "at_least", measure: "cpu", unit: null, value: "90" },
  ],
  [
    "telemetry.combined",
    "memory.available_ratio <= 0.20 && memory.available_ratio > 0.10",
    {
      compare: "between",
      from: "10",
      fromIncluded: false,
      measure: "memory",
      to: "20",
      toIncluded: true,
      unit: null,
    },
  ],
  [
    "telemetry.combined",
    "memory.available_ratio <= 0.10",
    { compare: "at_most", measure: "memory", unit: null, value: "10" },
  ],
  [
    "telemetry.combined",
    "disk.available_ratio <= 0.20 && disk.available_ratio > 0.10",
    {
      compare: "between",
      from: "10",
      fromIncluded: false,
      measure: "disk",
      to: "20",
      toIncluded: true,
      unit: null,
    },
  ],
  [
    "telemetry.combined",
    "disk.available_ratio <= 0.10",
    { compare: "at_most", measure: "disk", unit: null, value: "10" },
  ],
  [
    "agent.status",
    "evidence.status = never",
    { is: true, measure: "connection", states: ["never"] },
  ],
  [
    "agent.status",
    "evidence.status in [disconnected, stale]",
    { is: true, measure: "connection", states: ["disconnected", "stale"] },
  ],
  [
    "agent.status",
    "evidence.status = offline",
    { is: true, measure: "connection", states: ["offline"] },
  ],
  ["agent.access", "evidence.status = revoked", { measure: "access" }],
  [
    "tunnel.adapter",
    "evidence.adapter.success = false",
    { measure: "tunnel_check" },
  ],
  [
    "tunnel.traffic",
    "evidence.traffic.status != ok",
    { measure: "tunnel_traffic" },
  ],
  [
    "job.terminal",
    'evidence.status = partial_success && !(evidence.command_type in ["*backup*", "*restore*", "*agent_update*"])',
    {
      jobs: "except",
      measure: "job",
      names: ["*backup*", "*restore*", "*agent_update*"],
      results: ["partial_success"],
    },
  ],
  [
    "job.terminal",
    'evidence.status in [canceled, rejected, failed, agent_timeout, control_timeout] && !(evidence.command_type in ["*backup*", "*restore*", "*agent_update*"])',
    {
      jobs: "except",
      measure: "job",
      names: ["*backup*", "*restore*", "*agent_update*"],
      results: [
        "canceled",
        "rejected",
        "failed",
        "agent_timeout",
        "control_timeout",
      ],
    },
  ],
  [
    "job.terminal",
    'evidence.status = partial_success && evidence.command_type in ["*backup*", "*restore*"]',
    {
      jobs: "only",
      measure: "job",
      names: ["*backup*", "*restore*"],
      results: ["partial_success"],
    },
  ],
  [
    "job.terminal",
    'evidence.status in [canceled, rejected, failed, agent_timeout, control_timeout] && evidence.command_type in ["*backup*", "*restore*"]',
    {
      jobs: "only",
      measure: "job",
      names: ["*backup*", "*restore*"],
      results: [
        "canceled",
        "rejected",
        "failed",
        "agent_timeout",
        "control_timeout",
      ],
    },
  ],
  [
    "job.terminal",
    'evidence.status = partial_success && evidence.command_type in ["*agent_update*"]',
    {
      jobs: "only",
      measure: "job",
      names: ["*agent_update*"],
      results: ["partial_success"],
    },
  ],
  [
    "job.terminal",
    'evidence.status in [canceled, rejected, failed, agent_timeout, control_timeout] && evidence.command_type in ["*agent_update*"]',
    {
      jobs: "only",
      measure: "job",
      names: ["*agent_update*"],
      results: [
        "canceled",
        "rejected",
        "failed",
        "agent_timeout",
        "control_timeout",
      ],
    },
  ],
  ["backup.failure", "evidence.status = execution_failed", { measure: "backup" }],
  ["job.capability", "evidence.status = skipped", { measure: "skipped" }],
];

test("every shipped check can be edited as choices and is sent back unchanged", () => {
  expect(SHIPPED).toHaveLength(21);
  for (const [source, text, expected] of SHIPPED) {
    const condition = readCondition(source, text);
    expect(condition, text).toEqual(expected);
    // A save closes open alerts when the text differs, even by one space.
    expect(conditionText(condition as Condition, text)).toBe(text);
    // What the choices write on their own means the same.
    expect(readCondition(source, writeCondition(condition as Condition))).toEqual(
      expect.objectContaining({ measure: expected.measure }),
    );
    expect(
      writeCondition(
        readCondition(
          source,
          writeCondition(condition as Condition),
        ) as Condition,
      ),
    ).toBe(writeCondition(condition as Condition));
    expect(conditionProblem(condition as Condition)).toBeNull();
  }
});

test("a changed choice rewrites the condition in the control plane's units", () => {
  const stored = "cpu.utilization_ratio >= 0.90";
  const condition = readCondition("telemetry.combined", stored) as Condition;
  expect(conditionText({ ...condition, value: "95" } as Condition, stored)).toBe(
    "cpu.utilization_ratio >= 0.95",
  );
  // Back to the first value: the stored spelling returns, not "0.9".
  expect(
    conditionText({ ...condition, value: "90.0" } as Condition, stored),
  ).toBe(stored);
  expect(
    conditionText({ ...condition, compare: "above" } as Condition, stored),
  ).toBe("cpu.utilization_ratio > 0.9");
});

test("numbers move their decimal point without rounding errors", () => {
  for (const [value, places, expected] of [
    ["0.07", 2, "7"],
    ["0.29", 2, "29"],
    ["0.905", 2, "90.5"],
    ["1", 2, "100"],
    ["7", -2, "0.07"],
    ["90.5", -2, "0.905"],
    ["0", -2, "0"],
    ["100", -2, "1"],
    ["33.333", -2, "0.33333"],
  ] as const) {
    expect(shiftDecimal(value, places), `${value} by ${places}`).toBe(expected);
  }
});

test("traffic amounts and shares of the quota keep their unit", () => {
  const amount = readCondition(
    "telemetry.combined",
    "traffic.cycle.total >= 500GB",
  );
  expect(amount).toEqual({
    compare: "at_least",
    measure: "traffic_total",
    unit: "GB",
    value: "500",
  });
  expect(writeCondition(amount as Condition)).toBe("traffic.cycle.total >= 500GB");
  const share = readCondition(
    "telemetry.combined",
    "traffic.cycle.tx > traffic.quota.tx * 0.8",
  );
  expect(share).toEqual({
    compare: "above",
    measure: "traffic_out_share",
    unit: null,
    value: "80",
  });
  expect(writeCondition(share as Condition)).toBe(
    "traffic.cycle.tx > traffic.quota.tx * 0.8",
  );
});

test("a condition that says more than the choices can stays text", () => {
  const advanced: Array<[DataSource, string]> = [
    // Two different measures.
    [
      "telemetry.combined",
      "cpu.utilization_ratio >= 0.9 && memory.available_ratio <= 0.1",
    ],
    ["telemetry.combined", "cpu.utilization_ratio >= 0.9 || cpu.load_1 > 8"],
    ["telemetry.combined", "!(cpu.utilization_ratio < 0.9)"],
    ["telemetry.combined", "cpu.utilization_ratio == 0.9"],
    ["telemetry.combined", "cpu.load_1 / 4 > 2"],
    ["telemetry.combined", "0.9 <= cpu.utilization_ratio"],
    ["telemetry.combined", "cpu.utilization_ratio >= 90GB"],
    ["telemetry.combined", "traffic.cycle.rx > traffic.quota.tx * 0.8"],
    ["telemetry.combined", "cpu.utilization_ratio >= 0.9 # busy"],
    ["telemetry.combined", "cpu.utilization_ratio >= 0.9 /* busy */"],
    ["telemetry.combined", "cpu.utilization_ratio >="],
    ["telemetry.combined", "cpu.utilization_ratio >= 0.9 && cpu.load_1 > 1"],
    ["agent.status", "evidence.status = offline || evidence.status = stale"],
    ["agent.status", "evidence.status = revoked"],
    ["agent.status", "evidence.status = offline # note"],
    ["agent.status", "evidence.status = /off.*/"],
    ["job.terminal", "evidence.status = failed && evidence.target_count > 3"],
    ["job.terminal", 'evidence.command_type = "backup"'],
    ["tunnel.adapter", "evidence.adapter.success = true"],
    ["tunnel.traffic", "evidence.traffic.status = ok"],
    ["backup.failure", 'evidence.status = execution_failed && evidence.client_id = "a"'],
    ["agent.status", "evidence.status ="],
  ];
  for (const [source, text] of advanced) {
    expect(readCondition(source, text), text).toBeNull();
  }
});

test("the same meaning in another spelling is still editable and kept as written", () => {
  for (const [source, text, canonical] of [
    [
      "telemetry.combined",
      "( memory.available_ratio<=.1 )",
      "memory.available_ratio <= 0.1",
    ],
    [
      "telemetry.combined",
      "cpu.utilization_ratio < 0.90 and cpu.utilization_ratio >= 0.75",
      "cpu.utilization_ratio >= 0.75 && cpu.utilization_ratio < 0.9",
    ],
    ["agent.status", "!(evidence.status = online)", "evidence.status != online"],
    [
      "agent.status",
      'evidence.status in ["stale", "offline"]',
      "evidence.status in [offline, stale]",
    ],
    [
      "job.terminal",
      'evidence.command_type = "shell_argv" && evidence.status = failed',
      'evidence.status = failed && evidence.command_type in ["shell_argv"]',
    ],
  ] as const) {
    const condition = readCondition(source, text);
    expect(condition, text).not.toBeNull();
    expect(writeCondition(condition as Condition)).toBe(canonical);
    expect(conditionText(condition as Condition, text)).toBe(text);
  }
});

test("job types with quotes and backslashes survive the round trip", () => {
  const condition: Condition = {
    jobs: "only",
    measure: "job",
    names: ['say "hi"', "a\\b", "*backup*"],
    results: ["failed"],
  };
  expect(readCondition("job.terminal", writeCondition(condition))).toEqual(
    condition,
  );
});

test("problems are reported before the control plane sees them", () => {
  const cpu = defaultCondition("cpu") as Extract<Condition, { value: string }>;
  expect(conditionProblem(cpu)).toBeNull();
  expect(conditionProblem({ ...cpu, value: "" })).toBe("Enter a number");
  expect(conditionProblem({ ...cpu, value: "1e2" })).toBe("Enter a number");
  expect(conditionProblem({ ...cpu, value: "120" })).toBe(
    "Enter a percentage up to 100",
  );
  // A quota can be exceeded, so its share may be above 100.
  expect(
    conditionProblem({
      ...cpu,
      measure: "traffic_quota",
      value: "120",
    }),
  ).toBeNull();
  expect(
    conditionProblem({
      compare: "between",
      from: "90",
      fromIncluded: true,
      measure: "cpu",
      to: "75",
      toIncluded: false,
      unit: null,
    }),
  ).toBe("The second number must be higher than the first");
  expect(
    conditionProblem({ is: true, measure: "connection", states: [] }),
  ).toBe("Choose at least one state");
  expect(
    conditionProblem({
      jobs: "only",
      measure: "job",
      names: [],
      results: ["failed"],
    }),
  ).toBe("Choose at least one kind of job");
});

test("a kind of jobs stands for all of its types, and a type for one kind", () => {
  const matches = (pattern: string, type: string) =>
    new RegExp(`^${pattern.replace(/\*/g, ".*")}$`).test(type);
  const kinds = jobKindOptions([]);
  for (const { label, value } of kinds) {
    expect(
      JOB_COMMAND_TYPES.filter((type) => matches(value, type)).length,
      label,
    ).toBeGreaterThan(0);
    // The control plane marks the ones that it starts by itself.
    expect(matches(value, `scheduled_${value.replace(/\*/g, "")}x`)).toBe(true);
  }
  for (const type of JOB_COMMAND_TYPES) {
    expect(
      kinds.filter(({ value }) => matches(value, type)).length,
      type,
    ).toBeLessThanOrEqual(1);
  }
  // What a rule names besides stays on offer, under its own name.
  expect(jobKindOptions(["*backup*", "shell_argv", "*probe*"]).slice(-2)).toEqual([
    { label: "Command", value: "shell_argv" },
    { label: "probe", value: "*probe*" },
  ]);
});

test("every measure starts with a valid condition that reads back", () => {
  for (const { id, source } of MEASURES) {
    const condition = defaultCondition(id);
    expect(conditionProblem(condition), id).toBeNull();
    expect(readCondition(source, writeCondition(condition)), id).toEqual(
      condition,
    );
    const clear = defaultClear(id);
    if (clear) {
      expect(readCondition(source, writeCondition(clear)), id).toEqual(clear);
    }
  }
});

test("the measured value comes from the stored data in the unit people read", () => {
  const data = {
    cpu: { load_1: 3.2, load_saturation: 0.8, utilization_ratio: 0.94 },
    disk: { available_ratio: null },
    traffic: {
      cycle: { total: 400, tx: 90 },
      cycle_percent: 81.5,
      quota: { total: 500, tx: 0 },
    },
  };
  expect(measuredValue("cpu", data)).toBeCloseTo(94);
  expect(measuredValue("load", data)).toBe(3.2);
  expect(measuredValue("traffic_quota", data)).toBe(81.5);
  expect(measuredValue("traffic_total_share", data)).toBeCloseTo(80);
  // Missing, empty or without a quota: unknown, never 0.
  expect(measuredValue("disk", data)).toBeNull();
  expect(measuredValue("memory", data)).toBeNull();
  expect(measuredValue("traffic_out_share", data)).toBeNull();
  expect(measuredValue("cpu", null)).toBeNull();
});
