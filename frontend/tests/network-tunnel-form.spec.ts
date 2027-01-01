import { expect, test } from "@playwright/test";
import {
  adapterProblems,
  conflictProblems,
} from "../src/panels/network/editor/tunnelConflicts";
import {
  draftOfTunnel,
  editDraft,
  newTunnelDraft,
  wantsAddresses,
  withoutPickedAddresses,
  withPickedAddresses,
  withSuggestedBandwidth,
  type DraftWorld,
} from "../src/panels/network/editor/tunnelDraft";
import { formProblems } from "../src/panels/network/editor/tunnelProblems";
import {
  buildTunnelPlanRequest,
  initialTunnelPlanForm,
  tunnelPlanFormFromRecord,
  tunnelPlanFormMatchesInitial,
  type TunnelPlanForm,
} from "../src/panels/network/tunnelForm";
import type {
  AgentView,
  NetworkAdapterDefinitionRecord,
  TunnelPlanRecord,
} from "../src/types";
import { tunnelPlans } from "./support/consoleLayoutFixtures";

/* The tunnel editor without its screen: what it suggests, what it refuses and
   what it sends. The control plane checks everything again. */

const NAMES = { left: "alpha", right: "bravo" };

const COMPLETE: Partial<TunnelPlanForm> = {
  interfaceName: "gre9",
  leftClientId: "a",
  leftIpv4: "10.9.0.0",
  leftRemoteUnderlay: "203.0.113.20",
  name: "alpha-bravo",
  rightClientId: "b",
  rightIpv4: "10.9.0.1",
  rightRemoteUnderlay: "198.51.100.10",
};

function formWith(change: Partial<TunnelPlanForm> = {}): TunnelPlanForm {
  return { ...initialTunnelPlanForm(), ...COMPLETE, ...change };
}

/** "field: message" for everything that is wrong. */
function problems(change: Partial<TunnelPlanForm>): string[] {
  return formProblems(formWith(change), NAMES).map(
    ({ field, message }) => `${field}: ${message}`,
  );
}

/* Checks ------------------------------------------------------------------- */

test("a complete form has no problems, an empty one names each field once", () => {
  expect(problems({})).toEqual([]);
  const empty = formProblems(initialTunnelPlanForm(), NAMES);
  expect(empty.map(({ field }) => field)).toEqual([
    "leftClientId",
    "rightClientId",
    "name",
    "interfaceName",
    "leftRemoteUnderlay",
    "rightRemoteUnderlay",
    "leftIpv4",
    "rightIpv4",
  ]);
});

test("names are measured in bytes, as the control plane does", () => {
  expect(problems({ name: "p".repeat(128) })).toEqual([]);
  expect(problems({ name: "é".repeat(64) })).toEqual([]);
  expect(problems({ name: "é".repeat(65) })).toEqual([
    "name: This name is too long, use 128 characters or fewer",
  ]);
  expect(problems({ interfaceName: "a-long-interface" })).toEqual([
    "interfaceName: Use 1 to 15 letters, numbers, dots, hyphens or underscores",
  ]);
});

test("the outer addresses fit the type of the tunnel", () => {
  expect(problems({ leftRemoteUnderlay: "2001:db8::2" })).toEqual([
    "leftRemoteUnderlay: GRE needs an IPv4 address here",
  ]);
  const overIpv6: Partial<TunnelPlanForm> = {
    kind: "gre6",
    leftLocalUnderlay: "2001:db8::1",
    leftMtu: "1448",
    leftRemoteUnderlay: "2001:db8::2",
    rightLocalUnderlay: "2001:db8::2",
    rightMtu: "1448",
    rightRemoteUnderlay: "2001:db8::1",
  };
  expect(problems(overIpv6)).toEqual([]);
  // GRE6 cannot leave its own address to the system.
  expect(problems({ ...overIpv6, leftLocalUnderlay: "" })).toEqual([
    "leftLocalUnderlay: This type needs the IPv6 address of alpha here, not a link-local one",
  ]);
  expect(problems({ ...overIpv6, rightRemoteUnderlay: "fe80::1" })).toEqual([
    "rightRemoteUnderlay: This type needs a public or private IPv6 address here, not a link-local one",
  ]);
});

test("the addresses inside belong together and are used once", () => {
  expect(problems({ rightIpv4: "10.9.0.0" })).toEqual([
    "rightIpv4: Both ends need their own address",
  ]);
  expect(problems({ rightIpv4: "10.9.0.2" })).toEqual([
    "rightIpv4: With /31 the two addresses are not in the same network",
  ]);
  const extra = initialTunnelPlanForm().additionalAddresses;
  expect(
    problems({
      additionalAddresses: {
        ...extra,
        left: { ...extra.left, ipv4: "192.0.2.10/32\n10.9.0.1/32" },
      },
    }),
  ).toEqual(["extra.left.ipv4: Line 2: this tunnel already has 10.9.0.1"]);
});

test("FOU types carry only the addresses they can", () => {
  const fou = (change: Partial<TunnelPlanForm>) =>
    problems({ kind: "fou", leftMtu: "1440", rightMtu: "1440", ...change });
  const ipv6 = { includeIpv6: true, leftIpv6: "fd09::", rightIpv6: "fd09::1" };
  expect(fou({ fouTunnelKind: "gre", ...ipv6 })).toEqual([]);
  expect(fou({ fouTunnelKind: "ipip" })).toEqual([]);
  expect(fou({ fouTunnelKind: "ipip", ...ipv6 })).toEqual([
    "fouTunnelKind: IPIP carries only IPv4. Remove the IPv6 addresses or choose GRE",
  ]);
  expect(fou({ fouTunnelKind: "sit", ...ipv6 })).toEqual([
    "fouTunnelKind: SIT carries only IPv6. Remove the IPv4 addresses or choose GRE",
  ]);
  expect(fou({ fouTunnelKind: "sit", includeIpv4: false, ...ipv6 })).toEqual([]);
});

test("IPv6 inside raises the smallest MTU, a keepalive may be zero", () => {
  expect(problems({ leftMtu: "68" })).toEqual([]);
  expect(
    problems({
      includeIpv6: true,
      leftIpv6: "fd09::",
      leftMtu: "1279",
      rightIpv6: "fd09::1",
    }),
  ).toEqual([
    "leftMtu: Enter a whole number from 1,280 to 65,535, IPv6 needs at least 1,280",
  ]);
  expect(
    problems({ kind: "wireguard", wireguardLeftKeepaliveSecs: "0" }),
  ).toEqual([]);
  expect(
    problems({ kind: "wireguard", wireguardLeftListenPort: "0" }),
  ).toEqual(["wireguardLeftListenPort: Enter a whole number from 1 to 65,535"]);
});

test("commands name a program and stay within the limits of the agent", () => {
  const hook = (argv: string, limits: { output?: string; timeout?: string } = {}) => {
    const { advanced } = initialTunnelPlanForm();
    return problems({
      advanced: {
        ...advanced,
        right: {
          ...advanced.right,
          hooks: {
            ...advanced.right.hooks,
            post_start: { argv, output: "", timeout: "", ...limits },
          },
        },
      },
    });
  };
  expect(hook("/bin/true\n\n{interface}\n")).toEqual([]);
  expect(hook("   \n")).toEqual([]);
  expect(hook("true")).toEqual([
    "hook.right.post_start: The first line is the full path of the program, starting with /",
  ]);
  expect(hook(`/bin/true\n${"x\n".repeat(32)}`)).toEqual([
    "hook.right.post_start: Use at most 32 lines of at most 4,096 characters",
  ]);
  expect(hook("/bin/true", { timeout: "121" })).toEqual([
    "hook.right.post_start: The time limit is a whole number from 1 to 120 seconds",
  ]);
  expect(hook("/bin/true", { output: "1023" })).toEqual([
    "hook.right.post_start: The output limit is a whole number from 1,024 to 65,536 bytes",
  ]);
});

/* Other tunnels and adapters ------------------------------------------------ */

function tunnel(
  id: string,
  change: Partial<TunnelPlanForm>,
  extra: Partial<TunnelPlanRecord> = {},
): TunnelPlanRecord {
  const { input } = record(formWith({ name: id, ...change }));
  return {
    enabled: true,
    id,
    input,
    kind: input.kind,
    left_client_id: input.left_client_id,
    name: input.name,
    plan: { ...input, runtime_control: input.runtime_control },
    revision: 1,
    right_client_id: input.right_client_id,
    ...extra,
  } as TunnelPlanRecord;
}

function record(form: TunnelPlanForm): { input: TunnelPlanRecord["input"] } {
  const { confirmed: _confirmed, enabled: _enabled, ...input } =
    buildTunnelPlanRequest(form) as unknown as Record<string, unknown>;
  return { input: input as unknown as TunnelPlanRecord["input"] };
}

test("another tunnel in the way is named, the tunnel itself never is", () => {
  const conflicts = (
    change: Partial<TunnelPlanForm>,
    others: TunnelPlanRecord[],
    edited?: string,
  ) =>
    conflictProblems(formWith(change), NAMES, others, edited).map(
      ({ field, message }) => `${field}: ${message}`,
    );
  const same = tunnel("alpha-bravo", {});
  expect(conflicts({}, [same])).toEqual([
    "name: Another tunnel already has this name",
    "interfaceName: alpha-bravo already uses this interface on alpha",
    "leftIpv4: alpha-bravo already uses addresses from this network",
  ]);
  expect(conflicts({}, [same], "alpha-bravo")).toEqual([]);
  // Names of interfaces only matter on the same server, addresses everywhere.
  const elsewhere = tunnel("far", {
    leftClientId: "c",
    leftIpv4: "10.9.0.4",
    rightClientId: "d",
    rightIpv4: "10.9.0.5",
  });
  expect(conflicts({}, [elsewhere])).toEqual([]);
  // A port stays taken while its tunnel is off, because it can be turned on.
  const wireguard: Partial<TunnelPlanForm> = {
    interfaceName: "wg1",
    kind: "wireguard",
    leftClientId: "b",
    leftIpv4: "10.9.0.8",
    rightClientId: "c",
    rightIpv4: "10.9.0.9",
  };
  expect(
    conflicts({ kind: "wireguard" }, [
      tunnel("ring", wireguard, { enabled: false }),
    ]),
  ).toEqual([
    "wireguardRightListenPort: ring already uses UDP 51820 on bravo",
  ]);
  expect(
    conflicts({ kind: "wireguard", wireguardRightListenPort: "51821" }, [
      tunnel("ring", wireguard),
    ]),
  ).toEqual([]);
});

test("a chosen script has to exist and to know what is asked of it", () => {
  const adapter = (id: string, definition: object) =>
    ({
      adapter_kind: "runtime_tunnel",
      definition,
      id,
      name: `script ${id}`,
    }) as NetworkAdapterDefinitionRecord;
  const check = (change: Partial<TunnelPlanForm>) =>
    adapterProblems(
      formWith({
        leftRuntimeDefinitionId: "plain",
        rightRuntimeDefinitionId: "limits",
        runtimeManager: "custom_adapter",
        ...change,
      }),
      [adapter("plain", {}), adapter("limits", { traffic_limit_command: {} })],
    ).map(({ field, message }) => `${field}: ${message}`);
  expect(check({})).toEqual([]);
  expect(check({ rightRuntimeDefinitionId: "gone" })).toEqual([
    "rightRuntimeDefinitionId: This adapter was deleted. Choose another one",
  ]);
  expect(check({ egressMbps: "10" })).toEqual([
    "ingressMbps: script plain has no command for traffic limits. Add one there, or leave the limits empty",
  ]);
  expect(check({ egressMbps: "10", leftRuntimeDefinitionId: "limits" })).toEqual(
    [],
  );
});

/* Suggestions --------------------------------------------------------------- */

const world: DraftWorld = {
  agents: [
    { display_name: "alpha", id: "a", last_ip: "198.51.100.10" },
    { display_name: "bravo", id: "b", last_ip: "203.0.113.20" },
    { display_name: "", id: "c", last_ip: "2001:db8::c" },
  ] as AgentView[],
  interfacesOn: (clientId) => (clientId === "b" ? ["eth0", "gre1"] : ["eth0"]),
  plans: [],
};

test("two servers are enough for a name, an interface and the way between them", () => {
  let draft = newTunnelDraft("gre", null, world);
  expect(draft.form.name).toBe("");
  draft = editDraft(draft, { leftClientId: "a" }, world);
  draft = editDraft(draft, { rightClientId: "b" }, world);
  expect(draft.form).toMatchObject({
    // gre1 exists on bravo, whoever made it.
    interfaceName: "gre2",
    leftRemoteUnderlay: "203.0.113.20",
    name: "alpha-bravo",
    rightRemoteUnderlay: "198.51.100.10",
  });
  expect(wantsAddresses(draft)).toBe(true);
  // The kernel needs IPv4 for GRE, so a server seen on IPv6 is left open.
  draft = editDraft(draft, { rightClientId: "c" }, world);
  expect(draft.form).toMatchObject({
    leftRemoteUnderlay: "",
    name: "alpha-c",
    rightRemoteUnderlay: "198.51.100.10",
  });
  draft = editDraft(draft, { kind: "wireguard" }, world);
  expect(draft.form).toMatchObject({
    interfaceName: "wg1",
    leftMtu: "1420",
    leftRemoteUnderlay: "2001:db8::c",
  });
});

test("a port that another tunnel listens on is not suggested again", () => {
  const taken = {
    ...world,
    plans: [
      tunnel("ring", {
        interfaceName: "wg1",
        kind: "wireguard",
        leftClientId: "b",
        rightClientId: "c",
      }),
      tunnel("tcp", {
        interfaceName: "ovpn1",
        kind: "openvpn",
        leftClientId: "b",
        openvpnTransport: "tcp",
        rightClientId: "c",
      }),
    ],
  };
  let draft = newTunnelDraft("wireguard", "a", taken);
  draft = editDraft(draft, { rightClientId: "b" }, taken);
  expect(draft.form).toMatchObject({
    wireguardLeftListenPort: "51820",
    wireguardRightListenPort: "51821",
  });
  // Another server, another port, unless somebody typed one.
  draft = editDraft(draft, { rightClientId: "d" }, taken);
  expect(draft.form.wireguardRightListenPort).toBe("51820");
  draft = editDraft(draft, { wireguardRightListenPort: "4000" }, taken);
  draft = editDraft(draft, { rightClientId: "b" }, taken);
  expect(draft.form.wireguardRightListenPort).toBe("4000");
  // UDP and TCP do not get in each other's way.
  draft = editDraft(
    draft,
    { kind: "openvpn", openvpnListenerSide: "right" },
    taken,
  );
  expect(draft.form.openvpnPort).toBe("1194");
  draft = editDraft(draft, { openvpnTransport: "tcp" }, taken);
  expect(draft.form.openvpnPort).toBe("1195");
});

test("a name that is taken gets a number", () => {
  const taken = { ...world, plans: [tunnel("alpha-bravo", {})] };
  let draft = newTunnelDraft("gre", "a", taken);
  draft = editDraft(draft, { rightClientId: "b" }, taken);
  expect(draft.form.name).toBe("alpha-bravo-2");
});

test("what was typed or cleared is never filled in again", () => {
  let draft = newTunnelDraft("gre", "a", world);
  draft = editDraft(draft, { leftRemoteUnderlay: "192.0.2.7", name: "mine" }, world);
  draft = editDraft(draft, { rightClientId: "b" }, world);
  expect(draft.form).toMatchObject({
    leftRemoteUnderlay: "192.0.2.7",
    name: "mine",
  });
  draft = editDraft(draft, { interfaceName: "" }, world);
  draft = editDraft(draft, { rightClientId: "c" }, world);
  expect(draft.form.interfaceName).toBe("");
  draft = editDraft(draft, { leftMtu: "1300" }, world);
  draft = editDraft(draft, { kind: "ipip" }, world);
  expect(draft.form).toMatchObject({ leftMtu: "1300", rightMtu: "1480" });
});

test("bandwidth follows the port speeds until somebody sets it", () => {
  let draft = newTunnelDraft("gre", "a", world);
  draft = withSuggestedBandwidth(draft, "1000");
  expect(draft.form.bandwidthMbps).toBe("1000");
  expect(withSuggestedBandwidth(draft, null)).toBe(draft);
  draft = editDraft(draft, { bandwidthMbps: "250" }, world);
  expect(withSuggestedBandwidth(draft, "500").form.bandwidthMbps).toBe("250");
});

test("picking again replaces picked addresses and keeps typed ones", () => {
  let draft = newTunnelDraft("gre", "a", world);
  draft = editDraft(draft, { rightClientId: "b" }, world);
  draft = withPickedAddresses(draft, {
    ipv4_tunnel: { left: "10.255.0.0", prefix_len: 31, right: "10.255.0.1" },
  } as never);
  expect(draft.form).toMatchObject({
    leftIpv4: "10.255.0.0",
    rightIpv4: "10.255.0.1",
  });
  expect(wantsAddresses(draft)).toBe(false);
  expect(withoutPickedAddresses(draft)).toMatchObject({
    leftIpv4: "",
    rightIpv4: "",
  });
  draft = editDraft(draft, { leftIpv4: "10.1.2.3", rightIpv4: "" }, world);
  expect(withoutPickedAddresses(draft)).toMatchObject({
    leftIpv4: "10.1.2.3",
    rightIpv4: "",
  });
});

/* A saved tunnel ------------------------------------------------------------ */

test("opening and saving a tunnel without a change changes nothing", () => {
  for (const saved of tunnelPlans as unknown as TunnelPlanRecord[]) {
    const { form } = draftOfTunnel(saved);
    expect(tunnelPlanFormMatchesInitial(form, saved)).toBe(true);
    expect(tunnelPlanFormMatchesInitial({ ...form, name: "other" }, saved)).toBe(
      false,
    );
  }
});

test("another server does not overwrite what a saved tunnel has", () => {
  const saved = tunnelPlans[0] as unknown as TunnelPlanRecord;
  const before = tunnelPlanFormFromRecord(saved);
  const { form } = editDraft(draftOfTunnel(saved), { rightClientId: "b" }, world);
  expect(form).toEqual({ ...before, rightClientId: "b" });
});
