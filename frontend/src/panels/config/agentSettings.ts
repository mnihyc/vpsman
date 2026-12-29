import type { JsonValue, RuntimeConfigFieldSchemaRecord } from "../../types";
import {
  formatSettingValue,
  settingMatches,
  type SettingSpec,
} from "./settingValues";

/**
 * Everything an operator can set per server, in words people use. The API
 * sends only key names, so names, units, ranges and defaults live here. They
 * mirror `crates/common/src/config/config_models.rs` and `config_validation.rs`.
 */
export type AgentSettingGroup = "backups" | "monitoring" | "network" | "other" | "updates";

export type AgentSetting = SettingSpec & { group: AgentSettingGroup };

export const AGENT_SETTING_GROUPS: ReadonlyArray<{
  id: AgentSettingGroup;
  title: string;
}> = [
  { id: "monitoring", title: "Monitoring" },
  { id: "updates", title: "Automatic agent updates" },
  { id: "backups", title: "Backups" },
  { id: "network", title: "Tunnels and network tools" },
  { id: "other", title: "Other" },
];

const MIB = 1024 ** 2;
const HOUR = 3_600;
const DAY = 24 * HOUR;

export const AGENT_SETTINGS: readonly AgentSetting[] = [
  {
    defaultValue: 15,
    group: "monitoring",
    help: "Ping targets and tunnel checks can make a server report more often than this.",
    key: "telemetry_interval_secs",
    keywords: "telemetry interval cpu memory",
    kind: "duration",
    max: HOUR,
    min: 5,
    name: "Send metrics every",
  },
  {
    defaultValue: true,
    group: "monitoring",
    key: "network.latency_monitoring_enabled",
    keywords: "ping probe",
    kind: "switch",
    name: "Check tunnel latency",
  },
  {
    defaultValue: 60,
    group: "monitoring",
    key: "network.latency_monitoring_interval_secs",
    keywords: "ping probe interval",
    kind: "duration",
    max: HOUR,
    min: 15,
    name: "Check latency every",
  },
  {
    defaultValue: 3,
    group: "monitoring",
    help: "After this many failed latency checks in a row a tunnel counts as down.",
    key: "network.latency_down_windows",
    keywords: "threshold down unreachable",
    kind: "number",
    max: 60,
    min: 1,
    name: "Failed checks until a tunnel is down",
    unit: "checks",
  },
  {
    defaultValue: true,
    group: "monitoring",
    key: "network.runtime_status_telemetry_enabled",
    keywords: "telemetry runtime",
    kind: "switch",
    name: "Report tunnel status",
  },
  {
    defaultValue: 60,
    group: "monitoring",
    key: "network.runtime_status_telemetry_interval_secs",
    keywords: "telemetry runtime interval",
    kind: "duration",
    max: HOUR,
    min: 15,
    name: "Report tunnel status every",
  },
  {
    defaultValue: false,
    group: "updates",
    help: "The agent looks for new versions by itself, without a job from the console.",
    key: "update.unmanaged_enabled",
    keywords: "self-update autonomous",
    kind: "switch",
    name: "Update the agent automatically",
  },
  {
    check: updateSourceProblem,
    defaultValue:
      "https://github.com/mnihyc/vpsman/releases/latest/download/version.json",
    group: "updates",
    help: "Address of the version file the agent reads.",
    key: "update.unmanaged_version_url",
    keywords: "manifest release version url",
    kind: "text",
    name: "Update source",
  },
  {
    defaultValue: DAY,
    group: "updates",
    key: "update.unmanaged_interval_secs",
    keywords: "interval",
    kind: "duration",
    max: 7 * DAY,
    min: 300,
    name: "Look for updates every",
  },
  {
    defaultValue: DAY,
    group: "updates",
    help: "Spreads the checks, so that not all servers update at the same moment.",
    key: "update.unmanaged_jitter_secs",
    keywords: "jitter spread",
    kind: "duration",
    max: 7 * DAY,
    min: 0,
    name: "Random extra delay up to",
  },
  {
    defaultValue: true,
    group: "updates",
    key: "update.unmanaged_activate",
    keywords: "activate switch",
    kind: "switch",
    name: "Install updates that are found",
  },
  {
    defaultValue: true,
    group: "updates",
    key: "update.unmanaged_restart_agent",
    keywords: "restart",
    kind: "switch",
    name: "Restart the agent after an update",
  },
  {
    defaultValue: MIB,
    group: "backups",
    key: "backup.max_uncompressed_bytes",
    keywords: "limit size",
    kind: "size",
    max: 16 * MIB,
    min: 1,
    name: "Largest backup before compression",
  },
  {
    defaultValue: 2 * MIB,
    group: "backups",
    help: "Cannot be smaller than the limit before compression.",
    key: "backup.max_archive_bytes",
    keywords: "limit size compressed",
    kind: "size",
    max: 32 * MIB,
    min: 1,
    name: "Largest backup file",
  },
  {
    defaultValue: false,
    group: "network",
    help: "Always on while the server has tunnels.",
    key: "network.apply_enabled",
    keywords: "tunnel apply",
    kind: "switch",
    name: "Allow network changes",
  },
  {
    defaultValue: false,
    group: "network",
    help: "The agent repairs tunnels that differ from their plan. Always on while the server has tunnels.",
    key: "network.runtime_reconcile_enabled",
    keywords: "reconcile repair drift",
    kind: "switch",
    name: "Keep tunnels as planned",
  },
  {
    choices: [
      { label: "Skip network changes", value: "skip" },
      { label: "Try custom adapters only", value: "try_custom_adapters" },
      { label: "Try every change", value: "try_all" },
    ],
    defaultValue: "skip",
    group: "network",
    help: "What the agent does with network changes when it does not run as root.",
    key: "network.runtime_unprivileged_mutation_policy",
    keywords: "root unprivileged policy",
    kind: "choice",
    name: "Without root rights",
  },
  {
    check: absolutePathProblem,
    defaultValue: "/",
    group: "network",
    help: "Network files are read and written below this folder. Leave it at / on a normal server.",
    key: "network.root_dir",
    keywords: "folder directory prefix",
    kind: "text",
    name: "Root folder",
  },
  {
    defaultValue: ["/sbin/ip"],
    group: "network",
    key: "network.runtime_ip_argv",
    keywords: "iproute2 path",
    kind: "command",
    name: "ip command",
  },
  {
    defaultValue: ["/sbin/tc"],
    group: "network",
    key: "network.runtime_tc_argv",
    keywords: "traffic control path",
    kind: "command",
    name: "tc command",
  },
  {
    defaultValue: ["/usr/bin/wg"],
    group: "network",
    key: "network.runtime_wg_argv",
    keywords: "wireguard path",
    kind: "command",
    name: "wg command",
  },
  {
    defaultValue: ["/usr/sbin/openvpn"],
    group: "network",
    key: "network.runtime_openvpn_argv",
    keywords: "vpn path",
    kind: "command",
    name: "openvpn command",
  },
  {
    defaultValue: 10,
    group: "network",
    key: "network.runtime_command_timeout_secs",
    keywords: "timeout",
    kind: "duration",
    max: 120,
    min: 1,
    name: "Time limit for network commands",
  },
  {
    defaultValue: 16 * 1024,
    group: "network",
    key: "network.runtime_command_max_output_bytes",
    keywords: "output",
    kind: "size",
    max: 64 * 1024,
    min: 1024,
    name: "Output limit for network commands",
  },
  {
    defaultValue: 5,
    group: "network",
    key: "network.status_probe_timeout_secs",
    keywords: "timeout probe",
    kind: "duration",
    max: 30,
    min: 1,
    name: "Time limit for status checks",
  },
  {
    defaultValue: 16 * 1024,
    group: "network",
    key: "network.status_probe_max_output_bytes",
    keywords: "output probe",
    kind: "size",
    max: 64 * 1024,
    min: 1024,
    name: "Output limit for status checks",
  },
];

const SETTING_BY_KEY = new Map(AGENT_SETTINGS.map((spec) => [spec.key, spec]));

export function agentSetting(key: string): AgentSetting | undefined {
  return SETTING_BY_KEY.get(key);
}

/** A name for any path, including ones owned by a preset or by Network. */
export function settingName(key: string): string {
  return SETTING_BY_KEY.get(key)?.name ?? readableKey(key);
}

export function agentValueText(
  key: string,
  value: JsonValue | null | undefined,
): string {
  return formatSettingValue(
    SETTING_BY_KEY.get(key) ?? { kind: "text" },
    value ?? undefined,
  );
}

/**
 * The settings of one server, in reading order. Fields this console does not
 * know yet still appear, under "Other", with what the API says about them.
 */
export function agentSettingsFor(
  schema: readonly RuntimeConfigFieldSchemaRecord[],
): AgentSetting[] {
  const known = new Set(schema.map((field) => field.path));
  return [
    ...AGENT_SETTINGS.filter((spec) => known.has(spec.key)),
    ...schema
      .filter((field) => field.editable && !SETTING_BY_KEY.has(field.path))
      .map(settingFromSchema),
  ];
}

export function filterAgentSettings(
  settings: readonly AgentSetting[],
  query: string,
): AgentSetting[] {
  return settings.filter((spec) => settingMatches(spec, query));
}

function settingFromSchema(field: RuntimeConfigFieldSchemaRecord): AgentSetting {
  return {
    choices: field.enum_values.length
      ? field.enum_values.map((value) => ({ label: readableKey(value), value }))
      : undefined,
    group: "other",
    key: field.path,
    kind: field.enum_values.length
      ? "choice"
      : field.value_type === "boolean"
        ? "switch"
        : field.value_type === "integer" || field.value_type === "number"
          ? field.unit === "seconds"
            ? "duration"
            : field.unit === "bytes"
              ? "size"
              : "number"
          : field.value_type === "array"
            ? "list"
            : "text",
    name: readableKey(field.path),
  };
}

function readableKey(key: string): string {
  const words = key
    .split(".")
    .pop()!
    .replace(/_(secs|bytes|argv)$/, "")
    .replace(/_/g, " ");
  return words ? words[0].toUpperCase() + words.slice(1) : key;
}

/** Checks that need more than one setting, by the key they belong to. */
export function combinedProblems(
  valueOf: (key: string) => JsonValue | undefined,
): Record<string, string> {
  const before = valueOf("backup.max_uncompressed_bytes");
  const after = valueOf("backup.max_archive_bytes");
  return typeof before === "number" &&
    typeof after === "number" &&
    after < before
    ? {
        "backup.max_archive_bytes":
          "Cannot be smaller than the largest backup before compression.",
      }
    : {};
}

export function absolutePathProblem(value: string): string | null {
  if (!value.startsWith("/")) return "Enter a full path that starts with /.";
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    return "Remove the control characters.";
  }
  return value.split("/").some((part) => part === "." || part === "..")
    ? "Remove the . or .. parts from the path."
    : null;
}

function updateSourceProblem(value: string): string | null {
  const url = value.trim();
  if (url.length > 2048) return "Use at most 2048 characters.";
  if (/^https:\/\/\S+$/.test(url) || /^file:\/\/\/\S*$/.test(url)) return null;
  if (/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/.test(url)) {
    return null;
  }
  return url.startsWith("http://")
    ? "Plain http is only allowed for this machine itself. Use https."
    : "Enter an address that starts with https://.";
}
