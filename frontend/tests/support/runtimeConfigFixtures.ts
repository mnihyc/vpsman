import type { RuntimeConfigFieldSchemaRecord } from "../../src/types";

type Json = Record<string, unknown>;

/**
 * Agent settings as the control plane describes them. Written down from the
 * backend and not from the console, so that the two can be compared.
 *
 * Values: `AgentRuntimeConfig::default()` in
 * `crates/common/src/config/config_models.rs`, without the optional fields,
 * which are left out while they are empty.
 */
export const runtimeConfigDefaults = {
  backup: {
    max_archive_bytes: 2 * 1024 * 1024,
    max_uncompressed_bytes: 1024 * 1024,
  },
  execution: {
    environment_policy: "inherit",
    process_cleanup: "process_group",
    process_inventory_source: "linux_procfs",
    process_proc_root: "/proc",
    pty_policy: "native_pty",
    shell_script_argv: ["/bin/sh", "-lc"],
    user_sessions_source: "linux_w_who_preset",
  },
  network: {
    apply_enabled: false,
    latency_down_windows: 3,
    latency_monitoring_enabled: true,
    latency_monitoring_interval_secs: 60,
    port_forwarding: { desired_hash: "", rules: [], schema_version: 1 },
    probe_ping_argv: [],
    root_dir: "/",
    runtime_command_max_output_bytes: 16 * 1024,
    runtime_command_timeout_secs: 10,
    runtime_ip_argv: ["/sbin/ip"],
    runtime_openvpn_argv: ["/usr/sbin/openvpn"],
    runtime_reconcile_enabled: false,
    runtime_status_telemetry_enabled: true,
    runtime_status_telemetry_interval_secs: 60,
    runtime_tc_argv: ["/sbin/tc"],
    runtime_unprivileged_mutation_policy: "skip",
    runtime_wg_argv: ["/usr/bin/wg"],
    status_probe_max_output_bytes: 16 * 1024,
    status_probe_timeout_secs: 5,
  },
  telemetry: {
    hostname_file: "/etc/hostname",
    os_release_file: "/etc/os-release",
    proc_root: "/proc",
    source: "linux_procfs",
    sys_class_net_dir: "/sys/class/net",
  },
  telemetry_interval_secs: 15,
  update: {
    unmanaged_activate: true,
    unmanaged_enabled: false,
    unmanaged_interval_secs: 24 * 60 * 60,
    unmanaged_jitter_secs: 24 * 60 * 60,
    unmanaged_restart_agent: true,
    unmanaged_version_url:
      "https://github.com/mnihyc/vpsman/releases/latest/download/version.json",
  },
};

/** Fields the control plane decides on servers that have a tunnel. */
export const runtimeTunnelForcedFields = [
  "network.apply_enabled",
  "network.runtime_reconcile_enabled",
  "network.runtime_status_telemetry_enabled",
];

const ENUM_VALUES: Record<string, string[]> = {
  "execution.environment_policy": ["inherit", "clean", "minimal_path"],
  "execution.process_cleanup": ["process_group", "direct_child"],
  "execution.process_inventory_source": ["linux_procfs", "custom_command"],
  "execution.pty_policy": ["native_pty", "disabled"],
  "execution.user_sessions_source": ["linux_w_who_preset", "custom_command"],
  "network.runtime_unprivileged_mutation_policy": [
    "skip",
    "try_custom_adapters",
    "try_all",
  ],
  "telemetry.source": ["linux_procfs", "custom_command"],
};

const COMMAND_EXECUTION_FIELDS = [
  "execution.shell_script_argv",
  "execution.working_directory",
  "execution.environment_policy",
  "execution.environment_keep",
  "execution.pty_policy",
  "execution.process_cleanup",
  "execution.environment_set",
];

/**
 * One entry per field, by the rules of `runtime_config_field_policy` in
 * `crates/api/src/runtime/runtime_config_workspace.rs`.
 */
export function runtimeFieldSchema(): RuntimeConfigFieldSchemaRecord[] {
  // Optional fields are described although they are left out while empty.
  const shape = {
    ...runtimeConfigDefaults,
    execution: {
      ...runtimeConfigDefaults.execution,
      environment_keep: [],
      environment_set: {},
      process_inventory_command: {},
      user_sessions_command: {},
      working_directory: "",
    },
    network: {
      ...runtimeConfigDefaults.network,
      ospf_status_command: {},
      ospf_update_command: {},
      ping_targets: [],
      runtime_status_telemetry_plans: [],
    },
    telemetry: { ...runtimeConfigDefaults.telemetry, custom_metrics_command: {} },
  };
  const fields: RuntimeConfigFieldSchemaRecord[] = [];
  const collect = (value: unknown, path: string[]) => {
    if (path.length > 0) fields.push(describeField(path, value));
    if (value && typeof value === "object" && !Array.isArray(value)) {
      for (const key of Object.keys(value).sort()) {
        collect((value as Json)[key], [...path, key]);
      }
    }
  };
  collect(shape, []);
  return fields;
}

function describeField(
  segments: string[],
  value: unknown,
): RuntimeConfigFieldSchemaRecord {
  const path = segments.join(".");
  const section =
    value !== null && typeof value === "object" && !Array.isArray(value);
  const owner = ownedByPreset(path)
    ? "configuration_preset"
    : ownedByNetwork(path)
      ? "server"
      : "runtime_override";
  const editable = owner === "runtime_override" && !section;
  return {
    allowed_operations: !editable
      ? []
      : Array.isArray(value)
        ? ["set", "inherit", "append", "remove_item", "reorder"]
        : ["set", "inherit"],
    collection: Array.isArray(value) || path === "execution.environment_set",
    control:
      path === "execution.environment_set"
        ? "map"
        : section
          ? "section"
          : Array.isArray(value)
            ? "text_list"
            : typeof value === "boolean"
              ? "toggle"
              : typeof value === "number"
                ? "number"
                : "text",
    editable,
    enum_values: ENUM_VALUES[path] ?? [],
    label: segments[segments.length - 1]
      .split("_")
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(" "),
    owner,
    owner_link:
      owner === "configuration_preset"
        ? "/config/presets"
        : owner === "server"
          ? "/network"
          : null,
    path,
    pointer: `/${segments.join("/")}`,
    unit: path.endsWith("_secs")
      ? "seconds"
      : path.endsWith("_bytes")
        ? "bytes"
        : null,
    value_type: section
      ? "object"
      : Array.isArray(value)
        ? "array"
        : typeof value === "number"
          ? "integer"
          : typeof value,
  };
}

function ownedByPreset(path: string): boolean {
  return (
    path.startsWith("telemetry.") ||
    path === "network.probe_ping_argv" ||
    path.startsWith("network.ospf_") ||
    COMMAND_EXECUTION_FIELDS.includes(path) ||
    path.startsWith("execution.process_") ||
    path.startsWith("execution.user_sessions_")
  );
}

function ownedByNetwork(path: string): boolean {
  return [
    "network.runtime_status_telemetry_plans",
    "network.port_forwarding",
    "network.ping_targets",
  ].some((owned) => path === owned || path.startsWith(`${owned}.`));
}
