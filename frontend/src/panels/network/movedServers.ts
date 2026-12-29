import { otherSide, TUNNEL_SIDES } from "../../tunnelEnds";
import type { AgentView, TunnelEndpointSide, TunnelPlanInput } from "../../types";
import { ipAddressValue, isIpv4Address, isPrivateAddress } from "./ipAddress";
import type { TunnelPlanForm } from "./tunnelForm";

/**
 * A server can get a new address when its provider moves it. Its tunnels still
 * use the old one then, and nothing else on the page would point at that.
 */
export type MovedServer = {
  clientId: string;
  /** The address the other end uses for it. */
  from: string;
  side: TunnelEndpointSide;
  /** Where it connects from now. */
  to: string;
};

/** Which address the other end uses for each server. Null when it uses none. */
type OuterPath = Record<
  TunnelEndpointSide,
  { address: string; clientId: string } | null
>;

export function movedServers(
  path: OuterPath,
  agents: readonly AgentView[],
): MovedServer[] {
  return TUNNEL_SIDES.flatMap((side) => {
    const used = path[side];
    if (!used) return [];
    const seen = agents
      .find(({ id }) => id === used.clientId)
      ?.last_ip?.trim();
    return seen && differs(used.address, seen)
      ? [{ clientId: used.clientId, from: used.address, side, to: seen }]
      : [];
  });
}

function differs(used: string, seen: string): boolean {
  const bits = isIpv4Address(used) ? 32 : 128;
  const before = ipAddressValue(used, bits);
  const now = ipAddressValue(seen, bits);
  if (before === null || now === null || before === now) return false;
  // Servers that meet in a private network do so on purpose.
  return !(isPrivateAddress(used) && !isPrivateAddress(seen));
}

export function pathOfTunnel(input: TunnelPlanInput): OuterPath {
  const control = input.runtime_control;
  return outerPath({
    clients: { left: input.left_client_id, right: input.right_client_id },
    kind: input.kind,
    listener: control?.openvpn?.listener_side,
    manager: control?.manager ?? "agent_builtin",
    remotes: {
      left: input.left_remote_underlay,
      right: input.right_remote_underlay,
    },
    wireguard: control?.wireguard?.endpoint_mode,
  });
}

export function pathOfForm(form: TunnelPlanForm): OuterPath {
  return outerPath({
    clients: { left: form.leftClientId, right: form.rightClientId },
    kind: form.kind,
    listener: form.openvpnListenerSide,
    manager: form.runtimeManager,
    remotes: { left: form.leftRemoteUnderlay, right: form.rightRemoteUnderlay },
    wireguard: form.wireguardEndpointMode,
  });
}

function outerPath({
  clients,
  kind,
  listener = "left",
  manager,
  remotes,
  wireguard = "both",
}: {
  clients: Record<TunnelEndpointSide, string>;
  kind: TunnelPlanInput["kind"];
  listener?: TunnelEndpointSide;
  manager: TunnelPlanForm["runtimeManager"];
  remotes: Record<TunnelEndpointSide, string>;
  wireguard?: "both" | TunnelEndpointSide;
}): OuterPath {
  const usedFor = (side: TunnelEndpointSide) => {
    // Whoever runs a watched tunnel keeps the addresses somewhere else.
    if (manager === "external_observed") return null;
    // Some types let one end learn where the other is from its first packet.
    const learned =
      manager === "agent_builtin" &&
      ((kind === "wireguard" && wireguard !== "both" && wireguard !== side) ||
        (kind === "openvpn" && listener !== side));
    return learned
      ? null
      : { address: remotes[otherSide(side)].trim(), clientId: clients[side] };
  };
  return { left: usedFor("left"), right: usedFor("right") };
}
