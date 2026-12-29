import { formatPortRange } from "./portForwarding";
import { POOL_STRATEGIES } from "./portForwardPools";
import { SETTLING_MILLIS } from "./tunnelStatus";
import type {
  PortForwardCapability,
  PortForwardMode,
  PortForwardProtocol,
  PortForwardRuleListItem,
  PortForwardRuleRecord,
  PortRange,
} from "./types";
import type { Tone } from "./ui/display";

/** Port forwarding rules in words, for the list, the rule and the server page. */

export type PortForwardGroup =
  | "active"
  | "off"
  | "problem"
  | "removing"
  | "waiting";

export type PortForwardStatus = {
  busy: boolean;
  detail: string | null;
  group: PortForwardGroup;
  label: string;
  /** Applying the saved rules again may fix it. */
  reapply: boolean;
  tone: Tone;
};

export function portForwardStatus(
  rule: PortForwardRuleRecord,
  serverOnline = true,
): PortForwardStatus {
  if (rule.deleted_at || rule.runtime_status === "removal_pending") {
    return status("removing", serverOnline ? "info" : "warn", "Being removed", {
      busy: true,
      detail: serverOnline
        ? "The server has not confirmed yet that the rule is gone."
        : "The server is offline. The rule goes away when it is back.",
      reapply: true,
    });
  }
  const failure = rule.runtime_error ?? null;
  if (!rule.enabled) {
    switch (rule.runtime_status) {
      case "pending":
        return status("waiting", "info", "Turning off", {
          busy: true,
          detail: waiting(serverOnline),
          reapply: true,
        });
      case "failed":
        return status("problem", "bad", "Could not be turned off", {
          detail: failure,
          reapply: true,
        });
      case "drifted":
        return status("problem", "warn", "Changed outside vpsman", {
          reapply: true,
        });
      default:
        return status("off", "off", "Off");
    }
  }
  switch (rule.runtime_status) {
    case "applied":
      return status("active", "ok", "Active", {
        detail:
          rule.mode === "custom_adapter"
            ? "Your script confirms the rule. The target itself is not tested."
            : "The rule is in place. The target itself is not tested.",
      });
    case "applied_warning":
      return status("problem", "warn", "Active, but IP forwarding is off", {
        detail: `The server does not forward ${familyLabel(rule.address_family)} traffic. Turn on forwarding in its system settings.`,
      });
    case "pending":
      return status("waiting", "info", "Waiting for the server", {
        busy: true,
        detail: waiting(serverOnline),
        reapply: true,
      });
    case "drifted":
      return status("problem", "warn", "Changed outside vpsman", {
        detail: "The rules on the server differ from the saved ones.",
        reapply: true,
      });
    case "failed":
      return status("problem", "bad", "Failed", {
        detail: failure ?? "The server could not apply or check the rule.",
        reapply: true,
      });
    case "unsupported":
      return status("problem", "warn", "Not supported on this server", {
        detail: failure,
        reapply: true,
      });
    case "absent":
      return status("problem", "warn", "Not installed", { reapply: true });
    default:
      return status("waiting", "off", "No report yet", { reapply: true });
  }
}

function status(
  group: PortForwardGroup,
  tone: Tone,
  label: string,
  extra: { busy?: boolean; detail?: string | null; reapply?: boolean } = {},
): PortForwardStatus {
  return {
    busy: extra.busy ?? false,
    detail: extra.detail ?? null,
    group,
    label,
    reapply: extra.reapply ?? false,
    tone,
  };
}

function waiting(serverOnline: boolean): string {
  return serverOnline
    ? "The server has not confirmed the change yet."
    : "The server is offline. The change is applied when it is back.";
}

/** True shortly after a change, until the server has confirmed it. */
export function portForwardsAreSettling(
  rules: readonly PortForwardRuleListItem[],
  now = Date.now(),
): boolean {
  return rules.some(
    (rule) =>
      "runtime_status" in rule &&
      (rule.runtime_status === "pending" ||
        rule.runtime_status === "removal_pending") &&
      now - Date.parse(rule.updated_at) < SETTLING_MILLIS,
  );
}

/* What a rule does --------------------------------------------------------- */

export function protocolLabel(protocol: PortForwardProtocol): string {
  return protocol === "both" ? "TCP and UDP" : protocol.toUpperCase();
}

export function portList(ranges: readonly PortRange[]): string {
  return ranges.map(formatPortRange).join(", ");
}

/** "port 8080", "ports 80, 443" or "ports 8000-8010" */
export function portWords(ranges: readonly PortRange[]): string {
  const one = ranges.length === 1 && ranges[0].start === ranges[0].end;
  return `${one ? "port" : "ports"} ${portList(ranges)}`;
}

/** "TCP 80, 443" */
export function incomingText(rule: PortForwardRuleRecord): string {
  const ranges = rule.pool
    ? rule.pool.incoming
    : rule.mappings.map((mapping) => mapping.incoming);
  return `${protocolLabel(rule.protocol)} ${portList(ranges)}`;
}

/** Where the traffic goes, short enough for a table cell. */
export function destinationText(rule: PortForwardRuleRecord): string {
  if (rule.pool) {
    const count = rule.pool.upstreams.length;
    return count === 1
      ? hostPort(rule.pool.upstreams[0].target_ip, [rule.pool.upstreams[0].ports])
      : `${count} addresses, ${POOL_STRATEGIES[rule.pool.strategy].label.toLowerCase()}`;
  }
  const ports = distinctRanges(rule.mappings.map((mapping) => mapping.target));
  if (rule.mode === "redirect") return `This server, ${portWords(ports)}`;
  if (!rule.target_ip) {
    return rule.adapter_definition_name
      ? `Script ${rule.adapter_definition_name}`
      : "Decided by the script";
  }
  return hostPort(rule.target_hostname ?? rule.target_ip, ports);
}

/** "10.0.0.5:8080", "[2001:db8::1]:443" or "app.internal, ports 80, 443" */
export function hostPort(host: string, ports: readonly PortRange[]): string {
  if (ports.length === 1) {
    return `${host.includes(":") ? `[${host}]` : host}:${formatPortRange(ports[0])}`;
  }
  return `${host}, ports ${portList(ports)}`;
}

function distinctRanges(ranges: readonly PortRange[]): PortRange[] {
  const seen = new Set<string>();
  return ranges.filter((range) => {
    const key = formatPortRange(range);
    return !seen.has(key) && Boolean(seen.add(key));
  });
}

export function familyLabel(
  family: PortForwardRuleRecord["address_family"],
): string {
  switch (family) {
    case "both":
      return "IPv4 and IPv6";
    case "ipv4":
      return "IPv4";
    case "ipv6":
      return "IPv6";
    default:
      return "Decided by the script";
  }
}

export const FORWARD_MODES: Record<
  PortForwardMode,
  { hint: string; label: string }
> = {
  custom_adapter: { hint: "Custom adapter", label: "My own script" },
  dnat: { hint: "DNAT", label: "Another address" },
  redirect: { hint: "REDIRECT", label: "A port on this server" },
};

/** Whether a server can do native forwarding. Never a reason to block a rule. */
export function capabilityText(
  capability: PortForwardCapability | undefined,
): { detail: string | null; label: string; tone: Tone } {
  const detail = capability?.reason ?? null;
  switch (capability?.status) {
    case "supported":
      return { detail, label: "Supported", tone: "ok" };
    case "nft_missing":
      return { detail, label: "nftables is not installed", tone: "warn" };
    case "insufficient_privilege":
      return { detail, label: "The agent lacks permission", tone: "warn" };
    case "inet_nat_unsupported":
      return { detail, label: "The kernel cannot do this kind of NAT", tone: "warn" };
    case "probe_failed":
      return { detail, label: "The check failed", tone: "warn" };
    default:
      return { detail, label: "Not reported yet", tone: "off" };
  }
}
