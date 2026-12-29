import { expect, test } from "@playwright/test";
import {
  additionalAddressDraft,
  additionalAddressLines,
  buildTunnelAllocationRequest,
  additionalAddressesFromDraft,
  buildRuntimeControl,
  DEFAULT_RUNTIME_FOU_OPTIONS,
  FOU_TUNNEL_KINDS,
  FOU_TUNNEL_KIND_DETAILS,
  calculateOspfCostPreview,
  calculateDirectionalOspfCosts,
  clampTunnelBandwidthMbps,
  defaultAgentTunnelMtu,
  isDerivedAgentTunnelMtu,
  isTunnelLinkLocal,
} from "../src/topologyRuntime";
import { networkSpeedServerSide } from "../src/topologyNetworkJobs";
import type { TunnelOspfConfig } from "../src/types";

const directionalOspf: TunnelOspfConfig = {
  mode: "reviewed", planned_latency_ms: 20, planned_packet_loss_ratio: 0,
  preference: 1, left_cost_offset: 0, right_cost_offset: 0,
  left_cost_multiplier: 1, right_cost_multiplier: 1, cost_floor: 5,
  min_cost_delta: 5, healthy_windows: 2,
  policy: { latency_weight: 1, loss_weight: 400, bandwidth_weight: 10, preference_bias: 1, min_cost: 5, max_cost: 65535 },
};

test("directional OSPF costs add then multiply independently before flooring", () => {
  expect(calculateDirectionalOspfCosts(49, {
    ...directionalOspf, left_cost_offset: 28, left_cost_multiplier: 1.49,
  })).toEqual({ left: 110, right: 45 });
  for (const base of [50, 54]) {
    expect(calculateDirectionalOspfCosts(base, directionalOspf)).toEqual({ left: 50, right: 50 });
  }
  expect(calculateDirectionalOspfCosts(49, {
    ...directionalOspf, left_cost_offset: -18, right_cost_multiplier: 0.5,
  })).toEqual({ left: 30, right: 20 });
});

test("directional OSPF arithmetic preserves decimal bucket boundaries and clamps finite extremes", () => {
  expect(calculateDirectionalOspfCosts(100, {
    ...directionalOspf, left_cost_multiplier: 1.15, right_cost_multiplier: 1e-308,
  })).toEqual({ left: 115, right: 5 });
  expect(calculateDirectionalOspfCosts(49, {
    ...directionalOspf, left_cost_offset: Number.MAX_VALUE, left_cost_multiplier: Number.MAX_VALUE,
    right_cost_offset: -Number.MAX_VALUE,
  })).toEqual({ left: 65535, right: 5 });
  expect(calculateDirectionalOspfCosts(10, {
    ...directionalOspf, left_cost_offset: -9.9, left_cost_multiplier: 50,
  }).left).toBe(5);
  expect(calculateDirectionalOspfCosts(49, {
    ...directionalOspf, cost_floor: 1,
  })).toEqual({ left: 49, right: 49 });
  expect(calculateDirectionalOspfCosts(49, {
    ...directionalOspf, left_cost_multiplier: 2,
    policy: { ...directionalOspf.policy, min_cost: 47, max_cost: 52 },
  })).toEqual({ left: 52, right: 47 });
});

test("invalid OSPF directional drafts do not display a fabricated valid cost", () => {
  expect(calculateDirectionalOspfCosts(49, { ...directionalOspf, left_cost_multiplier: 0 })).toEqual({ left: null, right: 45 });
  expect(calculateDirectionalOspfCosts(49, { ...directionalOspf, left_cost_offset: Infinity }).left).toBeNull();
  expect(calculateDirectionalOspfCosts(49, { ...directionalOspf, cost_floor: 1.5 })).toEqual({ left: null, right: null });
});

test("FOU type owns derived protocol, family support and editable MTU baseline", () => {
  expect(FOU_TUNNEL_KINDS).toEqual(["gre", "gre6", "ipip", "sit"]);
  expect(DEFAULT_RUNTIME_FOU_OPTIONS.tunnel_kind).toBe("gre");
  for (const [kind, protocol, mtu] of [["gre", 47, 1468], ["gre6", 47, 1440], ["ipip", 4, 1472], ["sit", 41, 1472]] as const) {
    const runtime = buildRuntimeControl("agent_builtin", {
      ingressKbps: "", egressKbps: "", burstKb: "", fouTunnelKind: kind,
      fouPort: "15555", fouPeerPort: "15556",
    });
    expect(runtime.fou).toEqual({tunnel_kind: kind, port: 15555, peer_port: 15556});
    expect(runtime.fou).not.toHaveProperty("ipproto");
    expect(FOU_TUNNEL_KIND_DETAILS[kind].ip_protocol).toBe(protocol);
    expect(defaultAgentTunnelMtu("fou", kind)).toBe(mtu);
    expect(isDerivedAgentTunnelMtu("fou", mtu, kind)).toBe(true);
    expect(isDerivedAgentTunnelMtu("fou", 1400, kind)).toBe(false);
  }
  expect(() => buildRuntimeControl("agent_builtin", {
    ingressKbps: "", egressKbps: "", burstKb: "", fouTunnelKind: "47" as never,
  })).toThrow("FOU tunnel type must be GRE, GRE6, IPIP, or SIT");
});

test("FOU defaults do not add serialized options to unrelated runtime controls", () => {
  expect(buildRuntimeControl("agent_builtin", {ingressKbps: "", egressKbps: "", burstKb: ""})).not.toHaveProperty("fou");
});

test("additional tunnel addresses round trip independently without changing editable lines", () => {
  const addresses = {
    left: { ipv4: ["192.0.2.1/32"], ipv6: [] },
    right: { ipv4: [], ipv6: ["fd00::2/128", "fe80::2/64"] },
  };
  const draft = additionalAddressDraft(addresses);
  expect(additionalAddressesFromDraft(draft)).toEqual(addresses);
  draft.left.ipv6 = "\n  fd00::1/128  \r\n\nfe80::1/64\n";
  const before = structuredClone(draft);
  expect(additionalAddressesFromDraft(draft).left.ipv6).toEqual(["fd00::1/128", "fe80::1/64"]);
  expect(additionalAddressesFromDraft(draft).right).toEqual(addresses.right);
  expect(draft).toEqual(before);
  draft.right.ipv6 = "";
  expect(additionalAddressesFromDraft(draft).right.ipv6).toEqual([]);
  expect(additionalAddressLines("\n \r\n")).toEqual([]);
});

test("allocation preserves filled endpoints and masks without reserving Additional addresses", () => {
  const draft = {
    includeIpv4: true, includeIpv6: true,
    ipv4Pool: "10.0.0.0/8", ipv6Pool: "fd00::/64",
    ipv4Prefix: "24", ipv6Prefix: "124",
    leftIpv4: "192.0.2.1", rightIpv4: "192.0.2.2",
    leftIpv6: "fd01::1", rightIpv6: "fd01::2",
    additionalAddresses: additionalAddressDraft(),
  };
  draft.additionalAddresses.left.ipv4 = " 10.255.0.2/32\n10.255.0.3/24\n";
  const before = structuredClone(draft);
  const request = buildTunnelAllocationRequest(draft, "edited-plan");
  expect(request.plan_id).toBe("edited-plan");
  expect(request.ipv4_prefix_len).toBe(24);
  expect(request.ipv6_prefix_len).toBe(124);
  expect(request.preferred_ipv4_tunnel).toEqual({ left: "192.0.2.1", right: "192.0.2.2", prefix_len: 24 });
  expect(request.preferred_ipv6_tunnel).toEqual({ left: "fd01::1", right: "fd01::2", prefix_len: 124 });
  expect(request).not.toHaveProperty("additional_addresses");
  expect(request.reserved_addresses).toBeUndefined();
  expect(draft).toEqual(before);
  draft.leftIpv4 = "";
  expect(buildTunnelAllocationRequest(draft).preferred_ipv4_tunnel).toEqual({ left: "", right: "192.0.2.2", prefix_len: 24 });
  draft.leftIpv4 = "192.0.2.1";
  draft.rightIpv4 = "";
  expect(buildTunnelAllocationRequest(draft).preferred_ipv4_tunnel).toEqual({ left: "192.0.2.1", right: "", prefix_len: 24 });
  draft.leftIpv6 = "";
  expect(buildTunnelAllocationRequest(draft).preferred_ipv6_tunnel).toEqual({ left: "", right: "fd01::2", prefix_len: 124 });
  draft.leftIpv6 = "fd01::1";
  draft.rightIpv6 = "";
  expect(buildTunnelAllocationRequest(draft).preferred_ipv6_tunnel).toEqual({ left: "fd01::1", right: "", prefix_len: 124 });
  draft.leftIpv4 = "";
  draft.rightIpv4 = "";
  expect(buildTunnelAllocationRequest(draft).preferred_ipv4_tunnel).toBeNull();
  expect(buildTunnelAllocationRequest(draft).ipv4_prefix_len).toBe(24);
  draft.ipv4Prefix = "";
  expect(() => buildTunnelAllocationRequest(draft)).toThrow("IPv4 prefix");
  draft.includeIpv4 = false;
  expect(buildTunnelAllocationRequest(draft).preferred_ipv4_tunnel).toBeNull();
});

test("link-local classification preserves link scope across the entire fe80::/10 range", () => {
  for (const address of ["fe80::1", "FE9A::1/64", "feaf::1", "febf::1/128"]) {
    expect(isTunnelLinkLocal(address)).toBe(true);
  }
  for (const address of ["fec0::1", "fd00::1", "192.0.2.1"]) {
    expect(isTunnelLinkLocal(address)).toBe(false);
  }
});

const runtimeControlValues = {
  burstKb: "",
  egressKbps: "",
  ingressKbps: "",
};

function previewCost(
  bandwidthMbps: number,
  latencyMs = 20,
  packetLossRatio = 0,
  preference = 1,
) {
  return calculateOspfCostPreview({
    bandwidthMbps,
    latencyMs,
    packetLossRatio,
    preference,
  });
}

test("OSPF preview keeps arbitrary bandwidth Mbps smooth and bounded", () => {
  expect(previewCost(10)).toBe(52);
  expect(previewCost(20)).toBe(42);
  expect(previewCost(50)).toBe(34);
  expect(previewCost(100)).toBe(30);
  expect(previewCost(250)).toBe(26);
  expect(previewCost(500)).toBe(24);
  expect(previewCost(1000)).toBe(23);
  expect(previewCost(5000)).toBe(21);
  expect(previewCost(10000)).toBe(21);

  let previous = previewCost(10);
  for (let bandwidthMbps = 11; bandwidthMbps <= 10000; bandwidthMbps += 1) {
    const current = previewCost(bandwidthMbps);
    expect(
      current,
      `cost increased from ${previous} to ${current} at ${bandwidthMbps} Mbps`,
    ).toBeLessThanOrEqual(previous);
    expect(
      previous - current,
      `cost changed too abruptly from ${previous} to ${current} at ${bandwidthMbps} Mbps`,
    ).toBeLessThanOrEqual(2);
    previous = current;
  }

  const lowBandwidthGain = previewCost(10) - previewCost(100);
  const midBandwidthGain = previewCost(100) - previewCost(1000);
  const highBandwidthGain = previewCost(1000) - previewCost(10000);
  expect(lowBandwidthGain).toBeGreaterThan(midBandwidthGain);
  expect(midBandwidthGain).toBeGreaterThan(highBandwidthGain);
  expect(previewCost(10000, 70)).toBeGreaterThan(previewCost(10, 20));
});

test("OSPF preview handles non-preset operator bandwidth values", () => {
  expect(previewCost(123)).toBe(29);
  expect(previewCost(1234)).toBe(23);
  expect(previewCost(9876)).toBe(21);

  expect(previewCost(10) - previewCost(100)).toBeGreaterThan(
    previewCost(100) - previewCost(1000),
  );
  expect(previewCost(100) - previewCost(1000)).toBeGreaterThan(
    previewCost(1000) - previewCost(10000),
  );
});

test("OSPF preview has no legacy bandwidth tier cliffs", () => {
  for (const legacyTier of [100, 1000, 5000, 10000]) {
    const lower = Math.max(10, legacyTier - 1);
    const upper = Math.min(10000, legacyTier + 1);
    const costs = Array.from(
      { length: upper - lower + 1 },
      (_value, index) => previewCost(lower + index),
    );
    const minCost = Math.min(...costs);
    const maxCost = Math.max(...costs);
    expect(
      maxCost - minCost,
      `legacy tier ${legacyTier} has a preview cliff across ${lower}..=${upper}: ${costs.join(", ")}`,
    ).toBeLessThanOrEqual(1);
  }
});

test("OSPF preview balances arbitrary bandwidth against loss latency and preference", () => {
  const baselineLowBandwidth = previewCost(10, 20, 0, 1);

  expect(previewCost(10000, 70, 0, 1)).toBeGreaterThan(baselineLowBandwidth);
  expect(previewCost(10000, 20, 0.1, 1)).toBeGreaterThan(baselineLowBandwidth);
  expect(previewCost(100, 20, 0, 1.2)).toBeLessThan(
    previewCost(10000, 20, 0, 0.8),
  );
});

test("OSPF preview keeps full bandwidth advantage bounded", () => {
  const slowHealthy = previewCost(10, 20, 0, 1);
  const fastHealthy = previewCost(10000, 20, 0, 1);
  const fullBandwidthAdvantage = slowHealthy - fastHealthy;

  expect(fullBandwidthAdvantage).toBe(31);
  expect(
    previewCost(10000, 20 + fullBandwidthAdvantage + 1, 0, 1),
  ).toBeGreaterThan(slowHealthy);
  expect(
    previewCost(10000, 20, (fullBandwidthAdvantage + 1) / 400, 1),
  ).toBeGreaterThan(slowHealthy);
});

test("OSPF preview keeps bandwidth secondary to path health", () => {
  for (const latencyMs of [5, 20, 80, 180]) {
    expect(previewCost(10000, latencyMs + 32, 0, 1)).toBeGreaterThan(
      previewCost(10, latencyMs, 0, 1),
    );
    expect(previewCost(10000, latencyMs, 0.08, 1)).toBeGreaterThan(
      previewCost(10, latencyMs, 0, 1),
    );
  }

  expect(previewCost(10000, 20, 0, 0.8)).toBeGreaterThan(
    previewCost(10000, 20, 0, 1.2),
  );
});

test("OSPF preview clamps bandwidth and applies operator preference predictably", () => {
  expect(clampTunnelBandwidthMbps(1)).toBe(10);
  expect(clampTunnelBandwidthMbps(10)).toBe(10);
  expect(clampTunnelBandwidthMbps(1234.4)).toBe(1234);
  expect(clampTunnelBandwidthMbps(1234.5)).toBe(1235);
  expect(clampTunnelBandwidthMbps(20000)).toBe(10000);

  expect(previewCost(1)).toBe(previewCost(10));
  expect(previewCost(20000)).toBe(previewCost(10000));
  expect(previewCost(100, 20, 0, 2)).toBe(15);
  expect(previewCost(100, 20, 0, 0.01)).toBe(300);
  expect(previewCost(100, 20, 0.01, 1)).toBe(34);
});

test("OSPF preview sanitizes temporary numeric form states", () => {
  expect(previewCost(Number.NaN)).toBe(previewCost(100));
  expect(previewCost(Number.POSITIVE_INFINITY)).toBe(previewCost(100));
  expect(
    calculateOspfCostPreview({
      bandwidthMbps: 100,
      latencyMs: Number.NaN,
      packetLossRatio: Number.POSITIVE_INFINITY,
      preference: Number.NaN,
    }),
  ).toBe(10);
  expect(previewCost(100, -20, -1, -1)).toBe(100);
});

test("Agent builtin tunnel MTU defaults account for encapsulation", () => {
  expect(defaultAgentTunnelMtu("gre")).toBe(1476);
  expect(defaultAgentTunnelMtu("ipip")).toBe(1480);
  expect(defaultAgentTunnelMtu("sit")).toBe(1480);
  expect(defaultAgentTunnelMtu("fou")).toBe(1468);
  expect(defaultAgentTunnelMtu("gre6")).toBe(1448);
  expect(defaultAgentTunnelMtu("wireguard")).toBe(1420);
  expect(defaultAgentTunnelMtu("openvpn")).toBe(1500);
  expect(defaultAgentTunnelMtu("tun_tap")).toBeNull();
  expect(defaultAgentTunnelMtu("custom")).toBeNull();
});

test("only absent or kind-default Agent builtin MTUs remain derived", () => {
  expect(isDerivedAgentTunnelMtu("gre", null)).toBe(true);
  expect(isDerivedAgentTunnelMtu("gre", 1476)).toBe(true);
  expect(isDerivedAgentTunnelMtu("gre", 1400)).toBe(false);
  expect(isDerivedAgentTunnelMtu("wireguard", 1476)).toBe(false);
});

test("network speed directions map to the receiving endpoint", () => {
  expect(networkSpeedServerSide("left_to_right")).toBe("right");
  expect(networkSpeedServerSide("right_to_left")).toBe("left");
});

test("WireGuard runtime accepts zero keepalive without relaxing port validation", () => {
  const control = buildRuntimeControl("agent_builtin", {
    ...runtimeControlValues,
    wireguardEndpointMode: "both",
    wireguardLeftKeepaliveSecs: "0",
    wireguardLeftListenPort: "51820",
    wireguardRightKeepaliveSecs: "25",
    wireguardRightListenPort: "51821",
  });

  expect(control.wireguard).toEqual({
    endpoint_mode: "both",
    left_keepalive_secs: 0,
    left_listen_port: 51820,
    right_keepalive_secs: 25,
    right_listen_port: 51821,
  });
  expect(() =>
    buildRuntimeControl("agent_builtin", {
      ...runtimeControlValues,
      wireguardEndpointMode: "both",
      wireguardLeftListenPort: "0",
    }),
  ).toThrow("Invalid numeric value 0");
  expect(() =>
    buildRuntimeControl("agent_builtin", {
      ...runtimeControlValues,
      wireguardEndpointMode: "both",
      wireguardLeftKeepaliveSecs: "0.5",
    }),
  ).toThrow("Invalid non-negative integer value 0.5");
});
