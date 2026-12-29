import {
  additionalAddressDraft,
  additionalAddressesFromDraft,
  buildRuntimeControl,
  buildRuntimeTopology,
  clampTunnelBandwidthMbps,
  DEFAULT_RUNTIME_FOU_OPTIONS,
  DEFAULT_RUNTIME_OPENVPN_OPTIONS,
  DEFAULT_RUNTIME_WIREGUARD_OPTIONS,
  DEFAULT_TUNNEL_BANDWIDTH_MBPS,
  defaultAgentTunnelMtu,
  type TunnelAdditionalAddressDraft,
} from "../../topologyRuntime";
import {
  tunnelAdvancedFromRuntime,
  withTunnelAdvanced,
  type TunnelAdvancedDraft,
} from "../../tunnelAdvanced";
import type {
  AllocateTunnelEndpointsResponse,
  CreateTunnelPlanRequest,
  OspfCostPolicy,
  RuntimeTunnelFouKind,
  RuntimeTunnelManager,
  RuntimeTunnelOpenvpnTransport,
  RuntimeTunnelRoute,
  RuntimeTunnelWireguardEndpointMode,
  TunnelAddressPair,
  TunnelKind,
  TunnelPlanInput,
  TunnelPlanRecord,
} from "../../types";

export const AGENT_TUNNEL_KINDS: TunnelKind[] = [
  "gre",
  "gre6",
  "ipip",
  "sit",
  "fou",
  "wireguard",
  "openvpn",
];

const DEFAULT_OSPF_POLICY: OspfCostPolicy = {
  bandwidth_weight: 10,
  latency_weight: 1,
  loss_weight: 400,
  max_cost: 65535,
  min_cost: 5,
  preference_bias: 1,
};

export type TunnelPlanForm = {
  additionalAddresses: TunnelAdditionalAddressDraft;
  manageLinkLocal: boolean;
  advanced: TunnelAdvancedDraft;
  bandwidthMbps: string;
  bandwidthWeight: string;
  burstKb: string;
  desiredInterfaces: string;
  dynamicBandwidth: boolean;
  egressMbps: string;
  enabled: boolean;
  fouTunnelKind: RuntimeTunnelFouKind;
  fouPeerPort: string;
  fouPort: string;
  healthyWindows: string;
  includeIpv4: boolean;
  includeIpv6: boolean;
  ingressMbps: string;
  interfaceName: string;
  ipv4Pool: string;
  ipv4Prefix: string;
  ipv6Pool: string;
  ipv6Prefix: string;
  kind: TunnelKind;
  latencyWeight: string;
  latencyPrimaryFamily: "ipv4" | "ipv6";
  leftClientId: string;
  leftIpv4: string;
  leftIpv6: string;
  leftRoutingDefinitionId: string;
  leftRuntimeDefinitionId: string;
  leftLocalUnderlay: string;
  leftMtu: string;
  leftRemoteUnderlay: string;
  lossWeight: string;
  maxCost: string;
  minCost: string;
  minCostDelta: string;
  name: string;
  openvpnListenerSide: "left" | "right";
  openvpnPort: string;
  openvpnTransport: RuntimeTunnelOpenvpnTransport;
  ospfEnabled: boolean;
  ospfMode: "reviewed" | "automatic";
  packetLossPercent: string;
  plannedLatencyMs: string;
  preference: string;
  costFloor: string;
  leftCostOffset: string;
  rightCostOffset: string;
  leftCostMultiplier: string;
  rightCostMultiplier: string;
  preferenceBias: string;
  rightClientId: string;
  rightIpv4: string;
  rightIpv6: string;
  rightRoutingDefinitionId: string;
  rightRuntimeDefinitionId: string;
  rightLocalUnderlay: string;
  rightMtu: string;
  rightRemoteUnderlay: string;
  routes: string;
  runtimeManager: RuntimeTunnelManager;
  runtimeTopologyVersion: string;
  staleInterfaces: string;
  staleRoutes: string;
  wireguardEndpointMode: RuntimeTunnelWireguardEndpointMode;
  wireguardLeftKeepaliveSecs: string;
  wireguardLeftListenPort: string;
  wireguardRightKeepaliveSecs: string;
  wireguardRightListenPort: string;
};

export function initialTunnelPlanForm(): TunnelPlanForm {
  const defaultMtu = String(defaultAgentTunnelMtu("gre"));
  return {
    additionalAddresses: additionalAddressDraft(),
    manageLinkLocal: true,
    advanced: tunnelAdvancedFromRuntime(),
    bandwidthMbps: String(DEFAULT_TUNNEL_BANDWIDTH_MBPS),
    bandwidthWeight: String(DEFAULT_OSPF_POLICY.bandwidth_weight),
    burstKb: "",
    desiredInterfaces: "",
    dynamicBandwidth: false,
    egressMbps: "",
    enabled: false,
    fouTunnelKind: DEFAULT_RUNTIME_FOU_OPTIONS.tunnel_kind,
    fouPeerPort: "5555",
    fouPort: "5555",
    healthyWindows: "2",
    includeIpv4: true,
    includeIpv6: false,
    ingressMbps: "",
    interfaceName: "",
    ipv4Pool: "",
    ipv4Prefix: "31",
    ipv6Pool: "",
    ipv6Prefix: "127",
    kind: "gre",
    latencyWeight: String(DEFAULT_OSPF_POLICY.latency_weight),
    latencyPrimaryFamily: "ipv4",
    leftClientId: "",
    leftIpv4: "",
    leftIpv6: "",
    leftRoutingDefinitionId: "",
    leftRuntimeDefinitionId: "",
    leftLocalUnderlay: "",
    leftMtu: defaultMtu,
    leftRemoteUnderlay: "",
    lossWeight: String(DEFAULT_OSPF_POLICY.loss_weight),
    maxCost: String(DEFAULT_OSPF_POLICY.max_cost),
    minCost: String(DEFAULT_OSPF_POLICY.min_cost),
    minCostDelta: "5",
    name: "",
    openvpnListenerSide: DEFAULT_RUNTIME_OPENVPN_OPTIONS.listener_side,
    openvpnPort: String(DEFAULT_RUNTIME_OPENVPN_OPTIONS.port),
    openvpnTransport: DEFAULT_RUNTIME_OPENVPN_OPTIONS.transport,
    ospfEnabled: false,
    ospfMode: "automatic",
    packetLossPercent: "0",
    plannedLatencyMs: "20",
    preference: "1",
    costFloor: "5",
    leftCostOffset: "0",
    rightCostOffset: "0",
    leftCostMultiplier: "1",
    rightCostMultiplier: "1",
    preferenceBias: String(DEFAULT_OSPF_POLICY.preference_bias),
    rightClientId: "",
    rightIpv4: "",
    rightIpv6: "",
    rightRoutingDefinitionId: "",
    rightRuntimeDefinitionId: "",
    rightLocalUnderlay: "",
    rightMtu: defaultMtu,
    rightRemoteUnderlay: "",
    routes: "",
    runtimeManager: "agent_builtin",
    runtimeTopologyVersion: "",
    staleInterfaces: "",
    staleRoutes: "",
    wireguardEndpointMode: DEFAULT_RUNTIME_WIREGUARD_OPTIONS.endpoint_mode,
    wireguardLeftKeepaliveSecs: String(
      DEFAULT_RUNTIME_WIREGUARD_OPTIONS.left_keepalive_secs,
    ),
    wireguardLeftListenPort: String(
      DEFAULT_RUNTIME_WIREGUARD_OPTIONS.left_listen_port,
    ),
    wireguardRightKeepaliveSecs: String(
      DEFAULT_RUNTIME_WIREGUARD_OPTIONS.right_keepalive_secs,
    ),
    wireguardRightListenPort: String(
      DEFAULT_RUNTIME_WIREGUARD_OPTIONS.right_listen_port,
    ),
  };
}

export function tunnelPlanFormFromRecord(record: TunnelPlanRecord): TunnelPlanForm {
  const input = record.input;
  const runtime = input.runtime_control ?? {
    manager: "agent_builtin" as const,
  };
  const topology = input.runtime_topology ?? {};
  const traffic = runtime.traffic_limit ?? {};
  const fou = runtime.fou ?? DEFAULT_RUNTIME_FOU_OPTIONS;
  const wireguard = runtime.wireguard ?? DEFAULT_RUNTIME_WIREGUARD_OPTIONS;
  const openvpn = runtime.openvpn ?? DEFAULT_RUNTIME_OPENVPN_OPTIONS;
  const ospf = input.ospf ?? null;
  const policy = ospf?.policy ?? DEFAULT_OSPF_POLICY;
  return {
    ...initialTunnelPlanForm(),
    additionalAddresses: additionalAddressDraft(input.additional_addresses),
    manageLinkLocal: input.manage_link_local ?? true,
    advanced: tunnelAdvancedFromRuntime(runtime),
    bandwidthMbps: String(input.bandwidth_mbps),
    bandwidthWeight: String(policy.bandwidth_weight),
    burstKb: optionalNumberText(traffic.burst_kb),
    desiredInterfaces: (topology.desired_interfaces ?? []).join("\n"),
    dynamicBandwidth: input.dynamic_bandwidth ?? false,
    egressMbps: kbpsToMbpsText(traffic.egress_kbps),
    enabled: record.enabled,
    fouTunnelKind: fou.tunnel_kind,
    fouPeerPort: String(fou.peer_port),
    fouPort: String(fou.port),
    healthyWindows: String(ospf?.healthy_windows ?? 2),
    includeIpv4: Boolean(input.ipv4_tunnel),
    includeIpv6: Boolean(input.ipv6_tunnel),
    ingressMbps: kbpsToMbpsText(traffic.ingress_kbps),
    interfaceName: input.interface_name,
    ipv4Pool: input.address_pool_cidr,
    ipv4Prefix: String(input.ipv4_tunnel?.prefix_len ?? 31),
    ipv6Pool: input.ipv6_address_pool_cidr ?? "",
    ipv6Prefix: String(input.ipv6_tunnel?.prefix_len ?? 127),
    kind: input.kind,
    latencyPrimaryFamily: input.latency_primary_family ?? "ipv4",
    latencyWeight: String(policy.latency_weight),
    leftClientId: input.left_client_id,
    leftIpv4: input.ipv4_tunnel?.left ?? "",
    leftIpv6: input.ipv6_tunnel?.left ?? "",
    leftRoutingDefinitionId: ospf?.left_adapter_template_id ?? "",
    leftRuntimeDefinitionId: runtime.left_adapter_template_id ?? "",
    leftLocalUnderlay: input.left_local_underlay ?? "",
    leftMtu: String(input.left_mtu ?? defaultAgentTunnelMtu(input.kind, fou.tunnel_kind) ?? ""),
    leftRemoteUnderlay: input.left_remote_underlay,
    lossWeight: String(policy.loss_weight),
    maxCost: String(policy.max_cost),
    minCost: String(policy.min_cost),
    minCostDelta: String(ospf?.min_cost_delta ?? 5),
    name: record.name,
    openvpnListenerSide: openvpn.listener_side,
    openvpnPort: String(openvpn.port),
    openvpnTransport: openvpn.transport,
    ospfEnabled: Boolean(ospf),
    ospfMode: ospf?.mode ?? "automatic",
    packetLossPercent: String((ospf?.planned_packet_loss_ratio ?? 0) * 100),
    plannedLatencyMs: String(ospf?.planned_latency_ms ?? 20),
    preference: String(ospf?.preference ?? 1),
    costFloor: String(ospf?.cost_floor ?? 5),
    leftCostOffset: String(ospf?.left_cost_offset ?? 0),
    rightCostOffset: String(ospf?.right_cost_offset ?? 0),
    leftCostMultiplier: String(ospf?.left_cost_multiplier ?? 1),
    rightCostMultiplier: String(ospf?.right_cost_multiplier ?? 1),
    preferenceBias: String(policy.preference_bias),
    rightClientId: input.right_client_id,
    rightIpv4: input.ipv4_tunnel?.right ?? "",
    rightIpv6: input.ipv6_tunnel?.right ?? "",
    rightRoutingDefinitionId: ospf?.right_adapter_template_id ?? "",
    rightRuntimeDefinitionId: runtime.right_adapter_template_id ?? "",
    rightLocalUnderlay: input.right_local_underlay ?? "",
    rightMtu: String(
      input.right_mtu ?? defaultAgentTunnelMtu(input.kind, fou.tunnel_kind) ?? "",
    ),
    rightRemoteUnderlay: input.right_remote_underlay,
    routes: (topology.routes ?? []).map(formatRuntimeRoute).join("\n"),
    runtimeManager: runtime.manager,
    runtimeTopologyVersion: topology.version ?? "",
    staleInterfaces: (topology.stale_interfaces ?? []).join("\n"),
    staleRoutes: (topology.stale_routes ?? [])
      .map(formatRuntimeRoute)
      .join("\n"),
    wireguardEndpointMode: wireguard.endpoint_mode,
    wireguardLeftKeepaliveSecs: String(wireguard.left_keepalive_secs),
    wireguardLeftListenPort: String(wireguard.left_listen_port),
    wireguardRightKeepaliveSecs: String(wireguard.right_keepalive_secs),
    wireguardRightListenPort: String(wireguard.right_listen_port),
  };
}

function formatRuntimeRoute(route: RuntimeTunnelRoute): string {
  return [
    route.destination_cidr,
    route.via ? `via=${route.via}` : null,
    route.interface_name ? `dev=${route.interface_name}` : null,
    route.metric !== null && route.metric !== undefined
      ? `metric=${route.metric}`
      : null,
  ]
    .filter(Boolean)
    .join(", ");
}

function optionalNumberText(value: number | null | undefined): string {
  return value === null || value === undefined ? "" : String(value);
}

function kbpsToMbpsText(value: number | null | undefined): string {
  return value === null || value === undefined ? "" : String(value / 1_000);
}

function mbpsToKbpsText(value: string): string {
  if (!value.trim()) return "";
  return String(Math.round(Number(value) * 1_000));
}

export function buildTunnelPlanRequest(form: TunnelPlanForm): CreateTunnelPlanRequest {
  const runtimeControl = buildRuntimeControl(form.runtimeManager, {
    burstKb: form.burstKb,
    egressKbps: mbpsToKbpsText(form.egressMbps),
    fouTunnelKind: form.kind === "fou" ? form.fouTunnelKind : undefined,
    fouPeerPort: form.kind === "fou" ? form.fouPeerPort : undefined,
    fouPort: form.kind === "fou" ? form.fouPort : undefined,
    ingressKbps: mbpsToKbpsText(form.ingressMbps),
    leftAdapterDefinitionId: form.leftRuntimeDefinitionId,
    openvpnListenerSide:
      form.runtimeManager === "agent_builtin" && form.kind === "openvpn"
        ? form.openvpnListenerSide
        : undefined,
    openvpnPort:
      form.runtimeManager === "agent_builtin" && form.kind === "openvpn"
        ? form.openvpnPort
        : undefined,
    openvpnTransport:
      form.runtimeManager === "agent_builtin" && form.kind === "openvpn"
        ? form.openvpnTransport
        : undefined,
    rightAdapterDefinitionId: form.rightRuntimeDefinitionId,
    wireguardEndpointMode:
      form.runtimeManager === "agent_builtin" && form.kind === "wireguard"
        ? form.wireguardEndpointMode
        : undefined,
    wireguardLeftKeepaliveSecs:
      form.runtimeManager === "agent_builtin" && form.kind === "wireguard"
        ? form.wireguardLeftKeepaliveSecs
        : undefined,
    wireguardLeftListenPort:
      form.runtimeManager === "agent_builtin" && form.kind === "wireguard"
        ? form.wireguardLeftListenPort
        : undefined,
    wireguardRightKeepaliveSecs:
      form.runtimeManager === "agent_builtin" && form.kind === "wireguard"
        ? form.wireguardRightKeepaliveSecs
        : undefined,
    wireguardRightListenPort:
      form.runtimeManager === "agent_builtin" && form.kind === "wireguard"
        ? form.wireguardRightListenPort
        : undefined,
  });
  const runtimeTopology =
    form.runtimeManager === "agent_builtin"
      ? buildRuntimeTopology({
          desiredText: form.desiredInterfaces,
          routesText: form.routes,
          staleRoutesText: form.staleRoutes,
          staleText: form.staleInterfaces,
          version: form.runtimeTopologyVersion,
        })
      : {};
  const mtu =
    form.runtimeManager === "agent_builtin"
      ? {
          left_mtu: integerOr(
            form.leftMtu,
            defaultAgentTunnelMtu(form.kind, form.fouTunnelKind) ?? 1500,
          ),
          right_mtu: integerOr(
            form.rightMtu,
            defaultAgentTunnelMtu(form.kind, form.fouTunnelKind) ?? 1500,
          ),
        }
      : {};
  return {
    address_pool_cidr: form.ipv4Pool.trim(),
    additional_addresses: additionalAddressesFromDraft(form.additionalAddresses),
    manage_link_local: form.manageLinkLocal,
    bandwidth_mbps: clampTunnelBandwidthMbps(form.bandwidthMbps),
    confirmed: true,
    dynamic_bandwidth: form.dynamicBandwidth,
    enabled: form.enabled,
    interface_name: form.interfaceName.trim(),
    ipv4_tunnel: form.includeIpv4
      ? addressPair(form.leftIpv4, form.rightIpv4, form.ipv4Prefix)
      : null,
    ipv6_address_pool_cidr: form.ipv6Pool.trim() || null,
    ipv6_tunnel: form.includeIpv6
      ? addressPair(form.leftIpv6, form.rightIpv6, form.ipv6Prefix)
      : null,
    kind: form.kind,
    latency_primary_family:
      form.includeIpv4 && form.includeIpv6
        ? form.latencyPrimaryFamily
        : form.includeIpv4
          ? "ipv4"
          : "ipv6",
    left_client_id: form.leftClientId,
    left_local_underlay:
      form.runtimeManager === "agent_builtin" && form.kind === "wireguard"
        ? null
        : form.leftLocalUnderlay.trim() || null,
    left_remote_underlay: form.leftRemoteUnderlay.trim(),
    ...mtu,
    name: form.name.trim(),
    ospf: form.ospfEnabled
      ? {
          healthy_windows: integerOr(form.healthyWindows, 2),
          left_adapter_template_id: form.leftRoutingDefinitionId || null,
          min_cost_delta: integerOr(form.minCostDelta, 5),
          mode: form.ospfMode,
          planned_latency_ms: numberOr(form.plannedLatencyMs, 20),
          planned_packet_loss_ratio: numberOr(form.packetLossPercent, 0) / 100,
          policy: ospfPolicyFromForm(form),
          preference: numberOr(form.preference, 1),
          cost_floor: Number(form.costFloor),
          left_cost_offset: Number(form.leftCostOffset),
          right_cost_offset: Number(form.rightCostOffset),
          left_cost_multiplier: Number(form.leftCostMultiplier),
          right_cost_multiplier: Number(form.rightCostMultiplier),
          right_adapter_template_id: form.rightRoutingDefinitionId || null,
        }
      : null,
    reserved_addresses: [],
    right_client_id: form.rightClientId,
    right_local_underlay:
      form.runtimeManager === "agent_builtin" && form.kind === "wireguard"
        ? null
        : form.rightLocalUnderlay.trim() || null,
    right_remote_underlay: form.rightRemoteUnderlay.trim(),
    runtime_control: withTunnelAdvanced(runtimeControl, form.kind, form.advanced),
    runtime_topology: runtimeTopology,
  };
}

export function tunnelPlanPreviewRequest(form: TunnelPlanForm): TunnelPlanInput {
  const { confirmed: _confirmed, enabled: _enabled, ...input } = buildTunnelPlanRequest(form);
  return input;
}

export function ospfPolicyFromForm(form: TunnelPlanForm): OspfCostPolicy {
  return {
    bandwidth_weight: numberOr(form.bandwidthWeight, 10),
    latency_weight: numberOr(form.latencyWeight, 1),
    loss_weight: numberOr(form.lossWeight, 400),
    max_cost: integerOr(form.maxCost, 65535),
    min_cost: integerOr(form.minCost, 5),
    preference_bias: numberOr(form.preferenceBias, 1),
  };
}

export function applyAllocation(
  form: TunnelPlanForm,
  response: AllocateTunnelEndpointsResponse,
): TunnelPlanForm {
  return {
    ...form,
    ...(response.ipv4_tunnel
      ? {
          includeIpv4: true,
          ipv4Prefix: String(response.ipv4_tunnel.prefix_len),
          leftIpv4: response.ipv4_tunnel.left,
          rightIpv4: response.ipv4_tunnel.right,
        }
      : {}),
    ...(response.ipv6_tunnel
      ? {
          includeIpv6: true,
          ipv6Prefix: String(response.ipv6_tunnel.prefix_len),
          leftIpv6: response.ipv6_tunnel.left,
          rightIpv6: response.ipv6_tunnel.right,
        }
      : {}),
  };
}

export function addressPair(
  left: string,
  right: string,
  prefix: string,
): TunnelAddressPair {
  return {
    left: left.trim(),
    prefix_len: integerOr(prefix, 0),
    right: right.trim(),
  };
}

export function tunnelPlanFormMatchesInitial(
  form: TunnelPlanForm,
  initialPlan: TunnelPlanRecord,
): boolean {
  try {
    return (
      JSON.stringify(buildTunnelPlanRequest(form)) ===
      JSON.stringify(
        buildTunnelPlanRequest(tunnelPlanFormFromRecord(initialPlan)),
      )
    );
  } catch {
    return false;
  }
}

export function numberOr(value: string, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function integerOr(value: string, fallback: number): number {
  return Math.trunc(numberOr(value, fallback));
}
