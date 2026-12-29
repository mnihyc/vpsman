import type { ConfigurationBehavior, JsonValue } from "../../types";
import { absolutePathProblem } from "./agentSettings";
import { asObject, type JsonObject } from "./jsonPaths";
import { formatDuration, formatSize } from "./units";

/**
 * A preset answers "how does the agent do this?" for one behavior. This file
 * holds the shape of each answer: starting values, checks and plain words.
 */
export const BEHAVIORS: readonly ConfigurationBehavior[] = [
  "host_metrics",
  "latency_probe",
  "ospf_update_command",
  "process_inventory",
  "user_sessions",
  "command_execution",
];

const BEHAVIOR_TEXT: Record<
  ConfigurationBehavior,
  { detail: string; label: string }
> = {
  command_execution: {
    detail: "Shell, environment and terminal for commands you run",
    label: "Running commands",
  },
  host_metrics: {
    detail: "Where CPU, memory, disk and network numbers come from",
    label: "Host metrics",
  },
  latency_probe: {
    detail: "The program that checks ping targets and tunnels",
    label: "Ping",
  },
  ospf_update_command: {
    detail: "Commands that read and change the OSPF cost of a tunnel",
    label: "OSPF cost",
  },
  process_inventory: {
    detail: "How the list of running processes is read",
    label: "Process list",
  },
  user_sessions: {
    detail: "How logged-in users are listed",
    label: "Logged-in users",
  },
};

export function behaviorLabel(behavior: ConfigurationBehavior): string {
  return BEHAVIOR_TEXT[behavior].label;
}

export function behaviorDetail(behavior: ConfigurationBehavior): string {
  return BEHAVIOR_TEXT[behavior].detail;
}

export function isBehavior(value: string): value is ConfigurationBehavior {
  return (BEHAVIORS as readonly string[]).includes(value);
}

/* Starting values -------------------------------------------------------------- */

const PROC_PATHS = {
  hostname_file: "/etc/hostname",
  os_release_file: "/etc/os-release",
  proc_root: "/proc",
  sys_class_net_dir: "/sys/class/net",
};

export function defaultDefinition(behavior: ConfigurationBehavior): JsonObject {
  switch (behavior) {
    case "host_metrics":
      return { source: "linux_procfs", ...PROC_PATHS };
    case "latency_probe":
      return { source: "linux_ping_preset" };
    case "ospf_update_command":
      return {
        contract_version: 2,
        status_command: defaultCommand(
          "/opt/operator/routing-cost",
          "status",
          "--plan-id",
          "{plan_id}",
          "--interface",
          "{interface}",
          "--side",
          "{endpoint_side}",
        ),
        update_command: defaultCommand(
          "/opt/operator/routing-cost",
          "apply",
          "--plan-id",
          "{plan_id}",
          "--interface",
          "{interface}",
          "--side",
          "{endpoint_side}",
          "--cost",
          "{desired_cost}",
        ),
      };
    case "process_inventory":
      return { proc_root: "/proc", source: "linux_procfs" };
    case "user_sessions":
      return { source: "linux_w_who_preset" };
    case "command_execution":
      return {
        environment_keep: [],
        environment_policy: "inherit",
        environment_set: {},
        process_cleanup: "process_group",
        pty_policy: "native_pty",
        shell_script_argv: ["/bin/sh", "-lc"],
        working_directory: null,
      };
  }
}

/** Starting values after another source is chosen for the same behavior. */
export function definitionForSource(
  behavior: ConfigurationBehavior,
  source: string,
): JsonObject {
  if (behavior === "host_metrics") {
    if (source === "linux_procfs") return { source, ...PROC_PATHS };
    if (source === "custom_command") {
      return { custom_metrics_command: defaultCommand(), source };
    }
    return {
      source,
      ...PROC_PATHS,
      custom_metrics_command: defaultCommand(),
    };
  }
  if (behavior === "latency_probe") {
    return source === "configured_ping_argv"
      ? { probe_ping_argv: ["/usr/bin/ping"], source }
      : { source };
  }
  if (behavior === "process_inventory") {
    return source === "custom_command"
      ? { process_inventory_command: defaultCommand(), source }
      : { proc_root: "/proc", source };
  }
  if (behavior === "user_sessions") {
    return source === "custom_command"
      ? { source, user_sessions_command: defaultCommand() }
      : { source };
  }
  return defaultDefinition(behavior);
}

function defaultCommand(...argv: string[]): JsonObject {
  return { argv, max_output_bytes: 16384, max_timeout_secs: 5 };
}

export type SourceOption = { detail: string; label: string; value: string };

export function sourceOptions(
  behavior: ConfigurationBehavior,
): readonly SourceOption[] {
  switch (behavior) {
    case "host_metrics":
      return [
        {
          detail: "Reads the files below /proc and /sys",
          label: "Linux system files",
          value: "linux_procfs",
        },
        {
          detail: "Your program prints all numbers",
          label: "Own command",
          value: "custom_command",
        },
        {
          detail: "Your program adds to or replaces single numbers",
          label: "System files and own command",
          value: "linux_procfs_and_custom_command",
        },
      ];
    case "latency_probe":
      return [
        {
          detail: "Uses the ping program of the system",
          label: "Linux ping",
          value: "linux_ping_preset",
        },
        {
          detail: "Another ping program or fixed arguments",
          label: "Own ping program",
          value: "configured_ping_argv",
        },
      ];
    case "process_inventory":
      return [
        {
          detail: "Reads the files below /proc",
          label: "Linux system files",
          value: "linux_procfs",
        },
        {
          detail: "Your program prints the list",
          label: "Own command",
          value: "custom_command",
        },
      ];
    case "user_sessions":
      return [
        {
          detail: "Uses the programs w and who",
          label: "Linux w and who",
          value: "linux_w_who_preset",
        },
        {
          detail: "Your program prints the list",
          label: "Own command",
          value: "custom_command",
        },
      ];
    default:
      return [];
  }
}

/** The field that holds the operator's own command for this source, if any. */
export function commandField(
  behavior: ConfigurationBehavior,
  source: string,
): string | null {
  if (
    behavior === "host_metrics" &&
    ["custom_command", "linux_procfs_and_custom_command"].includes(source)
  ) {
    return "custom_metrics_command";
  }
  if (behavior === "process_inventory" && source === "custom_command") {
    return "process_inventory_command";
  }
  if (behavior === "user_sessions" && source === "custom_command") {
    return "user_sessions_command";
  }
  return null;
}

/** Folders and files the chosen source reads. */
export function pathFields(
  behavior: ConfigurationBehavior,
  source: string,
): ReadonlyArray<{ key: string; label: string }> {
  if (
    behavior === "host_metrics" &&
    ["linux_procfs", "linux_procfs_and_custom_command"].includes(source)
  ) {
    return [
      { key: "proc_root", label: "proc folder" },
      { key: "sys_class_net_dir", label: "Network devices folder" },
      { key: "hostname_file", label: "Hostname file" },
      { key: "os_release_file", label: "OS release file" },
    ];
  }
  return behavior === "process_inventory" && source === "linux_procfs"
    ? [{ key: "proc_root", label: "proc folder" }]
    : [];
}

export const ENVIRONMENT_CHOICES = [
  { label: "Everything the agent has", value: "inherit" },
  { label: "Only a basic PATH", value: "minimal_path" },
  { label: "Nothing", value: "clean" },
] as const;

export const TERMINAL_CHOICES = [
  { label: "Real terminal when asked for", value: "native_pty" },
  { label: "Never", value: "disabled" },
] as const;

export const CLEANUP_CHOICES = [
  { label: "The command and everything it started", value: "process_group" },
  { label: "Only the command itself", value: "direct_child" },
] as const;

/* Text while typing --------------------------------------------------------------- */

/** Lists are typed as text, one entry per line, and kept as typed. */
export type DefinitionText = Record<string, string>;

export function definitionText(definition: JsonObject): DefinitionText {
  const lines = (value: JsonValue | undefined) => strings(value).join("\n");
  const command = (key: string) => lines(asObject(definition[key]).argv);
  return {
    "custom_metrics_command.argv": command("custom_metrics_command"),
    environment_keep: lines(definition.environment_keep),
    environment_set: Object.entries(asObject(definition.environment_set))
      .map(([key, value]) => `${key}=${typeof value === "string" ? value : ""}`)
      .join("\n"),
    probe_ping_argv: lines(definition.probe_ping_argv),
    "process_inventory_command.argv": command("process_inventory_command"),
    shell_script_argv: lines(definition.shell_script_argv),
    "status_command.argv": command("status_command"),
    "update_command.argv": command("update_command"),
    "user_sessions_command.argv": command("user_sessions_command"),
  };
}

export type BuiltDefinition =
  | { definition: JsonObject; error: null }
  | { definition: null; error: string };

/** Joins the form values and the typed lists into what is sent. */
export function buildDefinition(
  behavior: ConfigurationBehavior,
  definition: JsonObject,
  text: DefinitionText,
): BuiltDefinition {
  const candidate = { ...definition };
  if (behavior === "ospf_update_command") {
    for (const key of ["status_command", "update_command"]) {
      candidate[key] = {
        ...defaultCommand(),
        ...asObject(candidate[key]),
        argv: textLines(text[`${key}.argv`]),
      };
    }
    return { definition: candidate, error: null };
  }
  if (behavior === "command_execution") {
    candidate.shell_script_argv = textLines(text.shell_script_argv);
    candidate.environment_keep = textLines(text.environment_keep);
    const variables = environmentVariables(text.environment_set ?? "");
    if (variables.error !== null) {
      return { definition: null, error: variables.error };
    }
    candidate.environment_set = variables.value;
    return { definition: candidate, error: null };
  }
  const source = string(candidate.source);
  if (behavior === "latency_probe" && source === "configured_ping_argv") {
    candidate.probe_ping_argv = textLines(text.probe_ping_argv);
  }
  const command = commandField(behavior, source);
  if (command) {
    candidate[command] = {
      ...asObject(candidate[command]),
      argv: textLines(text[`${command}.argv`]),
    };
  }
  return { definition: candidate, error: null };
}

/** Empty lines at the end belong to typing. One in between is a mistake. */
function textLines(value = ""): string[] {
  const lines = value.split("\n");
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function environmentVariables(
  text: string,
): { error: null; value: JsonObject } | { error: string; value: null } {
  const value: JsonObject = {};
  for (const [index, line] of textLines(text).entries()) {
    const number = index + 1;
    if (line === "") {
      return {
        error: `Variables, line ${number} is empty. Remove it or enter NAME=value.`,
        value: null,
      };
    }
    const separator = line.indexOf("=");
    if (separator <= 0) {
      return {
        error: `Variables, line ${number} must look like NAME=value.`,
        value: null,
      };
    }
    const name = line.slice(0, separator);
    if (Object.prototype.hasOwnProperty.call(value, name)) {
      return {
        error: `Variables, line ${number} sets ${name} a second time.`,
        value: null,
      };
    }
    value[name] = line.slice(separator + 1);
  }
  return { error: null, value };
}

/* Checks --------------------------------------------------------------------------- */

const MAX_NAMES = 64;
const MAX_TEXT_BYTES = 4096;

/** The first problem as a sentence that names the field, or null. */
export function definitionProblem(
  behavior: ConfigurationBehavior,
  definition: JsonObject,
): string | null {
  if (behavior === "ospf_update_command") {
    if (definition.contract_version !== 2) {
      return "OSPF commands must use version 2 of the contract.";
    }
    return (
      boundedCommandProblem(definition.status_command, "Read the cost") ??
      boundedCommandProblem(definition.update_command, "Change the cost")
    );
  }
  if (behavior === "command_execution") return executionProblem(definition);

  const source = string(definition.source);
  if (!sourceOptions(behavior).some((option) => option.value === source)) {
    return `Choose a source for ${behaviorLabel(behavior).toLowerCase()}.`;
  }
  for (const { key, label } of pathFields(behavior, source)) {
    const problem = pathProblem(string(definition[key]), label);
    if (problem) return problem;
  }
  if (behavior === "latency_probe" && source === "configured_ping_argv") {
    return argvProblem(definition.probe_ping_argv, "Ping program");
  }
  const command = commandField(behavior, source);
  return command
    ? boundedCommandProblem(definition[command], "Own command")
    : null;
}

function executionProblem(definition: JsonObject): string | null {
  const shell = argvProblem(definition.shell_script_argv, "Shell");
  if (shell) return shell;
  const folder = definition.working_directory;
  if (folder !== null) {
    if (typeof folder !== "string") {
      return "Working folder must be a full path or stay empty.";
    }
    const problem = pathProblem(folder, "Working folder");
    if (problem) return problem;
  }
  if (!isChoice(ENVIRONMENT_CHOICES, definition.environment_policy)) {
    return "Choose which variables a command can see.";
  }
  if (!isChoice(TERMINAL_CHOICES, definition.pty_policy)) {
    return "Choose whether commands may use a terminal.";
  }
  if (!isChoice(CLEANUP_CHOICES, definition.process_cleanup)) {
    return "Choose what is stopped with a command.";
  }
  const keep = definition.environment_keep;
  if (!Array.isArray(keep) || keep.some((name) => typeof name !== "string")) {
    return "Variables to keep must be names, one per line.";
  }
  if (keep.length > MAX_NAMES) {
    return `Keep at most ${MAX_NAMES} variables.`;
  }
  for (const name of keep as string[]) {
    const problem = variableNameProblem(name);
    if (problem) return problem;
  }
  const set = definition.environment_set;
  if (!set || typeof set !== "object" || Array.isArray(set)) {
    return "Variables must look like NAME=value, one per line.";
  }
  const entries = Object.entries(set);
  if (entries.length > MAX_NAMES) {
    return `Set at most ${MAX_NAMES} variables.`;
  }
  for (const [name, value] of entries) {
    const problem = variableNameProblem(name);
    if (problem) return problem;
    if (
      typeof value !== "string" ||
      value.includes("\0") ||
      byteLength(value) > MAX_TEXT_BYTES
    ) {
      return `The value of ${name} can have at most ${MAX_TEXT_BYTES} bytes.`;
    }
  }
  return null;
}

function boundedCommandProblem(
  value: JsonValue | undefined,
  label: string,
): string | null {
  const command = asObject(value);
  const argv = argvProblem(command.argv, label);
  if (argv) return argv;
  if (!isWholeNumber(command.max_timeout_secs, 1, 120)) {
    return `${label}: the time limit must be 1 to 120 seconds.`;
  }
  if (!isWholeNumber(command.max_output_bytes, 1024, 65536)) {
    return `${label}: the output limit must be 1 to 64 KiB.`;
  }
  return null;
}

function argvProblem(
  value: JsonValue | undefined,
  label: string,
): string | null {
  if (!Array.isArray(value) || value.some((part) => typeof part !== "string")) {
    return `${label}: enter one argument per line.`;
  }
  const argv = value as string[];
  if (argv.length === 0) return `${label}: enter the full path of the program.`;
  if (argv.length > 32) return `${label}: use at most 32 lines.`;
  const line = argv.findIndex(
    (part) =>
      part.length === 0 ||
      part.includes("\0") ||
      byteLength(part) > MAX_TEXT_BYTES,
  );
  if (line >= 0) return `${label}: line ${line + 1} is empty or too long.`;
  if (!argv[0].startsWith("/")) {
    return `${label}: the first line must be a full path that starts with /.`;
  }
  return hasControlCharacter(argv[0])
    ? `${label}: remove the control characters from the first line.`
    : null;
}

function pathProblem(value: string, label: string): string | null {
  if (byteLength(value) > MAX_TEXT_BYTES) return `${label} is too long.`;
  const problem = hasControlCharacter(value)
    ? "Remove the control characters."
    : absolutePathProblem(value);
  return problem ? `${label}: ${problem[0].toLowerCase()}${problem.slice(1)}` : null;
}

function variableNameProblem(name: string): string | null {
  return /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name)
    ? null
    : `${name || "An empty line"} is not a variable name. Use letters, numbers and _, and do not start with a number.`;
}

function hasControlCharacter(value: string): boolean {
  return /[\u0000-\u001f\u007f-\u009f]/.test(value);
}

function isWholeNumber(
  value: JsonValue | undefined,
  min: number,
  max: number,
): boolean {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
  );
}

function isChoice(
  choices: ReadonlyArray<{ value: string }>,
  value: JsonValue | undefined,
): boolean {
  return choices.some((choice) => choice.value === value);
}

/* Reading a definition --------------------------------------------------------------- */

export type DefinitionFact = {
  /** Program, path or name: shown in the code font. */
  code?: boolean;
  label: string;
  value: string;
};

/** What a preset does, line by line, without the JSON. */
export function definitionFacts(
  behavior: ConfigurationBehavior,
  definition: JsonObject,
): DefinitionFact[] {
  const facts: DefinitionFact[] = [];
  const add = (label: string, value: string, code = false) => {
    if (value) facts.push({ code, label, value });
  };
  const addCommand = (label: string, value: JsonValue | undefined) => {
    const command = asObject(value);
    add(label, strings(command.argv).join(" "), true);
    if (
      typeof command.max_timeout_secs === "number" &&
      typeof command.max_output_bytes === "number"
    ) {
      add(
        "Limits",
        `${formatDuration(command.max_timeout_secs)}, ${formatSize(command.max_output_bytes)} of output`,
      );
    }
  };

  if (behavior === "ospf_update_command") {
    addCommand("Read the cost", definition.status_command);
    addCommand("Change the cost", definition.update_command);
    return facts;
  }
  if (behavior === "command_execution") {
    add("Shell", strings(definition.shell_script_argv).join(" "), true);
    add("Working folder", string(definition.working_directory), true);
    add(
      "Variables a command can see",
      choiceLabel(ENVIRONMENT_CHOICES, definition.environment_policy),
    );
    add("Also kept", strings(definition.environment_keep).join(", "), true);
    add(
      "Set for every command",
      Object.keys(asObject(definition.environment_set)).join(", "),
      true,
    );
    add("Terminal", choiceLabel(TERMINAL_CHOICES, definition.pty_policy));
    add(
      "Stopped with a command",
      choiceLabel(CLEANUP_CHOICES, definition.process_cleanup),
    );
    return facts;
  }
  const source = string(definition.source);
  const option = sourceOptions(behavior).find((entry) => entry.value === source);
  add("Source", option?.label ?? source);
  for (const { key, label } of pathFields(behavior, source)) {
    add(label, string(definition[key]), true);
  }
  add("Ping program", strings(definition.probe_ping_argv).join(" "), true);
  const command = commandField(behavior, source);
  if (command) addCommand("Own command", definition[command]);
  return facts;
}

function choiceLabel(
  choices: ReadonlyArray<{ label: string; value: string }>,
  value: JsonValue | undefined,
): string {
  return (
    choices.find((choice) => choice.value === value)?.label ?? string(value)
  );
}

function string(value: JsonValue | undefined): string {
  return typeof value === "string" ? value : "";
}

function strings(value: JsonValue | undefined): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}
