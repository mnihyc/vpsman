import { parsedResult, type JsonObject } from "../../jobData";
import { sentence } from "../../jobLabels";
import { isObject } from "../../jsonObject";
import type { Tone } from "../../ui/display";

/**
 * The result of "Apply settings", read for people. The agent answers with one
 * record for tunnels and port forwarding together. Most of it are zeros and ids
 * around the one line that matters.
 */

export type AppliedLine = {
  detail: string;
  subject: string;
  tone: Tone;
};

export type AppliedSettings = {
  /** Why the settings were sent, for example "New tunnel turned on". */
  cause: string;
  /** Problems first. Empty when nothing on the server had to change. */
  lines: AppliedLine[];
};

export function readAppliedSettings(text: string): AppliedSettings | null {
  const record = parsedResult(text);
  if (!isObject(record) || record.type !== "runtime_config_sync") return null;
  const lines = [
    ...tunnelLines(objectsIn(record.removals), "removed"),
    ...tunnelLines(
      isObject(record.reconcile) ? objectsIn(record.reconcile.tunnels) : [],
      "in place",
    ),
    ...forwardingLines(record.port_forwarding),
  ];
  return {
    cause: causeText(record.reason),
    lines: lines.sort((left, right) => ORDER[left.tone] - ORDER[right.tone]),
  };
}

const ORDER: Record<Tone, number> = { bad: 0, info: 2, off: 3, ok: 4, warn: 1 };

/* Why it was sent ----------------------------------------------------------------- */

const CAUSES: Record<string, string> = {
  agent_deleted_tunnel_peer_cleanup:
    "The server at the other end of a tunnel was deleted",
  agent_reconnect_authoritative_port_forwarding_sync: "The server connected again",
  agent_reconnect_authoritative_sync: "The server connected again",
  agent_reconnect_network_resources_sync: "Reapply tunnels and port forwarding",
  agent_reconnect_port_forwarding_sync: "Reapply port forwarding",
  agent_reconnect_runtime_tunnels_sync: "Reapply tunnels",
  operator_runtime_config_retry: "Retry the last failed settings change",
  configuration_preset_updated: "A settings preset was changed",
  configuration_source_override_applied: "The settings of this server were changed",
  operator_bulk_runtime_config_override: "The settings of several servers were changed",
  operator_runtime_config_override: "The settings of this server were changed",
  ping_targets_updated: "The ping targets were changed",
  port_forward_bulk_deleted: "Port forwarding rules were deleted",
  port_forward_bulk_disabled: "Port forwarding rules were turned off",
  port_forward_bulk_enabled: "Port forwarding rules were turned on",
  port_forward_bulk_reapply: "Port forwarding was applied again",
  port_forward_rule_created: "New port forwarding rule",
  port_forward_rule_deleted: "A port forwarding rule was deleted",
  port_forward_rule_disabled: "A port forwarding rule was turned off",
  port_forward_rule_enabled: "A port forwarding rule was turned on",
  port_forward_rule_updated: "A port forwarding rule was changed",
  port_forward_table_reapply: "Port forwarding was applied again",
  tunnel_plan_credentials_rotated: "The keys of a tunnel were replaced",
  tunnel_plan_deleted: "A tunnel was deleted",
  tunnel_plan_disabled: "A tunnel was turned off",
  tunnel_plan_enabled: "A tunnel was turned on",
  tunnel_plan_saved_disabled: "New tunnel, turned off",
  tunnel_plan_saved_enabled: "New tunnel turned on",
  tunnel_plan_updated: "A tunnel was changed",
};

function causeText(reason: unknown): string {
  if (typeof reason !== "string" || !reason.trim()) return "Settings applied";
  return CAUSES[reason] ?? readable(reason);
}

/* Tunnels ------------------------------------------------------------------------- */

function tunnelLines(
  tunnels: readonly JsonObject[],
  done: "in place" | "removed",
): AppliedLine[] {
  const lines: AppliedLine[] = [];
  const fine: string[] = [];
  for (const tunnel of tunnels) {
    const subject = tunnelName(tunnel);
    const line = tunnelLine(tunnel, subject);
    if (line) lines.push(line);
    else fine.push(subject);
    lines.push(...hookLines(tunnel, subject));
  }
  if (fine.length === 1) {
    lines.push({ detail: sentence(done), subject: fine[0], tone: "ok" });
  } else if (fine.length > 1) {
    lines.push({
      detail: sentence(done),
      subject: `${fine.length} tunnels`,
      tone: "ok",
    });
  }
  return lines;
}

function tunnelName({ interface: device, plan }: JsonObject): string {
  const named = typeof plan === "string" && plan ? `Tunnel ${plan}` : "Tunnel";
  return typeof device === "string" && device ? `${named} (${device})` : named;
}

/** Null when it is as it should be. */
function tunnelLine(tunnel: JsonObject, subject: string): AppliedLine | null {
  switch (tunnel.status) {
    case "converged":
    case "removed":
    case "unchanged":
      return null;
    case "failed":
      return { detail: failureOf(tunnel), subject, tone: "bad" };
    case "observed_only":
      return {
        detail: "Only watched, because vpsman does not run it",
        subject,
        tone: "off",
      };
    default:
      return {
        detail: failureOf(tunnel),
        subject,
        tone: tunnel.status === "skipped" ? "off" : "warn",
      };
  }
}

function hookLines(tunnel: JsonObject, subject: string): AppliedLine[] {
  const failed = objectsIn(tunnel.hook_results).filter(
    ({ success }) => success === false,
  );
  if (failed.length === 0) return [];
  return [
    {
      detail: commandFailure(failed[0]),
      subject:
        failed.length === 1
          ? `A hook of ${lower(subject)}`
          : `${failed.length} hooks of ${lower(subject)}`,
      tone: "warn",
    },
  ];
}

const REASONS: Record<string, string> = {
  adapter_remove_unavailable: "Its adapter has no command to remove it",
  adapter_snapshot_unconfigured: "Its adapter cannot read the state",
  agent_unprivileged:
    "The agent there does not run as root, so it cannot change the network",
  external_observed: "Only watched, because vpsman does not run it",
  runtime_ip_argv_unconfigured: "No ip command is set for this server",
  runtime_reconcile_disabled: "Repairing tunnels is turned off for this server",
  runtime_tunnel_mutation_disabled:
    "Changing tunnels is turned off for this server",
};

function failureOf(report: JsonObject): string {
  const commands = objectsIn(report.failed_commands);
  const command = commands.find(({ required }) => required === true) ?? commands[0];
  if (command) return commandFailure(command);
  const { error, reason } = report;
  if (typeof reason === "string" && REASONS[reason]) return REASONS[reason];
  if (typeof error === "string" && error) return errorWords(error, null);
  return typeof reason === "string" && reason
    ? readable(reason)
    : "The server gave no reason";
}

/** What went wrong with one program, in words. */
function commandFailure(command: JsonObject): string {
  const [path] = Array.isArray(command.argv) ? command.argv : [];
  const program =
    typeof path === "string" ? path.slice(path.lastIndexOf("/") + 1) : null;
  if (command.timed_out === true) {
    return `${program ?? "The command"} did not finish in time`;
  }
  const written = isObject(command.stderr) ? command.stderr.text : null;
  if (typeof written === "string" && written.trim()) {
    const [line] = written.trim().split(/\r?\n/);
    return program ? `${program}: ${line}` : line;
  }
  if (typeof command.error === "string" && command.error) {
    return errorWords(command.error, program);
  }
  return typeof command.exit_code === "number"
    ? `${program ?? "The command"} ended with exit code ${command.exit_code}`
    : `${program ?? "The command"} failed`;
}

function errorWords(error: string, program: string | null): string {
  if (/os error 2\)/.test(error) && program) {
    return `Could not run ${program}. The program is missing on this server.`;
  }
  if (/os error (?:1|13)\)/.test(error) && program) {
    return `Could not run ${program}. The agent is not allowed to.`;
  }
  return sentence(
    error.replace(/^failed to run runtime tunnel command [a-z_]+: /, ""),
  );
}

/* Port forwarding -------------------------------------------------------------------- */

const FORWARDING_REASONS: Record<string, string> = {
  inet_nat_unsupported: "The kernel there does not support address translation",
  insufficient_privilege: "The agent there may not change nftables",
  nft_missing: "nftables is not installed on this server",
  table_ownership_conflict:
    "Another program owns the table vpsman uses for its rules",
};

function forwardingLines(value: unknown): AppliedLine[] {
  if (!isObject(value)) return [];
  const { error, error_code, error_message, status } = value;
  const subject = "Port forwarding";
  const rules = objectsIn(value.rules);
  const failed = rules.filter((rule) => rule.status === "failed");
  if (status === "applied" && failed.length === 0) {
    return [
      {
        detail: `${rules.length} ${rules.length === 1 ? "rule" : "rules"} in place`,
        subject,
        tone: "ok",
      },
    ];
  }
  if (status === "absent" || status === "unchanged") return [];
  const [first] = failed;
  const said = [error_message, error, first?.error_message].find(
    (text): text is string => typeof text === "string" && text !== "",
  );
  const known =
    typeof error_code === "string" ? FORWARDING_REASONS[error_code] : undefined;
  return [
    {
      detail:
        known ??
        (said
          ? sentence(said)
          : status === "drifted"
            ? "The rules on the server differ from the saved ones"
            : "The server gave no reason"),
      subject:
        failed.length > 0
          ? `${failed.length} port forwarding ${failed.length === 1 ? "rule" : "rules"}`
          : subject,
      tone: status === "failed" || failed.length > 0 ? "bad" : "warn",
    },
  ];
}

/* Helpers ------------------------------------------------------------------------------ */

function objectsIn(value: unknown): JsonObject[] {
  return Array.isArray(value) ? value.filter(isObject) : [];
}

/** A code becomes words; what a person wrote stays as it is. */
function readable(text: string): string {
  return /^[a-z]+(?:_[a-z0-9]+)+$/.test(text)
    ? sentence(text.replace(/_/g, " "))
    : text;
}

function lower(subject: string): string {
  return subject[0].toLowerCase() + subject.slice(1);
}
