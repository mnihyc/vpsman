import {
  DEFAULT_RUNTIME_FOU_OPTIONS,
  DEFAULT_RUNTIME_OPENVPN_OPTIONS,
  DEFAULT_RUNTIME_WIREGUARD_OPTIONS,
  isTunnelLinkLocal,
} from "../../../topologyRuntime";
import { TUNNEL_SIDES } from "../../../tunnelEnds";
import type {
  NetworkAdapterDefinitionRecord,
  TunnelPlanInput,
  TunnelPlanRecord,
} from "../../../types";
import { ipAddressValue } from "../ipAddress";
import { addressPair, type TunnelPlanForm } from "../tunnelForm";
import type { EndNames, TunnelProblem } from "./tunnelProblems";

/** What stops a tunnel because of something that exists already. */

/** Names, interfaces, addresses and ports that other tunnels use. */
export function conflictProblems(
  form: TunnelPlanForm,
  names: EndNames,
  plans: readonly TunnelPlanRecord[],
  editedPlanId: string | undefined,
): TunnelProblem[] {
  const problems: TunnelProblem[] = [];
  const others = plans.filter((plan) => plan.id !== editedPlanId);
  const twin = others.find((plan) => plan.name === form.name.trim());
  if (twin && form.name.trim()) {
    problems.push({
      field: "name",
      message: "Another tunnel already has this name",
      section: "start",
    });
  }
  const sideOf = (clientId: string) =>
    TUNNEL_SIDES.find((side) => form[`${side}ClientId`] === clientId);
  const sharedSide = (plan: TunnelPlanRecord) =>
    sideOf(plan.left_client_id) ?? sideOf(plan.right_client_id);
  const onInterface = others.find(
    (plan) =>
      plan.plan.interface_name === form.interfaceName.trim() && sharedSide(plan),
  );
  if (onInterface) {
    problems.push({
      field: "interfaceName",
      message: `${onInterface.name} already uses this interface on ${names[sharedSide(onInterface) ?? "left"]}`,
      section: "start",
    });
  }
  for (const family of ["ipv4", "ipv6"] as const) {
    const network = mainNetworks({
      ipv4_tunnel:
        family === "ipv4" && form.includeIpv4
          ? addressPair(form.leftIpv4, form.rightIpv4, form.ipv4Prefix)
          : null,
      ipv6_tunnel:
        family === "ipv6" && form.includeIpv6
          ? addressPair(form.leftIpv6, form.rightIpv6, form.ipv6Prefix)
          : null,
    })[0];
    const overlapping =
      network &&
      others.find((plan) =>
        mainNetworks(plan.plan).some(
          (saved) =>
            saved.bits === network.bits &&
            network.first <= saved.last &&
            saved.first <= network.last,
        ),
      );
    if (overlapping) {
      problems.push({
        field: family === "ipv4" ? "leftIpv4" : "leftIpv6",
        message: `${overlapping.name} already uses addresses from this network`,
        section: "addresses",
      });
    }
  }
  for (const wanted of formListeners(form)) {
    const user = others.find((plan) =>
      planListeners(plan).some(
        (saved) =>
          saved.clientId === wanted.clientId &&
          saved.transport === wanted.transport &&
          saved.port === wanted.port,
      ),
    );
    if (user) {
      problems.push({
        field: wanted.field,
        message: `${user.name} already uses ${wanted.transport.toUpperCase()} ${wanted.port} on ${names[sideOf(wanted.clientId) ?? "left"]}`,
        section: "type",
      });
    }
  }
  return problems;
}

/** Chosen adapters that were deleted, or cannot do what is asked of them. */
export function adapterProblems(
  form: TunnelPlanForm,
  adapters: readonly NetworkAdapterDefinitionRecord[],
): TunnelProblem[] {
  const problems: TunnelProblem[] = [];
  const known = (id: string, kind: NetworkAdapterDefinitionRecord["adapter_kind"]) =>
    adapters.find(
      (adapter) => adapter.id === id && adapter.adapter_kind === kind,
    );
  const gone = "This adapter was deleted. Choose another one";
  if (form.runtimeManager === "custom_adapter") {
    const limited = [form.ingressMbps, form.egressMbps, form.burstKb].some(
      (value) => value.trim() !== "",
    );
    for (const side of TUNNEL_SIDES) {
      const id = form[`${side}RuntimeDefinitionId`];
      if (!id) continue;
      const adapter = known(id, "runtime_tunnel");
      if (!adapter) {
        problems.push({
          field: `${side}RuntimeDefinitionId`,
          message: gone,
          section: "run",
        });
      } else if (limited && !limitsTraffic(adapter)) {
        problems.push({
          field: "ingressMbps",
          message: `${adapter.name} has no command for traffic limits. Add one there, or leave the limits empty`,
          section: "speed",
        });
      }
    }
  }
  if (form.ospfEnabled) {
    for (const side of TUNNEL_SIDES) {
      const id = form[`${side}RoutingDefinitionId`];
      if (id && !known(id, "routing_cost")) {
        problems.push({
          field: `${side}RoutingDefinitionId`,
          message: gone,
          section: "routing",
        });
      }
    }
  }
  return problems;
}

function limitsTraffic(adapter: NetworkAdapterDefinitionRecord): boolean {
  const { definition } = adapter;
  return (
    typeof definition === "object" &&
    definition !== null &&
    !Array.isArray(definition) &&
    "traffic_limit_command" in definition
  );
}

type Network = { bits: 128 | 32; first: bigint; last: bigint };

function mainNetworks(
  plan: Pick<TunnelPlanInput, "ipv4_tunnel" | "ipv6_tunnel">,
): Network[] {
  const networks: Network[] = [];
  const add = (address: string, prefix: number, bits: 128 | 32) => {
    const value = ipAddressValue(address, bits);
    if (
      value === null ||
      !Number.isInteger(prefix) ||
      prefix < 0 ||
      prefix > bits
    ) {
      return;
    }
    // Only wholly link-local networks belong to one interface; a broad global
    // network that contains link-local space is not itself a link-local one.
    if (bits === 128 && prefix >= 10 && isTunnelLinkLocal(address)) return;
    const hostBits = BigInt(bits - prefix);
    const first = (value >> hostBits) << hostBits;
    networks.push({ bits, first, last: first + (1n << hostBits) - 1n });
  };
  if (plan.ipv4_tunnel) {
    add(plan.ipv4_tunnel.left, plan.ipv4_tunnel.prefix_len, 32);
  }
  if (plan.ipv6_tunnel) {
    add(plan.ipv6_tunnel.left, plan.ipv6_tunnel.prefix_len, 128);
  }
  return networks;
}

type Listener = { clientId: string; port: number; transport: "tcp" | "udp" };

function formListeners(
  form: TunnelPlanForm,
): Array<Listener & { field: keyof TunnelPlanForm }> {
  if (form.runtimeManager !== "agent_builtin") return [];
  if (form.kind === "fou") {
    return [form.leftClientId, form.rightClientId].map((clientId) => ({
      clientId,
      field: "fouPort",
      port: Number(form.fouPort),
      transport: "udp",
    }));
  }
  if (form.kind === "wireguard") {
    return [
      {
        clientId: form.leftClientId,
        field: "wireguardLeftListenPort",
        port: Number(form.wireguardLeftListenPort),
        transport: "udp",
      },
      {
        clientId: form.rightClientId,
        field: "wireguardRightListenPort",
        port: Number(form.wireguardRightListenPort),
        transport: "udp",
      },
    ];
  }
  if (form.kind === "openvpn") {
    return [
      {
        clientId: form[`${form.openvpnListenerSide}ClientId`],
        field: "openvpnPort",
        port: Number(form.openvpnPort),
        transport: form.openvpnTransport,
      },
    ];
  }
  return [];
}

/** The first port from there on that no tunnel uses on any of the servers. */
export function freePort(
  from: number,
  transport: "tcp" | "udp",
  clientIds: readonly string[],
  plans: readonly TunnelPlanRecord[],
): number {
  const taken = new Set(
    plans
      .flatMap(planListeners)
      .filter(
        (listener) =>
          listener.transport === transport &&
          clientIds.includes(listener.clientId),
      )
      .map(({ port }) => port),
  );
  let port = from;
  while (taken.has(port)) port += 1;
  return port;
}

/** Ports a saved tunnel listens on. They stay reserved while it is off. */
function planListeners(plan: TunnelPlanRecord): Listener[] {
  const runtime = plan.plan.runtime_control;
  if ((runtime?.manager ?? "agent_builtin") !== "agent_builtin") return [];
  if (plan.kind === "fou") {
    const { port } = runtime?.fou ?? DEFAULT_RUNTIME_FOU_OPTIONS;
    return [plan.left_client_id, plan.right_client_id].map((clientId) => ({
      clientId,
      port,
      transport: "udp",
    }));
  }
  if (plan.kind === "wireguard") {
    const options = runtime?.wireguard ?? DEFAULT_RUNTIME_WIREGUARD_OPTIONS;
    return TUNNEL_SIDES.map((side) => ({
      clientId: plan[`${side}_client_id`],
      port: options[`${side}_listen_port`],
      transport: "udp",
    }));
  }
  if (plan.kind === "openvpn") {
    const options = runtime?.openvpn ?? DEFAULT_RUNTIME_OPENVPN_OPTIONS;
    return [
      {
        clientId: plan[`${options.listener_side}_client_id`],
        port: options.port,
        transport: options.transport,
      },
    ];
  }
  return [];
}
