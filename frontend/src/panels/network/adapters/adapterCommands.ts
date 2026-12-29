import type {
  JsonValue,
  NetworkAdapterDefinitionRecord,
  NetworkAdapterKind,
  PortForwardRuleListItem,
  PortForwardRuleRecord,
  TunnelPlanRecord,
} from "../../../types";

/**
 * An adapter is a set of the operator's own commands. The control plane stores
 * them as one object per purpose; this file knows its shape and its limits.
 */
export type AdapterCommands = Record<string, JsonValue>;

export type AdapterPurpose = {
  /** Shown in the list and while choosing one. */
  label: string;
  /** What it is for, in one sentence. */
  text: string;
};

export const ADAPTER_PURPOSES: Record<NetworkAdapterKind, AdapterPurpose> = {
  port_forward: {
    label: "Forwards ports",
    text: "Your own service or load balancer handles a forwarding rule.",
  },
  routing_cost: {
    label: "Sets a routing cost",
    text: "Reads and sets the OSPF cost of a tunnel in your routing daemon.",
  },
  runtime_tunnel: {
    label: "Runs a tunnel",
    text: "Starts, stops and checks a tunnel that vpsman cannot run itself.",
  },
};

export const ADAPTER_KINDS = [
  "runtime_tunnel",
  "port_forward",
  "routing_cost",
] as const satisfies readonly NetworkAdapterKind[];

export type CommandField = {
  hint?: string;
  id: string;
  label: string;
  required: boolean;
};

export const COMMAND_FIELDS: Record<
  NetworkAdapterKind,
  readonly CommandField[]
> = {
  port_forward: [
    {
      hint: "Installs or updates the rule. Running it twice must be harmless.",
      id: "apply_command",
      label: "Apply",
      required: true,
    },
    {
      hint: "Takes the rule away. Running it twice must be harmless.",
      id: "remove_command",
      label: "Remove",
      required: true,
    },
    {
      hint: "Prints JSON with the state applied, absent or drifted. For applied it repeats the config_hash it was given.",
      id: "status_command",
      label: "Check",
      required: true,
    },
  ],
  routing_cost: [
    {
      hint: "Prints one number from 1 to 65535.",
      id: "status_command",
      label: "Read the cost",
      required: true,
    },
    {
      hint: "Sets the cost and reports a failure by its exit code. vpsman reads the cost again to be sure.",
      id: "update_command",
      label: "Set the cost",
      required: true,
    },
  ],
  runtime_tunnel: [
    {
      hint: "Exit code 0 means the tunnel is fine.",
      id: "status_command",
      label: "Check",
      required: true,
    },
    {
      hint: "Give Start, Restart or both.",
      id: "startup_command",
      label: "Start",
      required: false,
    },
    { id: "restart_command", label: "Restart", required: false },
    {
      hint: "Give Stop, Clean up or both.",
      id: "stop_command",
      label: "Stop",
      required: false,
    },
    { id: "cleanup_command", label: "Clean up", required: false },
    {
      hint: "Only needed for tunnels with traffic limits.",
      id: "traffic_limit_command",
      label: "Set traffic limits",
      required: false,
    },
  ],
};

/** Words in braces that are replaced before a command runs. */
export const COMMAND_PLACEHOLDERS: Record<NetworkAdapterKind, string[]> = {
  port_forward: ["{forwarding_type}", "{rule_config_json}"],
  routing_cost: ["{plan_id}", "{interface}", "{endpoint_side}", "{desired_cost}"],
  runtime_tunnel: [
    "{interface}",
    "{kind}",
    "{remote_underlay}",
    "{local_address}",
    "{prefix_len}",
    "{remote_address}",
  ],
};

export const DEFAULT_TIMEOUT_SECS = 30;
export const DEFAULT_OUTPUT_BYTES = 16_384;

export function commandOf(
  commands: AdapterCommands,
  field: string,
): Record<string, JsonValue> {
  return asObject(commands[field]);
}

export function argvOf(command: Record<string, JsonValue>): string[] {
  return Array.isArray(command.argv)
    ? command.argv.filter((item): item is string => typeof item === "string")
    : [];
}

export function numberOf(value: JsonValue | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** One line is one argument. An optional command without lines is dropped. */
export function withCommandLines(
  commands: AdapterCommands,
  field: CommandField,
  text: string,
): AdapterCommands {
  const argv = text === "" ? [] : text.split("\n");
  const next = { ...commands };
  if (argv.length === 0 && !field.required) {
    delete next[field.id];
    return next;
  }
  const command = commandOf(commands, field.id);
  next[field.id] = {
    argv,
    max_output_bytes: numberOf(command.max_output_bytes, DEFAULT_OUTPUT_BYTES),
    max_timeout_secs: numberOf(command.max_timeout_secs, DEFAULT_TIMEOUT_SECS),
  };
  return next;
}

export function withCommandLimit(
  commands: AdapterCommands,
  field: CommandField,
  limit: "max_output_bytes" | "max_timeout_secs",
  value: number,
): AdapterCommands {
  const command = commandOf(commands, field.id);
  return {
    ...commands,
    [field.id]: {
      ...command,
      argv: argvOf(command),
      max_output_bytes: numberOf(command.max_output_bytes, DEFAULT_OUTPUT_BYTES),
      max_timeout_secs: numberOf(command.max_timeout_secs, DEFAULT_TIMEOUT_SECS),
      [limit]: value,
    },
  };
}

/** Problems per command. Empty when the control plane will accept them. */
export function commandProblems(
  kind: NetworkAdapterKind,
  commands: AdapterCommands,
): Record<string, string> {
  const problems: Record<string, string> = {};
  for (const field of COMMAND_FIELDS[kind]) {
    if (!field.required && !hasCommand(commands, field.id)) continue;
    const problem = commandProblem(commandOf(commands, field.id));
    if (problem) problems[field.id] = problem;
  }
  if (kind === "runtime_tunnel") {
    if (
      !hasCommand(commands, "startup_command") &&
      !hasCommand(commands, "restart_command")
    ) {
      problems.startup_command = "Give a command for Start or for Restart";
    }
    if (
      !hasCommand(commands, "stop_command") &&
      !hasCommand(commands, "cleanup_command")
    ) {
      problems.stop_command = "Give a command for Stop or for Clean up";
    }
  }
  return problems;
}

export function hasCommand(commands: AdapterCommands, field: string): boolean {
  return argvOf(commandOf(commands, field)).length > 0;
}

function commandProblem(command: Record<string, JsonValue>): string | null {
  const argv = argvOf(command);
  if (argv.length === 0) return "This command is needed";
  if (argv.some((argument) => argument.length === 0)) {
    return "Remove the empty line. Every line is one argument";
  }
  if (!argv[0].startsWith("/")) {
    return "The first line is the full path of the program, starting with /";
  }
  const timeout = command.max_timeout_secs;
  if (
    typeof timeout !== "number" ||
    !Number.isInteger(timeout) ||
    timeout < 1 ||
    timeout > 120
  ) {
    return "The time limit is a whole number from 1 to 120 seconds";
  }
  const output = command.max_output_bytes;
  if (
    typeof output !== "number" ||
    !Number.isInteger(output) ||
    output < 1_024 ||
    output > 65_536
  ) {
    return "The output limit is a whole number from 1,024 to 65,536 bytes";
  }
  return null;
}

/** Only the fields the current contract for forwarding knows. */
function forwardingCommands(commands: AdapterCommands): AdapterCommands {
  return {
    apply_command: asObject(commands.apply_command),
    contract_version: 2,
    remove_command: asObject(commands.remove_command),
    status_command: asObject(commands.status_command),
  };
}

export function editableCommands(
  adapter: NetworkAdapterDefinitionRecord,
): AdapterCommands {
  const commands = asObject(adapter.definition);
  return adapter.adapter_kind === "port_forward"
    ? forwardingCommands(commands)
    : commands;
}

/** A working example to start from, so the shape of a command is clear. */
export function exampleCommands(kind: NetworkAdapterKind): AdapterCommands {
  const command = (...argv: string[]) => ({
    argv,
    max_output_bytes: DEFAULT_OUTPUT_BYTES,
    max_timeout_secs: DEFAULT_TIMEOUT_SECS,
  });
  if (kind === "port_forward") {
    const step = (action: string) =>
      command(
        "/opt/operator/port-forward-adapter",
        action,
        "{forwarding_type}",
        "{rule_config_json}",
      );
    return forwardingCommands({
      apply_command: step("apply"),
      remove_command: step("remove"),
      status_command: step("status"),
    });
  }
  if (kind === "routing_cost") {
    const tunnel = [
      "--plan-id",
      "{plan_id}",
      "--interface",
      "{interface}",
      "--side",
      "{endpoint_side}",
    ];
    return {
      contract_version: 2,
      status_command: command("/opt/operator/routing-cost", "status", ...tunnel),
      update_command: command(
        "/opt/operator/routing-cost",
        "apply",
        ...tunnel,
        "--cost",
        "{desired_cost}",
      ),
    };
  }
  return {
    cleanup_command: command(
      "/opt/operator/tunnel-adapter",
      "cleanup",
      "--interface",
      "{interface}",
    ),
    contract_version: 1,
    manager: "custom_adapter",
    startup_command: command(
      "/opt/operator/tunnel-adapter",
      "start",
      "--interface",
      "{interface}",
      "--kind",
      "{kind}",
      "--remote-underlay",
      "{remote_underlay}",
      "--local-address",
      "{local_address}/{prefix_len}",
      "--remote-address",
      "{remote_address}",
    ),
    status_command: command(
      "/opt/operator/tunnel-adapter",
      "status",
      "--interface",
      "{interface}",
    ),
  };
}

/* Who uses it --------------------------------------------------------------- */

export function tunnelsUsing(
  adapterId: string,
  plans: readonly TunnelPlanRecord[],
): TunnelPlanRecord[] {
  return plans.filter((plan) =>
    [
      plan.plan.runtime_control?.left_adapter_template_id,
      plan.plan.runtime_control?.right_adapter_template_id,
      plan.plan.ospf?.left_adapter_template_id,
      plan.plan.ospf?.right_adapter_template_id,
    ].includes(adapterId),
  );
}

export function rulesUsing(
  adapterId: string,
  rules: readonly PortForwardRuleListItem[],
): PortForwardRuleRecord[] {
  return rules.filter(
    (rule): rule is PortForwardRuleRecord =>
      !("configuration_error" in rule) &&
      rule.adapter_definition_id === adapterId,
  );
}

/** The count of rules comes from the control plane, which knows all of them. */
export function useCount(
  adapter: NetworkAdapterDefinitionRecord,
  plans: readonly TunnelPlanRecord[],
): number {
  return (
    tunnelsUsing(adapter.id, plans).length +
    (adapter.port_forward_rule_count ?? 0)
  );
}

function asObject(value: JsonValue | undefined): Record<string, JsonValue> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? { ...value }
    : {};
}
