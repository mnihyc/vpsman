import type { StateLook } from "../../../jobLabels";
import type {
  HostServiceAction,
  HostServiceCapabilityRecord,
  HostServiceInventoryRecord,
  HostServiceProvider,
  HostServiceRecord,
  JobOperation,
} from "../../../types";
import { asSentence } from "../text";
import type { HostCommand } from "../HostCommands";
import type { ServerAction } from "../useServerActions";

export const SERVICE_LIMIT = 1024;
export const SERVICE_LOG_LINES = [500, 1000, 2000] as const;

/* Words ------------------------------------------------------------------- */

/** "nginx": every systemd service ends in ".service", so it says nothing. */
export function serviceTitle(name: string): string {
  return name.replace(/\.service$/, "") || name;
}

export function serviceStateLook(service: HostServiceRecord): StateLook {
  switch (service.active_state) {
    case "active":
      return service.sub_state === "exited"
        ? { label: "Done, ran once", tone: "off" }
        : { label: "Running", tone: "ok" };
    case "inactive":
      return { label: "Stopped", tone: "off" };
    case "failed":
      return { label: "Failed", tone: "bad" };
    case "activating":
      return { active: true, label: "Starting", tone: "info" };
    case "deactivating":
      return { active: true, label: "Stopping", tone: "info" };
    case "reloading":
      return { active: true, label: "Reloading", tone: "info" };
    default:
      return {
        label: inWords(service.active_state) || "Unknown",
        tone: "warn",
      };
  }
}

/**
 * Why it is in this state, where the server says so. That a stopped service
 * is not loaded is no reason; the technical details have it.
 */
export function serviceReason(service: HostServiceRecord): string | null {
  return service.sub_state === "not-loaded" ? null : service.state_reason;
}

export function startsAtBoot(service: HostServiceRecord): boolean {
  return service.enabled_state === "enabled";
}

export function bootText(service: HostServiceRecord): string {
  if (startsAtBoot(service)) return "Yes";
  switch (service.enabled_state) {
    case "disabled":
      return "No";
    case "enabled-runtime":
      return "Enabled until reboot";
    case "masked-runtime":
      return "Blocked until reboot";
    case "masked":
      return "Blocked";
    case "static":
    case "indirect":
    case "generated":
    case "alias":
    case "transient":
    case "linked":
    case "linked-runtime":
      return "When needed";
    default:
      return inWords(service.enabled_state) || "–";
  }
}

export function providerName(provider: HostServiceProvider | null): string {
  switch (provider) {
    case "systemd":
      return "systemd";
    case "openrc":
      return "OpenRC";
    case "sysv":
      return "SysV init";
    default:
      return "Not detected";
  }
}

function inWords(state: string): string {
  const text = state.replace(/[_-]+/g, " ").trim();
  return text ? text[0].toUpperCase() + text.slice(1) : "";
}

/* What can be done -------------------------------------------------------- */

const ACTION_LABELS: Record<HostServiceAction, string> = {
  disable: "Turn off start at boot",
  enable: "Turn on start at boot",
  restart: "Restart",
  start: "Start",
  stop: "Stop",
};

export function serviceActionLabel(action: HostServiceAction): string {
  return ACTION_LABELS[action];
}

/** "nginx restarted", for the toast. */
export function serviceActionDone(
  action: HostServiceAction,
  service: HostServiceRecord,
): string {
  const name = serviceTitle(service.name);
  switch (action) {
    case "restart":
      return `${name} restarted`;
    case "start":
      return `${name} started`;
    case "stop":
      return `${name} stopped`;
    case "enable":
      return `Start at boot turned on for ${name}`;
    case "disable":
      return `Start at boot turned off for ${name}`;
  }
}

/** The actions that make sense for the state a service is in. */
export function serviceActions(
  service: HostServiceRecord,
): HostServiceAction[] {
  const active = service.active_state === "active";
  const blocked =
    ["masked", "masked-runtime"].includes(service.enabled_state) ||
    ["masked", "not-found", "error", "bad-setting"].includes(
      service.load_state,
    );
  const actions: HostServiceAction[] = [];
  if (!blocked) {
    if (!active) actions.push("start");
    actions.push("restart");
  }
  if (active) actions.push("stop");
  if (
    !blocked &&
    ["disabled", "enabled-runtime"].includes(service.enabled_state)
  )
    actions.push("enable");
  if (startsAtBoot(service)) actions.push("disable");
  return actions;
}

/** Whether the server lets the agent do it at all. */
export function serviceActionAllowed(
  capability: HostServiceCapabilityRecord | null,
  action: HostServiceAction,
): boolean {
  if (!capability || capability.status !== "supported") return false;
  return action === "enable" || action === "disable"
    ? capability.can_enable_disable
    : capability.can_start_stop_restart;
}

/** One line above the list about what does not work here, or null. */
export function serviceLimitsText(
  capability: HostServiceCapabilityRecord | null,
): string | null {
  if (!capability) return null;
  const because = capability.reason ? ` ${asSentence(capability.reason)}` : "";
  switch (capability.status) {
    case "ambiguous":
      return `This server has more than one service manager, so nothing can be changed here.${because}`;
    case "probe_failed":
      return `The service manager could not be checked.${because}`;
    case "unsupported":
      return `This server has no service manager that the console supports.${because}`;
    case "supported":
      break;
  }
  const missing = [
    !capability.can_start_stop_restart && "start and stop services",
    !capability.can_enable_disable && "change what starts at boot",
    !capability.can_read_logs && "read service logs",
  ].filter((item): item is string => Boolean(item));
  return missing.length > 0
    ? `The agent cannot ${missing.join(" or ")} here.${because}`
    : null;
}

export type ServiceConfirmation = {
  confirmLabel: string;
  detail: string;
  title: string;
  tone: "danger" | "normal";
};

export function serviceConfirmation(
  service: HostServiceRecord,
  action: HostServiceAction,
  serverName: string,
): ServiceConfirmation {
  const name = serviceTitle(service.name);
  switch (action) {
    case "restart":
      return {
        confirmLabel: `Restart ${name}`,
        detail:
          service.active_state === "active"
            ? "Whatever it is doing now is interrupted."
            : "It is not running now and will be started.",
        title: `Restart ${name} on ${serverName}?`,
        tone: "normal",
      };
    case "start":
      return {
        confirmLabel: `Start ${name}`,
        detail: "Starts it now. The boot setting stays the same.",
        title: `Start ${name} on ${serverName}?`,
        tone: "normal",
      };
    case "stop":
      return {
        confirmLabel: `Stop ${name}`,
        detail:
          "Stops it now. The boot setting stays the same. Another service can start it again.",
        title: `Stop ${name} on ${serverName}?`,
        tone: "danger",
      };
    case "enable":
      return {
        confirmLabel: ACTION_LABELS.enable,
        detail:
          "Enables startup on future boots. Its current state stays the same.",
        title: `Turn on start at boot for ${name} on ${serverName}?`,
        tone: "normal",
      };
    case "disable":
      return {
        confirmLabel: ACTION_LABELS.disable,
        detail:
          "Removes automatic startup without stopping it. Dependencies can still start it.",
        title: `Turn off start at boot for ${name} on ${serverName}?`,
        tone: "danger",
      };
  }
}

/* Requests ----------------------------------------------------------------- */

/**
 * Carries the states the person saw. The agent looks again before it acts and
 * refuses when they have changed.
 */
export function serviceActionOperation(
  provider: HostServiceProvider,
  service: HostServiceRecord,
  action: HostServiceAction,
): Extract<JobOperation, { type: "service_action" }> {
  return {
    type: "service_action",
    provider,
    service: service.name,
    action,
    expected_active_state: service.active_state,
    expected_enabled_state: service.enabled_state,
  };
}

const DOING: Record<HostServiceAction, string> = {
  disable: "Changing",
  enable: "Changing",
  restart: "Restarting",
  start: "Starting",
  stop: "Stopping",
};

export function serviceAction({
  action,
  clientId,
  provider,
  serverName,
  service,
}: {
  action: HostServiceAction;
  clientId: string;
  provider: HostServiceProvider;
  serverName: string;
  service: HostServiceRecord;
}): ServerAction {
  const name = serviceTitle(service.name);
  return {
    clientId,
    confirmation: serviceConfirmation(service, action, serverName),
    describe: serviceFailureText,
    doing: DOING[action],
    done: serviceActionDone(action, service),
    failed:
      action === "enable" || action === "disable"
        ? `Could not change whether ${name} starts at boot`
        : `Could not ${action} ${name}`,
    maxTimeoutSecs: 120,
    operation: serviceActionOperation(provider, service, action),
    reason: `to change ${name} on ${serverName}`,
    rowId: service.name,
  };
}

const SERVICE_FAILURES: ReadonlyArray<readonly [code: string, text: string]> = [
  [
    "host_service_confirmation_stale",
    "Its state has changed since the list was read, so nothing was done.",
  ],
  [
    "host_service_provider_mismatch",
    "The service manager of this server has changed, so nothing was done.",
  ],
  ["host_service_not_found", "This service no longer exists on the server."],
  [
    "host_service_action_unsupported",
    "The agent is not allowed to do this on this server.",
  ],
  [
    "host_service_logs_unsupported",
    "This server's service manager keeps no log the console can read.",
  ],
  ["host_service_command_timed_out", "The server did not finish in time."],
];

/** Why an action or a log failed, from the agent's message. */
export function serviceFailureText(detail: string | null): string | null {
  if (!detail) return null;
  const known = SERVICE_FAILURES.find(([code]) => detail.includes(code));
  if (known) return known[1];
  const failed = detail.match(/host_service_command_failed: [^:]+: (.+)$/);
  return failed ? asSentence(failed[1].trim()) : null;
}

/* List ---------------------------------------------------------------------- */

export type ServiceFilter = "all" | "boot" | "failed" | "running";

export function matchesServiceFilter(
  service: HostServiceRecord,
  filter: ServiceFilter,
): boolean {
  switch (filter) {
    case "failed":
      return service.active_state === "failed";
    case "running":
      return (
        service.active_state === "active" && service.sub_state !== "exited"
      );
    case "boot":
      return startsAtBoot(service);
    case "all":
      return true;
  }
}

export function countServices(
  services: readonly HostServiceRecord[],
): Record<ServiceFilter, number> {
  const count = (filter: ServiceFilter) =>
    services.filter((service) => matchesServiceFilter(service, filter)).length;
  return {
    all: services.length,
    boot: count("boot"),
    failed: count("failed"),
    running: count("running"),
  };
}

const STATE_ORDER: Record<string, number> = {
  failed: 0,
  activating: 1,
  deactivating: 1,
  reloading: 1,
  active: 2,
  inactive: 3,
};

/** Failed first, then what is changing, then running, then stopped. */
export function serviceStateOrder(service: HostServiceRecord): number {
  const order = STATE_ORDER[service.active_state] ?? 1;
  return order === 2 && service.sub_state === "exited" ? 2.5 : order;
}

export function sortServices(
  services: readonly HostServiceRecord[],
): HostServiceRecord[] {
  return [...services].sort(
    (left, right) =>
      serviceStateOrder(left) - serviceStateOrder(right) ||
      left.name.localeCompare(right.name),
  );
}

export function servicesCutText(
  inventory: HostServiceInventoryRecord | null,
): string | null {
  return inventory?.truncated
    ? `Showing ${inventory.services.length.toLocaleString("en-US")} services. The inventory is incomplete.`
    : null;
}

/** Additional provider-specific tasks go to the editable Run form. Keep
 * native actions above bound to the exact observed states. */
export function serviceCommands(
  service: HostServiceRecord,
  capability: HostServiceCapabilityRecord | null,
): HostCommand[] {
  const { name } = service;
  if (
    !capability?.provider ||
    capability.status !== "supported" ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._@:+\\-]{0,254}$/.test(name)
  )
    return [];
  const reload =
    capability.can_start_stop_restart && service.active_state === "active";
  if (capability.provider === "systemd") {
    const commands: HostCommand[] = [
      {
        label: "Inspect unit and overrides",
        argv: ["systemctl", "--no-pager", "cat", name],
      },
      {
        label: "List dependencies",
        argv: ["systemctl", "--no-pager", "list-dependencies", name],
      },
      {
        label: "Inspect runtime properties",
        argv: ["systemctl", "--no-pager", "show", name],
      },
    ];
    if (capability.can_read_logs) {
      const journal = ["journalctl", "--no-pager", "--unit", name];
      commands.push(
        {
          label: "Journal since boot",
          argv: [...journal, "--boot", "--lines=500"],
        },
        {
          label: "Errors since yesterday",
          argv: [...journal, "--priority=err", "--since=yesterday"],
        },
      );
    }
    if (reload)
      commands.push({
        label: "Reload service configuration",
        argv: ["systemctl", "reload", name],
        hint: "Requires a service that supports reload. This uses a command without a state check.",
      });
    return commands;
  }
  const manager = capability.provider === "openrc" ? "rc-service" : "service";
  const commands: HostCommand[] = [
    { label: "Full service status", argv: [manager, name, "status"] },
  ];
  if (capability.provider === "openrc")
    commands.push({ label: "List runlevels", argv: ["rc-status", "--all"] });
  if (reload)
    commands.push({
      label: "Reload service configuration",
      argv: [manager, name, "reload"],
      hint: "Requires a service script that supports reload. This uses a command without a state check.",
    });
  return commands;
}
