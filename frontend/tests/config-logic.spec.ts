import { expect, test } from "@playwright/test";
import {
  AGENT_SETTINGS,
  agentSettingsFor,
  combinedProblems,
  settingName,
} from "../src/panels/config/agentSettings";
import { bulkReview, samePreview } from "../src/panels/config/bulkReview";
import { patchFromEdits } from "../src/panels/config/patchText";
import {
  editsFromText,
  NO_SETTINGS_CHANGE,
  withEditsOfText,
  withoutSide,
  withTextOfEdits,
  type BulkEdit,
} from "../src/panels/config/settingsChange";
import {
  buildDefinition,
  defaultDefinition,
  definitionFacts,
  definitionForSource,
  definitionProblem,
  definitionText,
} from "../src/panels/config/presetDefinitions";
import {
  changedPaths,
  draftCandidate,
  draftFromWorkspace,
  draftIsChanged,
  draftResult,
  draftWithoutChanges,
  draftWithoutValue,
  draftWithSavedValue,
  draftWithText,
  draftWithValue,
  liveDifferences,
} from "../src/panels/config/savedChanges";
import {
  formatSettingValue,
  settingMatches,
  settingProblem,
  settingRange,
  type SettingSpec,
} from "../src/panels/config/settingValues";
import {
  applyFailure,
  applyProgress,
  confirmationJob,
  serverSync,
  syncRank,
  unsentServers,
} from "../src/panels/config/syncState";
import {
  blankNames,
  blankValues,
  draftField,
  newTemplateDraft,
  templateBlanks,
  templateDraft,
  templateMissing,
  templateRequest,
  withBlankDefault,
  withBlankType,
  type TemplateDraft,
} from "../src/panels/config/templates";
import { tomlLiteral } from "../src/panels/config/tomlLiteral";
import {
  runtimeConfigDefaults,
  runtimeFieldSchema,
} from "./support/runtimeConfigFixtures";
import { readInterfaces, writeInterfaces } from "../src/interfaceChoice";
import {
  nextReset,
  pricePeriod,
  readAmount,
  readPrice,
  readRenewal,
  readReset,
  writeAmount,
  writePrice,
  writeRenewal,
  writeReset,
} from "../src/panels/config/factParts";
import {
  alertRulesUsing,
  editsForServer,
  factChange,
  FactsPartlySavedError,
  factsByServer,
  groupFactRows,
  reviewFactChange,
  reviewProblems,
  saveFactChange,
  type FactApi,
} from "../src/panels/config/trafficFacts";
import { factText } from "../src/panels/config/trafficLook";
import { formatDuration, formatSize } from "../src/panels/config/units";
import { normalizeVpsRuleValue } from "../src/vpsRules";
import type {
  FleetAlertPolicyRecord,
  RuntimeConfigApplyStateRecord,
  RuntimeConfigBulkOverridePreview,
  RuntimeConfigClientWorkspace,
  RuntimeConfigFieldSchemaRecord,
  VpsRuleChangePreview,
  VpsRulesDryRunResponse,
  VpsRuleValueRecord,
} from "../src/types";

function field(
  path: string,
  extra: Partial<RuntimeConfigFieldSchemaRecord> = {},
): RuntimeConfigFieldSchemaRecord {
  return {
    allowed_operations: ["set", "inherit"],
    collection: false,
    control: "number",
    editable: true,
    enum_values: [],
    label: path,
    owner: "runtime_override",
    owner_link: null,
    path,
    pointer: `/${path.replace(/\./g, "/")}`,
    unit: null,
    value_type: "integer",
    ...extra,
  };
}

const SCHEMA = [
  field("telemetry_interval_secs", { unit: "seconds" }),
  field("network.latency_down_windows"),
  field("network.runtime_ip_argv", { control: "text_list", value_type: "array" }),
  field("update.unmanaged_enabled", { control: "toggle", value_type: "boolean" }),
  field("telemetry.source", {
    editable: false,
    owner: "configuration_preset",
    value_type: "string",
  }),
  field("network.ping_targets", {
    editable: false,
    owner: "server",
    value_type: "array",
  }),
  field("network.future_limit_bytes", { unit: "bytes" }),
];

function workspace(
  saved: Partial<RuntimeConfigClientWorkspace["saved_override"]> = {},
): RuntimeConfigClientWorkspace {
  return {
    apply_state: null,
    client_id: "agent-a",
    desired: {},
    desired_content_hash: "content",
    desired_hash: "desired",
    desired_toml: "",
    field_schema: SCHEMA,
    generated_at: "2026-01-01T00:00:00Z",
    inherited: {
      network: { latency_down_windows: 3, runtime_ip_argv: ["/sbin/ip"] },
      telemetry_interval_secs: 15,
      update: { unmanaged_enabled: false },
    },
    override_revision: "revision",
    provenance: [],
    saved_override: {
      diagnostic: null,
      exists: false,
      parsed: {},
      reason: null,
      toml: "",
      updated_at: null,
      updated_by: null,
      ...saved,
    },
  };
}

test.describe("saved changes of one server", () => {
  test("hold only what differs, and an empty list is not the same as inherited", () => {
    const base = workspace();
    const emptied = draftWithValue(
      draftFromWorkspace(base),
      ["network", "runtime_ip_argv"],
      [],
    );
    expect(draftCandidate(emptied)).toEqual({
      type: "structured",
      value: { network: { runtime_ip_argv: [] } },
    });
    expect(draftResult(emptied, base)).toMatchObject({
      network: { latency_down_windows: 3, runtime_ip_argv: [] },
    });

    const inherited = draftWithoutValue(emptied, ["network", "runtime_ip_argv"]);
    expect(draftCandidate(inherited)).toEqual({ type: "structured", value: {} });
    expect(draftIsChanged(inherited, base)).toBe(false);
    expect(draftResult(inherited, base)).toMatchObject({
      network: { runtime_ip_argv: ["/sbin/ip"] },
    });
  });

  test("a value that tunnels overrule is neither shown nor sent", () => {
    const base = {
      ...workspace({
        exists: true,
        parsed: {
          network: { apply_enabled: false },
          telemetry_interval_secs: 30,
        },
        toml: "telemetry_interval_secs = 30\n\n[network]\napply_enabled = false\n",
      }),
      inherited: { network: { apply_enabled: true }, telemetry_interval_secs: 15 },
    };
    const draft = draftFromWorkspace(base);
    const ignored = ["network.apply_enabled"];
    expect(draftCandidate(draft, ignored)).toEqual({
      type: "structured",
      value: { telemetry_interval_secs: 30 },
    });
    expect(draftResult(draft, base, ignored)).toEqual({
      network: { apply_enabled: true },
      telemetry_interval_secs: 30,
    });
  });

  test("undo of one setting keeps the other edits", () => {
    const base = workspace({
      exists: true,
      parsed: { telemetry_interval_secs: 30 },
      toml: "telemetry_interval_secs = 30\n",
    });
    let draft = draftFromWorkspace(base);
    draft = draftWithValue(draft, ["telemetry_interval_secs"], 60);
    draft = draftWithValue(draft, ["network", "latency_down_windows"], 5);
    expect(changedPaths(draft, base).sort()).toEqual([
      "network.latency_down_windows",
      "telemetry_interval_secs",
    ]);
    draft = draftWithSavedValue(draft, base, ["telemetry_interval_secs"]);
    expect(changedPaths(draft, base)).toEqual(["network.latency_down_windows"]);
    draft = draftWithSavedValue(draft, base, ["network", "latency_down_windows"]);
    expect(draftIsChanged(draft, base)).toBe(false);
  });

  test("text is sent exactly as typed and mistakes are kept", () => {
    const base = workspace();
    const typed = "# faster\ntelemetry_interval_secs = 20\n";
    const draft = draftWithText(draftFromWorkspace(base), typed, SCHEMA);
    expect(draft.textError).toBeNull();
    expect(draft.values).toEqual({ telemetry_interval_secs: 20 });
    expect(draftCandidate(draft)).toEqual({ toml: typed, type: "toml" });

    const broken = draftWithText(draft, "telemetry_interval_secs = \n", SCHEMA);
    expect(broken.text).toBe("telemetry_interval_secs = \n");
    expect(broken.textError).not.toBeNull();
    expect(broken.values).toEqual({ telemetry_interval_secs: 20 });

    expect(
      draftWithText(draft, 'telemetry.source = "custom_command"', SCHEMA).textError,
    ).toBe("telemetry.source comes from a preset. Change it under Presets.");
    expect(draftWithText(draft, "network.ping_targets = []", SCHEMA).textError).toBe(
      "network.ping_targets is managed under Network and cannot be changed here.",
    );
    expect(draftWithText(draft, "nothing = 1", SCHEMA).textError).toBe(
      "There is no setting called nothing.",
    );
  });

  test("an unreadable saved document opens as text and is never rewritten", () => {
    const base = workspace({
      diagnostic: "expected newline",
      exists: true,
      parsed: null,
      toml: "broken = = 1",
    });
    const draft = draftFromWorkspace(base);
    expect(draft).toMatchObject({
      text: "broken = = 1",
      textError: "expected newline",
      textIsSource: true,
    });
    expect(draftIsChanged(draft, base)).toBe(false);
  });

  test("removing everything is its own request", () => {
    const base = workspace({
      exists: true,
      parsed: { telemetry_interval_secs: 30 },
      toml: "telemetry_interval_secs = 30\n",
    });
    const draft = draftWithoutChanges();
    expect(draftCandidate(draft)).toEqual({ type: "reset" });
    expect(draftIsChanged(draft, base)).toBe(true);
    expect(draftIsChanged(draft, workspace())).toBe(false);
    expect(changedPaths(draft, base)).toEqual(["telemetry_interval_secs"]);
  });

  test("a live server is compared only on what the control plane manages", () => {
    expect(
      liveDifferences(
        { extra: 1, network: { latency_down_windows: 9 }, telemetry_interval_secs: 15 },
        { network: { latency_down_windows: 3 }, telemetry_interval_secs: 15 },
      ),
    ).toEqual([{ live: 9, path: "network.latency_down_windows", wanted: 3 }]);
  });
});

test.describe("setting values", () => {
  test("name every setting the control plane lets people change", () => {
    const schema = runtimeFieldSchema();
    const editable = schema.filter((field) => field.editable);
    expect(AGENT_SETTINGS.map((setting) => setting.key).sort()).toEqual(
      editable.map((field) => field.path).sort(),
    );
    for (const field of editable) {
      const setting = AGENT_SETTINGS.find((entry) => entry.key === field.path)!;
      const value = field.path
        .split(".")
        .reduce<unknown>(
          (at, key) => (at as Record<string, unknown>)[key],
          runtimeConfigDefaults,
        );
      expect(setting.defaultValue, field.path).toEqual(value);
      expect(settingProblem(setting, setting.defaultValue), field.path).toBeNull();
      if (field.enum_values.length > 0) {
        expect(
          setting.choices?.map((choice) => choice.value).sort(),
          field.path,
        ).toEqual([...field.enum_values].sort());
      }
    }
    // Nothing is left for the group of fields this console does not know.
    expect(agentSettingsFor(schema)).toHaveLength(AGENT_SETTINGS.length);
  });

  const interval = AGENT_SETTINGS.find(
    (spec) => spec.key === "telemetry_interval_secs",
  ) as SettingSpec;

  test("amounts read the way people say them", () => {
    expect(formatDuration(15)).toBe("15 seconds");
    expect(formatDuration(86_400)).toBe("1 day");
    expect(formatDuration(5_400)).toBe("1 hour 30 minutes");
    expect(formatDuration(0)).toBe("0 seconds");
    expect(formatSize(32_768)).toBe("32 KiB");
    expect(formatSize(1_572_864)).toBe("1.5 MiB");
    expect(formatSize(1_000_001)).toBe("1,000,001 bytes");
  });

  test("a blank number is a mistake, never zero", () => {
    expect(settingProblem(interval, null)).toBe(
      "Enter a value, or use the default.",
    );
    expect(settingProblem(interval, 4)).toBe("Enter 5 seconds to 1 hour.");
    expect(settingProblem(interval, 5)).toBeNull();
    expect(settingRange(interval)).toBe("5 seconds to 1 hour");
  });

  test("commands name the line that is wrong", () => {
    const command = AGENT_SETTINGS.find(
      (spec) => spec.key === "network.runtime_ip_argv",
    ) as SettingSpec;
    expect(settingProblem(command, ["/sbin/ip", "-4"])).toBeNull();
    expect(settingProblem(command, ["ip"])).toContain("full path");
    expect(settingProblem(command, ["/sbin/ip", ""])).toBe(
      "Line 2 is empty or too long.",
    );
    expect(formatSettingValue(command, ["/sbin/ip", "a b"])).toBe('/sbin/ip "a b"');
  });

  test("the backup limits depend on each other", () => {
    const values: Record<string, number> = {
      "backup.max_archive_bytes": 1,
      "backup.max_uncompressed_bytes": 2,
    };
    expect(combinedProblems((key) => values[key])).toHaveProperty([
      "backup.max_archive_bytes",
    ]);
    values["backup.max_archive_bytes"] = 2;
    expect(combinedProblems((key) => values[key])).toEqual({});
  });

  test("settings this console does not know still appear", () => {
    const settings = agentSettingsFor(SCHEMA);
    expect(settings.map((spec) => spec.key)).not.toContain("telemetry.source");
    expect(settings.find((spec) => spec.group === "other")).toMatchObject({
      key: "network.future_limit_bytes",
      kind: "size",
      name: "Future limit",
    });
    expect(settingName("telemetry_interval_secs")).toBe("Send metrics every");
    expect(settingMatches(interval, "cpu metrics")).toBe(true);
    expect(settingMatches(interval, "telemetry interval secs")).toBe(true);
    expect(settingMatches(interval, "openvpn")).toBe(false);
  });
});

test.describe("one change for many servers", () => {
  test("is written as one line per setting", () => {
    expect(
      patchFromEdits([
        { action: "set", key: "network.latency_down_windows", value: 5 },
        { action: "set", key: "network.runtime_ip_argv", value: ["/sbin/ip", 'a"b'] },
        { action: "set", key: "update.unmanaged_enabled", value: false },
        { action: "default", key: "telemetry_interval_secs" },
      ]),
    ).toBe(
      [
        "network.latency_down_windows = 5",
        'network.runtime_ip_argv = ["/sbin/ip", "a\\"b"]',
        "update.unmanaged_enabled = false",
        "-telemetry_interval_secs",
      ].join("\n"),
    );
    expect(tomlLiteral("line\nbreak\u007f")).toBe('"line\\nbreak\\u007F"');
    expect(() => tomlLiteral({ a: 1 })).toThrow();
  });

  const preview: RuntimeConfigBulkOverridePreview = {
    changed_target_count: 3,
    operations: [],
    preview_hash: "hash",
    selector_expression: "*",
    target_client_ids: ["a", "b", "c", "d"],
    targets: ["a", "b", "c", "d"].map((client_id, index) => ({
      candidate_override_hash: "",
      changes:
        index < 2
          ? [
              {
                after: 30,
                before: 15,
                kind: "changed",
                path: "telemetry_interval_secs",
                pointer: "/telemetry_interval_secs",
              },
            ]
          : [],
      client_id,
      desired_hash: "",
      no_op: index === 3,
      override_revision: "",
      storage_only: index === 2,
    })),
  };

  test("is reviewed by effect, not server by server", () => {
    expect(bulkReview(preview)).toEqual({
      changing: ["a", "b"],
      groups: [
        {
          after: 30,
          before: 15,
          clientIds: ["a", "b"],
          path: "telemetry_interval_secs",
        },
      ],
      savedOnly: ["c"],
      unchanged: ["d"],
    });
  });

  test("is applied only if a second preview gives the same answer", () => {
    expect(samePreview(preview, { ...preview })).toBe(true);
    expect(samePreview(preview, { ...preview, preview_hash: "other" })).toBe(false);
    expect(
      samePreview(preview, { ...preview, target_client_ids: ["a", "c", "b", "d"] }),
    ).toBe(false);
  });
});

test.describe("one change as values and as text", () => {
  const edits: BulkEdit[] = [
    { action: "set", key: "telemetry_interval_secs", value: 30 },
    { action: "default", key: "network.root_dir", value: "/srv" },
  ];
  const patch = "telemetry_interval_secs = 30\n-network.root_dir";

  test("reads a text whose every line has a field", () => {
    expect(editsFromText(patch)).toEqual([
      { action: "default", key: "network.root_dir" },
      { action: "set", key: "telemetry_interval_secs", value: 30 },
    ]);
    expect(
      editsFromText("[update] # by itself\nunmanaged_enabled = true\n"),
    ).toEqual([{ action: "set", key: "update.unmanaged_enabled", value: true }]);
  });

  test("leaves a text alone that says more than the form can", () => {
    for (const text of [
      "",
      "something_else = 1",
      "telemetry_interval_secs = 1",
      'telemetry_interval_secs = "30"',
      "-[network]",
      "-telemetry_interval_secs\ntelemetry_interval_secs = 30",
      "telemetry_interval_secs =",
    ]) {
      expect(editsFromText(text), text).toBeNull();
      const written = { ...NO_SETTINGS_CHANGE, text };
      expect(withEditsOfText(written).edits, text).toEqual([]);
    }
  });

  test("follows a switch in both directions", () => {
    const text = withTextOfEdits({ ...NO_SETTINGS_CHANGE, edits });
    expect(text.text).toBe(patch);
    // Nothing was written, so the values are still the ones that were chosen.
    expect(withEditsOfText(text).edits).toBe(edits);
    const written = withEditsOfText({
      ...text,
      text: "# slower\ntelemetry_interval_secs = 60",
    });
    expect(written.edits).toEqual([
      { action: "set", key: "telemetry_interval_secs", value: 60 },
    ]);
    // The comment stays as long as the form says the same.
    expect(withTextOfEdits(written).text).toContain("# slower");
    expect(
      withTextOfEdits({
        ...written,
        edits: [{ action: "set", key: "telemetry_interval_secs", value: 45 }],
      }).text,
    ).toBe("telemetry_interval_secs = 45");
    // What was emptied on one side is empty on the other.
    expect(withTextOfEdits({ ...written, edits: [] }).text).toBe("");
    expect(withEditsOfText({ ...written, text: " " }).edits).toEqual([]);
  });

  test("never writes over a change that was made on its own", () => {
    const both = {
      ...NO_SETTINGS_CHANGE,
      edits,
      text: "update.unmanaged_enabled = true",
    };
    expect(withTextOfEdits(both)).toBe(both);
    expect(withEditsOfText(both)).toBe(both);
    expect(withoutSide(both, "edits")).toEqual({ ...both, edits: [] });
    expect(withoutSide(both, "text")).toEqual({ ...both, text: "" });
    // The same change on both sides is done as soon as one of them is.
    const same = withTextOfEdits({ ...NO_SETTINGS_CHANGE, edits });
    expect(withoutSide(same, "text")).toEqual(NO_SETTINGS_CHANGE);
  });
});

test.describe("preset definitions", () => {
  test("every starting definition passes its own checks", () => {
    for (const behavior of [
      "host_metrics",
      "latency_probe",
      "process_inventory",
      "user_sessions",
      "ospf_update_command",
      "command_execution",
    ] as const) {
      const definition = defaultDefinition(behavior);
      const built = buildDefinition(
        behavior,
        definition,
        definitionText(definition),
      );
      expect(built.error).toBeNull();
      expect(built.definition).toEqual(definition);
      expect(definitionProblem(behavior, built.definition!)).toBeNull();
      expect(definitionFacts(behavior, definition).length).toBeGreaterThan(0);
    }
  });

  test("lists keep what was typed and name the wrong line", () => {
    const definition = defaultDefinition("command_execution");
    const text = {
      ...definitionText(definition),
      environment_set: "A=1\nB",
    };
    expect(buildDefinition("command_execution", definition, text)).toEqual({
      definition: null,
      error: "Variables, line 2 must look like NAME=value.",
    });
    expect(
      buildDefinition("command_execution", definition, {
        ...text,
        environment_set: "A=1\nA=2",
      }).error,
    ).toBe("Variables, line 2 sets A a second time.");
    expect(
      buildDefinition("command_execution", definition, {
        ...text,
        environment_set: "A=x=y",
      }).definition,
    ).toMatchObject({ environment_set: { A: "x=y" } });
    // The empty line after the last one belongs to typing.
    expect(
      buildDefinition("command_execution", definition, {
        ...text,
        environment_set: "A=1\n\n",
        shell_script_argv: "/bin/sh\n-c\n",
      }).definition,
    ).toMatchObject({
      environment_set: { A: "1" },
      shell_script_argv: ["/bin/sh", "-c"],
    });
    expect(
      buildDefinition("command_execution", definition, {
        ...text,
        environment_set: "A=1\n\nB=2",
      }).error,
    ).toContain("line 2 is empty");
  });

  test("OSPF needs both commands", () => {
    const definition = defaultDefinition("ospf_update_command");
    const text = { ...definitionText(definition), "update_command.argv": "" };
    const built = buildDefinition("ospf_update_command", definition, text);
    expect(definitionProblem("ospf_update_command", built.definition!)).toBe(
      "Change the cost: enter the full path of the program.",
    );
  });

  test("another source starts with its own fields only", () => {
    expect(definitionForSource("process_inventory", "custom_command")).toEqual({
      process_inventory_command: {
        argv: [],
        max_output_bytes: 16384,
        max_timeout_secs: 5,
      },
      source: "custom_command",
    });
  });
});

test.describe("sync state", () => {
  const applied = (
    extra: Partial<RuntimeConfigApplyStateRecord> = {},
  ): RuntimeConfigApplyStateRecord => ({
    applied_at: "2026-01-01T00:00:00Z",
    applied_job_id: "job-1",
    client_id: "a",
    updated_at: "2026-01-01T00:00:00Z",
    ...extra,
  });

  test("a confirmed older configuration is never called current", () => {
    expect(
      serverSync({ applied: applied(), serverStatus: "online", sync: null }).state,
    ).toBe("checking");
    expect(
      serverSync({
        applied: applied(),
        serverStatus: "online",
        sync: { reason: "", state: "stale" },
      }),
    ).toMatchObject({ attention: true, label: "Out of date" });
  });

  test("an offline server waits, it did not fail", () => {
    const sync = { reason: "control_timeout", state: "failed" } as const;
    expect(
      serverSync({
        applied: applied({ pending_status: "failed" }),
        serverStatus: "offline",
        sync,
      }),
    ).toMatchObject({ attention: false, state: "offline", tone: "off" });
    expect(
      serverSync({ applied: null, serverStatus: "online", sync }),
    ).toMatchObject({
      attention: true,
      detail: "No result before the time limit.",
      state: "failed",
    });
    expect(
      serverSync({ applied: null, serverStatus: "suspended", sync }).label,
    ).toBe("Suspended");
  });

  test("problems come first", () => {
    expect(syncRank("failed")).toBeLessThan(syncRank("sending"));
    expect(syncRank("sending")).toBeLessThan(syncRank("synced"));
    expect(applyFailure(null)).toContain("without giving a reason");
    expect(applyFailure("wg: command not found")).toBe("Wg: command not found.");
    // The agent's message then only repeats why the settings were sent.
    expect(applyFailure("runtime_config_sync: tunnel_plan_updated")).toBe(
      "The settings arrived, but a tunnel or port forwarding could not be set up.",
    );
  });

  test("the previous job finishing cannot confirm a newer change", () => {
    const look = (extra: Partial<RuntimeConfigApplyStateRecord>) =>
      applyProgress({
        revision: "3",
        current: applied({ applied_job_id: "job-B", source_revision: "3", reconciled_revision: "2", ...extra }),
        serverStatus: "online",
      });
    expect(look({}).state).toBe("sending");
    expect(look({ source_revision: "unknown" }).label).toBe("Not verified");
    expect(look({ source_revision: "2" }).state).toBe("sending");
    expect(look({ reconciled_revision: "3", pending_status: "queued" }).state).toBe("sending");
    expect(look({ reconciled_revision: "3", pending_status: "failed", pending_error: "bad value" }))
      .toMatchObject({ state: "failed", detail: "Bad value." });
    expect(look({ reconciled_revision: "3" }).state).toBe("synced");
    expect(look({ source_revision: "4", reconciled_revision: "4" }).state).toBe("outdated");
  });

  test("job links belong to the same server and reconciled revision", () => {
    const saved = {
      client_id: "a",
      desired_revision: "3",
      job_id: null,
      status: "queued",
      error: null,
    };
    const newer = applied({ source_revision: "4", reconciled_revision: "4" });
    const found = applied({ source_revision: "3", reconciled_revision: "3" });
    expect(confirmationJob(saved, newer)).toBeNull();
    expect(
      confirmationJob(saved, { ...found, reconciled_revision: "2" }),
    ).toBeNull();
    expect(confirmationJob(saved, { ...found, client_id: "b" })).toBeNull();
    expect(
      confirmationJob(saved, { ...found, pending_status: "queued" }),
    ).toBeNull();
    expect(
      confirmationJob(saved, {
        ...found,
        pending_status: "failed",
        pending_job_id: "job-2",
      }),
    ).toBe("job-2");
    expect(confirmationJob(saved, found)).toBe("job-1");
    expect(confirmationJob({ ...saved, job_id: "direct" }, newer)).toBe(
      "direct",
    );
  });
  test("servers without an answer are reported, not assumed", () => {
    expect(
      unsentServers(
        [
          { client_id: "a", error: null, job_id: null, status: "queued" },
          { client_id: "b", error: null, job_id: null, status: "not_queued" },
          { client_id: "c", error: "database busy", job_id: null, status: "queue_failed" },
        ],
        ["a", "b", "c", "d"],
      ),
    ).toEqual([
      { clientId: "b", reason: "The server is no longer in the inventory." },
      { clientId: "c", reason: "database busy" },
      { clientId: "d", reason: "The control plane did not say why." },
    ]);
  });
});

test.describe("templates", () => {
  const template = {
    actor_id: null,
    built_in: false,
    category: "update",
    created_at: "",
    description: "Turns updates on",
    docs_metadata: { affected_sections: ["update"], note: "kept" },
    domain: "agent_update",
    field_schema: {
      fields: {
        interval_secs: { default: 86400, maximum: 604800, minimum: 300, type: "integer" },
        mode: { enum: ["a", "b"] },
        restart: { type: "boolean" },
      },
    },
    id: "template-1",
    name: "Updates on",
    raw_generator_body:
      "[update]\nunmanaged_interval_secs = {{interval_secs}}\nx = {{ mode }}\ny = {{restart}}\nz = {{other}}",
    updated_at: "",
  };

  test("become a form with starting values", () => {
    const blanks = templateBlanks(template);
    expect(blanks.map((blank) => [blank.key, blank.kind])).toEqual([
      ["interval_secs", "duration"],
      ["mode", "choice"],
      ["restart", "switch"],
      ["other", "text"],
    ]);
    expect(blankValues(blanks)).toEqual({
      interval_secs: 86400,
      mode: "a",
      other: "",
      restart: true,
    });
    expect(settingProblem(blanks[0], 10)).toBe("Enter 5 minutes to 7 days.");
  });

  test("keep unknown facts and always carry a default when saved", () => {
    let draft = templateDraft(template);
    draft = withBlankType(draft, "other", "integer");
    draft = withBlankDefault(draft, "other", 7);
    const request = templateRequest(draft);
    expect(request).toMatchObject({
      confirmed: true,
      docs_metadata: { affected_sections: ["update"], note: "kept" },
      id: "template-1",
      // The control plane only knows blanks that are written without spaces.
      raw_generator_body: template.raw_generator_body.replace(
        "{{ mode }}",
        "{{mode}}",
      ),
    });
    expect(request.field_schema).toEqual({
      fields: {
        interval_secs: { default: 86400, maximum: 604800, minimum: 300, type: "integer" },
        mode: { default: "a", enum: ["a", "b"], type: "string" },
        other: { default: 7, type: "integer" },
        restart: { default: true, type: "boolean" },
      },
    });
    expect(templateDraft(template, { copy: true })).toMatchObject({
      id: null,
      name: "Updates on copy",
    });
  });

  test("say what is missing", () => {
    expect(blankNames("a = {{x}}\nb = {{ x }}\nc = {{y.z}}")).toEqual(["x", "y.z"]);
    expect(templateMissing(newTemplateDraft())).toEqual({
      body: "Enter at least one line to change",
      description: "Describe what the template does",
      name: "Enter a name",
    });
  });

  test("take a blank for what its setting is", () => {
    const draft = newTemplateDraft(
      "telemetry_interval_secs = {{every}}\n[update]\nunmanaged_enabled = {{on}}\nunknown = {{x}}\n",
    );
    expect(draftField(draft, "every")).toEqual({ default: 15, type: "integer" });
    expect(draftField(draft, "on")).toEqual({ default: false, type: "boolean" });
    expect(draftField(draft, "x")).toEqual({ default: "", type: "string" });
    const [every, on] = templateBlanks({
      field_schema: templateRequest(draft).field_schema,
      raw_generator_body: draft.body,
    });
    expect(every).toMatchObject({
      defaultValue: 15,
      kind: "duration",
      name: "Send metrics every",
    });
    expect(settingProblem(every, 1)).toBe("Enter 5 seconds to 1 hour.");
    expect(on).toMatchObject({ kind: "switch" });
    // Whoever says something else is believed.
    expect(draftField(withBlankType(draft, "every", "string"), "every")).toEqual({
      default: "15",
      type: "string",
    });
  });

  test("keep a starting value when a blank changes its kind", () => {
    const start = (draft: TemplateDraft) => draftField(draft, "x").default;
    const typed = withBlankDefault(newTemplateDraft("a = {{x}}"), "x", "30");
    const number = withBlankType(typed, "x", "integer");
    expect(start(number)).toBe(30);
    expect(start(withBlankType(number, "x", "string"))).toBe("30");
    expect(start(withBlankType(number, "x", "array"))).toEqual(["30"]);
    // What was entered since is what counts.
    const other = withBlankDefault(number, "x", 45);
    expect(start(withBlankType(other, "x", "string"))).toBe("45");
    // A kind that cannot hold it does not lose it either.
    const name = withBlankDefault(typed, "x", "eth0");
    const flag = withBlankType(name, "x", "boolean");
    expect(start(flag)).toBe(true);
    expect(start(withBlankType(flag, "x", "string"))).toBe("eth0");
    const lost = withBlankType(name, "x", "integer");
    expect(start(lost)).toBe(1);
    expect(start(withBlankType(lost, "x", "array"))).toEqual([]);
    expect(start(withBlankType(lost, "x", "string"))).toBe("eth0");
    // So do the choices of a text.
    const choice = withBlankType(
      withBlankType(templateDraft(template), "mode", "array"),
      "mode",
      "string",
    );
    expect(draftField(choice, "mode")).toEqual({
      default: "a",
      enum: ["a", "b"],
      type: "string",
    });
  });
});

test.describe("traffic and billing", () => {
  const rule = (
    client_id: string,
    key: string,
    value_raw: string,
  ): VpsRuleValueRecord => ({
    client_id,
    key,
    parsed_display: value_raw,
    source_id: null,
    source_kind: "operator",
    state: "ok",
    updated_at: "2026-01-01T00:00:00Z",
    updated_by: null,
    validation_errors: [],
    value_json: null,
    value_raw,
  });
  const facts = factsByServer([
    rule("a", "billing.price", "29.00 CNY/m"),
    rule("a", "billing.cycle", "15"),
    rule("a", "traffic.quota.total", "3TB"),
    rule("b", "traffic.quota.total", "4TB"),
  ]);

  test("for one server an emptied field clears the value", () => {
    const edits = editsForServer(facts.get("a")!, {
      "billing.cycle": "",
      "billing.price": "29 cny/m",
      "network.port_speed": "",
      "traffic.quota.total": "4 tb",
    });
    expect(edits).toEqual({
      "billing.cycle": { kind: "clear" },
      "traffic.quota.total": { kind: "set", text: "4 tb" },
    });
    expect(factChange(edits)).toEqual({
      change: {
        clear: ["billing.cycle"],
        set: { "traffic.quota.total": "4TB" },
      },
      problems: null,
    });
    expect(
      factChange({ "traffic.reset_day": { kind: "set", text: "33" } }).problems,
    ).toEqual({ "traffic.reset_day": "Enter a day from 1 to 31." });
  });

  function change(
    client_id: string,
    key: string,
    before: string | null,
    after: string | null,
    errors: string[] = [],
  ): VpsRuleChangePreview {
    return {
      action: errors.length ? "invalid" : after === null ? "unset" : "set",
      after,
      before,
      client_id,
      display_name: `server ${client_id}`,
      key,
      validation: errors.length ? "invalid" : "ok",
      validation_errors: errors,
    };
  }

  function response(
    preview_hash: string,
    changes: VpsRuleChangePreview[],
  ): VpsRulesDryRunResponse {
    return {
      changed_row_count: changes.filter((row) => row.action !== "invalid").length,
      changes,
      committed_records: [],
      invalid_row_count: changes.filter((row) => row.action === "invalid").length,
      matched_vps_count: new Set(changes.map((row) => row.client_id)).size,
      preview_hash,
    };
  }

  test("values that stay the same are only counted", async () => {
    const api: FactApi = {
      dryRun: async () =>
        response("hash", [
          change("a", "traffic.quota.total", "3TB", "4TB"),
          change("b", "traffic.quota.total", "4 TB", "4TB"),
        ]),
      unset: () => Promise.reject(new Error("not expected")),
      upsert: async () => response("hash", []),
    };
    const review = await reviewFactChange(api, "*", {
      clear: [],
      set: { "traffic.quota.total": "4TB" },
    });
    expect(review.unchanged).toBe(1);
    expect(review.matchedServers).toBe(2);
    expect(groupFactRows(review.rows)).toMatchObject([
      { after: "4TB", before: "3TB", servers: [{ clientId: "a" }] },
    ]);
  });

  test("clears first, previews again for the same servers, then sets", async () => {
    const calls: Array<[string, unknown]> = [];
    let cleared = false;
    const api: FactApi = {
      dryRun: async (request) => {
        calls.push(["dryRun", request]);
        if (request.operation === "unset") {
          return response("clear-1", [change("a", "billing.cycle", "15", null)]);
        }
        return cleared
          ? response("set-2", [change("a", "billing.price", "29.00 CNY/m", "-1")])
          : response("set-1", [
              change("a", "billing.price", "29.00 CNY/m", "-1", [
                "billing_cycle_disabled_price_invalid",
              ]),
            ]);
      },
      unset: async (request) => {
        calls.push(["unset", request]);
        cleared = true;
        return response("clear-1", []);
      },
      upsert: async (request) => {
        calls.push(["upsert", request]);
        return response("set-2", []);
      },
    };
    const review = await reviewFactChange(api, "vps.rules:billing.cycle", {
      clear: ["billing.cycle"],
      set: { "billing.price": "-1" },
    });
    // The clash with the old renewal day is gone once that day is cleared.
    expect(reviewProblems(review)).toEqual([]);
    await saveFactChange(api, review);
    expect(calls.slice(2)).toEqual([
      [
        "unset",
        {
          confirmed: true,
          keys: ["billing.cycle"],
          preview_hash: "clear-1",
          selector_expression: "vps.rules:billing.cycle",
        },
      ],
      [
        "dryRun",
        {
          keys: [],
          operation: "upsert",
          selector_expression: "vps.id in [/^a$/]",
          values: { "billing.price": "-1" },
        },
      ],
      [
        "upsert",
        {
          confirmed: true,
          preview_hash: "set-2",
          selector_expression: "vps.id in [/^a$/]",
          values: { "billing.price": "-1" },
        },
      ],
    ]);
  });

  test("a price that does not fit the renewal day is told at the day", async () => {
    const review = await reviewFactChange(
      {
        dryRun: async () =>
          response("set", [
            change("a", "billing.price", "29.00 CNY/m", "290.00 CNY/y", [
              "billing_long_cycle_requires_month_day",
            ]),
          ]),
        unset: () => Promise.reject(new Error("must not be sent")),
        upsert: () => Promise.reject(new Error("must not be sent")),
      },
      "id:a",
      { clear: [], set: { "billing.price": "290.00 CNY/y" } },
    );
    expect(reviewProblems(review)).toMatchObject([
      {
        key: "billing.cycle",
        problems: ["The price is for longer than a month. Choose the month too."],
      },
    ]);
  });

  test("says exactly what was saved when the second half fails", async () => {
    let cleared = false;
    const api: FactApi = {
      dryRun: async (request) =>
        request.operation === "unset"
          ? response("clear", [change("a", "billing.cycle", "15", null)])
          : response("set", [
              change("a", "traffic.quota.total", cleared ? "9TB" : "3TB", "4TB"),
            ]),
      unset: async () => {
        cleared = true;
        return response("clear", []);
      },
      upsert: () => Promise.reject(new Error("must not be sent")),
    };
    const review = await reviewFactChange(api, "id:a", {
      clear: ["billing.cycle"],
      set: { "traffic.quota.total": "4TB" },
    });
    await expect(saveFactChange(api, review)).rejects.toThrow(FactsPartlySavedError);
    await expect(saveFactChange(api, review)).rejects.toThrow(
      "The cleared values are saved, the new values are not. Something changed meanwhile. Check the values again.",
    );
  });

  test("a saved value is the same after it was taken apart", () => {
    const again: Array<[string, (text: string) => string, string[]]> = [
      [
        "traffic.quota.total",
        (text) => writeAmount(readAmount(text, "TB")),
        ["", "-1", "4TB", "1.5GiB", "500MB", "3000000000000"],
      ],
      [
        "network.port_speed",
        (text) => writeAmount(readAmount(text, "Gbps")),
        ["", "1.5 Gbps", "400 Kbps"],
      ],
      [
        "billing.price",
        (text) => writePrice(readPrice(text, "USD")),
        ["", "-1", "29.90 CNY/m", "48.00 $/hy"],
      ],
      [
        "billing.cycle",
        (text) => writeRenewal(readRenewal(text)),
        ["", "15", "06-05"],
      ],
      [
        "traffic.reset_day",
        (text) => writeReset(readReset(text)),
        ["", "-1", "14 05:00", "31 00:00"],
      ],
      [
        "traffic.selectors",
        (text) => writeInterfaces(readInterfaces(text)),
        ["", "*", "eth0+tx,ens3", "tunnel:tun0+tx/rx"],
      ],
      [
        "network.rate.interfaces",
        (text) => writeInterfaces(readInterfaces(text)),
        ["[]", "eth0"],
      ],
      [
        "network.interfaces",
        (text) => writeInterfaces(readInterfaces(text)),
        ["eth0,ens*"],
      ],
    ];
    for (const [key, roundTrip, texts] of again) {
      for (const text of texts) {
        const plain = text === "3000000000000" ? `${text}B` : text;
        expect(normalizeVpsRuleValue(key, roundTrip(text)), key).toBe(plain);
      }
    }
    // Naming the counted interfaces is the default, and so is nothing.
    expect(writeInterfaces(readInterfaces("[traffic.selectors]"))).toBe("");
    // Both directions of an interface are all of it.
    expect(writeInterfaces(readInterfaces("eth0+rx,eth0+tx"))).toBe("eth0");
  });

  test("nothing chosen is a mistake, nothing entered is not set", () => {
    const none = { ...readInterfaces("eth0"), chosen: [] };
    expect(
      factChange({
        "traffic.selectors": { kind: "set", text: writeInterfaces(none) },
      }).problems,
    ).toEqual({ "traffic.selectors": expect.stringMatching(/^Choose 1 to 16/) });
    expect(writeInterfaces({ ...none, typed: "ens3, eth1+tx" })).toBe(
      "ens3,eth1+tx",
    );
    expect(writeAmount({ amount: " ", unit: "GB" })).toBe("");
    expect(writePrice({ amount: "", currency: "EUR", period: "y" })).toBe("");
    expect(writeReset({ day: "", hour: "05", never: false })).toBe("");
    expect(pricePeriod("29.90 CNY/hy")).toBe("hy");
    expect(pricePeriod("-1")).toBeNull();
    expect(pricePeriod("")).toBeNull();
  });

  test("the next reset is the one the control plane works out", () => {
    const next = (text: string, now: string) =>
      nextReset(text, new Date(now))?.toISOString() ?? null;
    expect(next("14 05:00", "2026-12-29T00:00:00Z")).toBe(
      "2027-01-14T05:00:00.000Z",
    );
    expect(next("31 16:00", "2026-02-10T00:00:00Z")).toBe(
      "2026-02-28T16:00:00.000Z",
    );
    // At the very moment a new period begins, the next one is a month away.
    expect(next("31 16:00", "2026-12-31T16:00:00Z")).toBe(
      "2027-01-31T16:00:00.000Z",
    );
    for (const text of ["", "-1", "33 00:00", "x 00:00"]) {
      expect(next(text, "2026-12-29T00:00:00Z")).toBeNull();
    }
  });

  test("saved values read as people say them", () => {
    const said: Array<[string, string | null, string]> = [
      ["billing.cycle", "15", "Day 15"],
      ["billing.cycle", "06-05", "June 5"],
      ["billing.price", "-1", "Hidden"],
      ["billing.price", "29.90 CNY/m", "29.90 CNY/m"],
      ["network.interfaces", "eth0,ens*", "eth0, ens*"],
      ["network.rate.interfaces", "[]", "None"],
      ["network.rate.interfaces", "[traffic.selectors]", "Same as counted"],
      ["traffic.quota.total", "4TB", "4 TB"],
      ["traffic.quota.total", "-1", "Unlimited"],
      ["traffic.reset_day", "14 05:00", "Day 14, 05:00 UTC"],
      ["traffic.reset_day", "-1", "Never"],
      ["traffic.selectors", "*", "All"],
      ["traffic.selectors", "eth0+tx,tunnel:tun0", "eth0 sent, tun0"],
      ["traffic.selectors", null, "Not set"],
    ];
    for (const [key, value, text] of said) {
      expect(factText(key, value), `${key} ${value}`).toBe(text);
    }
  });

  test("names the alert rules that read a value", () => {
    const policies = [
      {
        enabled: true,
        id: "policy",
        name: "Quota",
        rules: [
          {
            enabled: true,
            id: "rule-1",
            name: "Almost used up",
            resolve_condition_expression: null,
            trigger_condition_expression: "vps.rules:traffic.quota.total > 1TB",
          },
          {
            enabled: true,
            id: "rule-2",
            name: "Offline",
            resolve_condition_expression: null,
            trigger_condition_expression: "status == offline",
          },
        ],
      },
    ] as unknown as FleetAlertPolicyRecord[];
    expect(
      alertRulesUsing(policies, ["traffic.quota.total"]).map((use) => use.ruleName),
    ).toEqual(["Almost used up"]);
    expect(alertRulesUsing(policies, [])).toEqual([]);
  });
});
