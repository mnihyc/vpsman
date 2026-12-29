import {
  DEFAULT_TUNNEL_BANDWIDTH_MBPS,
  FOU_TUNNEL_KIND_DETAILS,
  MAX_TUNNEL_BANDWIDTH_MBPS,
  MIN_TUNNEL_BANDWIDTH_MBPS,
} from "../../topologyRuntime";
import type {
  AgentView,
  RuntimeTunnelFouKind,
  RuntimeTunnelManager,
  TunnelKind,
  VpsRuleValueRecord,
} from "../../types";
import {
  ipv6AddressValue,
  isIpAddress,
  isIpv4Address,
  isIpv6Address,
} from "./ipAddress";

export type PortSpeedRule = {
  bps: number;
  display: string;
};

export type PortSpeedResolution = {
  selectionKey: string;
  speeds: Record<string, PortSpeedRule | null>;
  status: "idle" | "loading" | "ready" | "error";
};

export type TunnelBandwidthSuggestion = {
  detail: string | null;
  value: string | null;
};

export function portSpeedFromRule(rule: VpsRuleValueRecord): PortSpeedRule {
  if (rule.state !== "ok" || rule.validation_errors.length > 0) {
    throw new Error(`Port-speed rule for ${rule.client_id} is invalid`);
  }
  const value = rule.value_json;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(
      `Port-speed rule for ${rule.client_id} has no structured value`,
    );
  }
  const fields = value as Record<string, unknown>;
  const bps = fields.bps;
  const display = fields.display;
  if (
    typeof bps !== "number" ||
    !Number.isSafeInteger(bps) ||
    bps <= 0 ||
    typeof display !== "string" ||
    !display.trim()
  ) {
    throw new Error(`Port-speed rule for ${rule.client_id} is malformed`);
  }
  return { bps: Number(bps), display: display.trim() };
}

export function tunnelBandwidthSuggestion(
  clientIds: string[],
  selectionKey: string,
  resolution: PortSpeedResolution,
): TunnelBandwidthSuggestion {
  if (clientIds.length === 0) {
    return {
      detail: null,
      value: String(DEFAULT_TUNNEL_BANDWIDTH_MBPS),
    };
  }
  if (
    resolution.selectionKey !== selectionKey ||
    resolution.status === "idle"
  ) {
    return { detail: null, value: null };
  }
  if (resolution.status === "loading") {
    return { detail: null, value: null };
  }
  if (resolution.status === "error") {
    return { detail: null, value: "" };
  }
  const configured = clientIds
    .map((clientId) => resolution.speeds[clientId] ?? null)
    .filter((speed): speed is PortSpeedRule => speed !== null);
  if (configured.length === 0) {
    return {
      detail: null,
      value: String(DEFAULT_TUNNEL_BANDWIDTH_MBPS),
    };
  }
  const minimum = configured.reduce((current, speed) =>
    speed.bps < current.bps ? speed : current,
  );
  const exactMbps = minimum.bps / 1_000_000;
  if (
    !Number.isInteger(exactMbps) ||
    exactMbps < MIN_TUNNEL_BANDWIDTH_MBPS ||
    exactMbps > MAX_TUNNEL_BANDWIDTH_MBPS
  ) {
    return {
      detail: null,
      value: "",
    };
  }
  const source =
    configured.length === 1
      ? `${minimum.display} from the configured endpoint`
      : `${configured.map((speed) => speed.display).join(" and ")}; lower value ${minimum.display}`;
  return {
    detail: `Planning bandwidth suggested from ${source}. This is editable and does not configure traffic shaping.`,
    value: String(exactMbps),
  };
}

export function observedPeerAddress(
  agents: AgentView[],
  clientId: string,
  manager: RuntimeTunnelManager,
  kind: TunnelKind,
  fouKind: RuntimeTunnelFouKind,
): string | null {
  if (!clientId) return null;
  const observed = agents
    .find((agent) => agent.id === clientId)
    ?.last_ip?.trim();
  if (!observed || !isIpAddress(observed)) return null;
  if (
    manager === "agent_builtin" &&
    ((iproute2UnderlayFamily(kind, fouKind) === "ipv4" && !isIpv4Address(observed)) ||
      (iproute2UnderlayFamily(kind, fouKind) === "ipv6" && !isGre6Underlay(observed)))
  ) {
    return null;
  }
  return observed;
}

export function iproute2UnderlayFamily(
  kind: TunnelKind,
  fouKind: RuntimeTunnelFouKind,
): "ipv4" | "ipv6" | null {
  if (kind === "fou") return FOU_TUNNEL_KIND_DETAILS[fouKind].underlay_family;
  if (kind === "gre6") return "ipv6";
  return ["gre", "ipip", "sit"].includes(kind) ? "ipv4" : null;
}

export function isGre6Underlay(value: string): boolean {
  if (!isIpv6Address(value)) return false;
  const address = ipv6AddressValue(value);
  // Exclude unspecified, ff00::/8 multicast and fe80::/10 scoped addresses.
  return address !== null && address !== 0n &&
    (address >> 120n) !== 0xffn && (address >> 118n) !== 0x3fan;
}
