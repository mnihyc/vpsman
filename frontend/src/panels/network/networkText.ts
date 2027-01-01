import { formatChartValue, type ChartUnit } from "../../components/charts/units";
import type { TunnelKind, TunnelPlanRecord } from "../../types";

/** Short values for cells, facts and labels of the network screens. */

export function milliseconds(value: number | null | undefined): string | null {
  return measured(value, "ms");
}

/** Packet loss arrives as a share from 0 to 1. */
export function lossPercent(ratio: number | null | undefined): string | null {
  return measured(ratio, "percent");
}

export function megabits(value: number | null | undefined): string | null {
  return measured(value, "mbps");
}

/** Every lost packet of the last test is worth a look, all of them alarm. */
export function lossTone(
  ratio: number | null | undefined,
): "bad" | "warn" | undefined {
  if (!ratio) return undefined;
  return ratio >= 1 ? "bad" : "warn";
}

function measured(
  value: number | null | undefined,
  unit: ChartUnit,
): string | null {
  return value == null || !Number.isFinite(value)
    ? null
    : formatChartValue(value, unit);
}

export const TUNNEL_KIND_LABELS: Record<TunnelKind, string> = {
  custom: "Custom",
  fou: "FOU",
  gre: "GRE",
  gre6: "GRE6",
  ipip: "IPIP",
  openvpn: "OpenVPN",
  sit: "SIT",
  tun_tap: "TUN/TAP",
  wireguard: "WireGuard",
};

/** Who creates and removes the interface. */
export const MANAGER_LABELS = {
  agent_builtin: "vpsman",
  custom_adapter: "My own script",
  external_observed: "Someone else, watch only",
} as const;

export function tunnelManager(plan: TunnelPlanRecord) {
  return plan.plan.runtime_control?.manager ?? "agent_builtin";
}

export function managedByVpsman(plan: TunnelPlanRecord): boolean {
  return tunnelManager(plan) === "agent_builtin";
}

/** Only tunnels that vpsman runs itself have keys it can replace. */
export function hasReplaceableKeys(plan: TunnelPlanRecord): boolean {
  return (
    managedByVpsman(plan) &&
    (plan.kind === "wireguard" || plan.kind === "openvpn")
  );
}

/** Starts a label with "The first server", but never changes a server's name. */
export function asLabel(text: string): string {
  return text.startsWith("the ") ? `T${text.slice(1)}` : text;
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString()} ${count === 1 ? one : many}`;
}
