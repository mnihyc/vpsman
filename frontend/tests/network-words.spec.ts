import { expect, test } from "@playwright/test";
import {
  changedSettings,
  describeTunnel,
} from "../src/panels/network/describeTunnel";
import {
  describedRequest,
  forwardLines,
} from "../src/panels/network/forwarding/describeForward";
import {
  buildForwardRequest,
  draftOfRule,
  duplicateName,
  forwardProblems,
  MAX_RULE_NAME_BYTES,
  newForwardDraft,
  suggestedRuleName,
  toDestination,
  toTarget,
  type ForwardDraft,
} from "../src/panels/network/forwarding/forwardDraft";
import { longestName, mapTunnel } from "../src/panels/network/map/mapWords";
import {
  buildTunnelPlanRequest,
  initialTunnelPlanForm,
  type TunnelPlanForm,
} from "../src/panels/network/tunnelForm";
import type { TunnelRow } from "../src/panels/network/useTunnelRows";
import type { PortForwardRuleRecord, TunnelPlanInput } from "../src/types";

/* What a person reads before a tunnel or a rule is saved. The same lines are
   on the page of the tunnel, in the review and in the list of changes. */

const names = {
  adapter: (id: string) => `adapter ${id}`,
  server: (id: string) => (id === "a" ? "alpha" : "bravo"),
};

/* Tunnels -------------------------------------------------------------------- */

function described(change: Partial<TunnelPlanForm>) {
  const request = buildTunnelPlanRequest({
    ...initialTunnelPlanForm(),
    interfaceName: "gre9",
    leftClientId: "a",
    leftIpv4: "10.9.0.0",
    leftRemoteUnderlay: "203.0.113.20",
    name: "alpha-bravo",
    rightClientId: "b",
    rightIpv4: "10.9.0.1",
    rightRemoteUnderlay: "198.51.100.10",
    ...change,
  });
  return describeTunnel(request as TunnelPlanInput, names);
}

/** "label: value" for the lines whose id starts like this. */
function said(change: Partial<TunnelPlanForm>, id: string): string[] {
  return described(change)
    .flatMap((group) => group.lines)
    .filter((line) => line.id.startsWith(id))
    .map((line) => `${line.label}: ${line.value}`);
}

test("a tunnel names its servers, its way and its addresses", () => {
  expect(said({}, "servers")).toEqual(["Servers: alpha ↔ bravo"]);
  expect(said({ leftLocalUnderlay: "198.51.100.10" }, "path")).toEqual([
    "From alpha: to 203.0.113.20, from its address 198.51.100.10",
    "From bravo: to 198.51.100.10",
  ]);
  expect(said({}, "ipv4")).toEqual([
    "IPv4: 10.9.0.0/31 on alpha, 10.9.0.1/31 on bravo",
  ]);
  expect(said({}, "link_local")).toEqual(["IPv6 link-local: Set by vpsman"]);
});

test("every type says how the servers find each other", () => {
  expect(
    said({ kind: "wireguard", wireguardLeftKeepaliveSecs: "0" }, "wireguard"),
  ).toEqual([
    "Fixed address: Both servers",
    "UDP port on alpha: 51820, no keepalive",
    "UDP port on bravo: 51820, keepalive every 25 s",
  ]);
  expect(said({ kind: "openvpn" }, "openvpn")).toEqual([
    "Connection: bravo connects to alpha on UDP 1194",
  ]);
  expect(said({ fouTunnelKind: "gre", kind: "fou" }, "fou")).toEqual([
    "Inside UDP: GRE, received on port 5555, sent to port 5555",
  ]);
});

test("a change is told setting by setting, and nothing else", () => {
  const changes = changedSettings(
    described({}),
    described({ bandwidthMbps: "250", egressMbps: "20" }),
  );
  expect(
    changes.map(({ after, before, label }) => `${label}: ${before} to ${after}`),
  ).toEqual([
    "Bandwidth: 100 Mbps to 250 Mbps",
    "Traffic limits: None to out 20 Mbps",
  ]);
  expect(changedSettings(described({}), described({}))).toEqual([]);
});

/* Forwarding rules ------------------------------------------------------------ */

const DRAFT: ForwardDraft = {
  ...newForwardDraft("a"),
  incoming: "80",
  name: "web",
  target: "8080",
  ...toTarget("10.0.0.5"),
};

/** "field: message" for everything that is wrong. */
function problems(change: Partial<ForwardDraft>): string[] {
  return forwardProblems({ ...DRAFT, ...change }).map(
    ({ field, message }) => `${field}: ${message}`,
  );
}

function rule(change: Partial<PortForwardRuleRecord>): PortForwardRuleRecord {
  return {
    address_family: "ipv4",
    client_id: "a",
    mappings: [
      { incoming: { end: 80, start: 80 }, target: { end: 8080, start: 8080 } },
    ],
    masquerade: true,
    mode: "dnat",
    name: "web",
    pool: null,
    protocol: "tcp",
    target_hostname: null,
    target_ip: "10.0.0.5",
    ...change,
  } as PortForwardRuleRecord;
}

test("a rule needs a server, ports, a target and a name", () => {
  expect(problems({})).toEqual([]);
  expect(
    forwardProblems(newForwardDraft()).map(({ field }) => field),
  ).toEqual(["clientId", "incoming", "targetInput", "target", "name"]);
  expect(problems({ ...toTarget("app.internal") })).toEqual([
    "targetInput: Look the name up and choose one of its addresses",
  ]);
  // Only a script may decide the target itself.
  const script = { ...toTarget(""), mode: "custom_adapter" as const };
  expect(problems({ ...script, adapterDefinitionId: "s" })).toEqual([]);
  expect(problems(script)).toEqual(["adapterDefinitionId: Choose a script"]);
  // A service on this server needs no address.
  expect(problems({ ...toTarget(""), mode: "redirect" })).toEqual([]);
});

test("the name of a rule is measured in bytes, as the control plane does", () => {
  expect(problems({ name: "é".repeat(MAX_RULE_NAME_BYTES / 2) })).toEqual([]);
  expect(problems({ name: "é".repeat(MAX_RULE_NAME_BYTES / 2 + 1) })).toEqual([
    "name: This name is too long, use 128 letters or fewer",
  ]);
});

test("names are suggested from the port and are free on that server", () => {
  const suggest = (change: Partial<ForwardDraft>, taken: string[] = []) =>
    suggestedRuleName(
      { ...DRAFT, ...change },
      taken.map((name) => rule({ name })),
    );
  expect(suggest({ incoming: "443, 8443" })).toBe("tcp-443");
  expect(suggest({ incoming: "10000-10010", protocol: "both" })).toBe(
    "port-10000-10010",
  );
  expect(suggest({}, ["tcp-80", "tcp-80-2"])).toBe("tcp-80-3");
  // The same name on another server is no conflict.
  expect(suggest({ clientId: "b" }, ["tcp-80"])).toBe("tcp-80");
  expect(suggest({ incoming: "eighty" })).toBe("");
});

test("a copy gets a free name that still fits", () => {
  const web = rule({});
  expect(duplicateName(web, [web])).toBe("web copy");
  expect(duplicateName(web, [web, rule({ name: "web copy" })])).toBe(
    "web copy 2",
  );
  const long = rule({ name: "é".repeat(64) });
  const copy = duplicateName(long, [long]);
  expect(copy).toMatch(/^é+ copy$/);
  expect(new TextEncoder().encode(copy).length).toBeLessThanOrEqual(128);
});

test("another kind of target sends nothing of the first one", () => {
  const build = (draft: ForwardDraft) =>
    buildForwardRequest(draft, {
      confirmed: true,
      enabled: true,
      hadPool: false,
    });
  const saved = draftOfRule(
    rule({ target_hostname: "app.internal", target_ip: "10.0.0.5" }),
  );
  expect(build(saved)).toMatchObject({
    masquerade: true,
    target_hostname: "app.internal",
    target_ip: "10.0.0.5",
  });
  const local = { ...saved, ...toDestination(saved, "local") };
  expect(build(local)).toMatchObject({
    address_family: "ipv4",
    masquerade: false,
    target_hostname: null,
    target_ip: null,
  });
  // The way back has everything again.
  expect({ ...local, ...toDestination(local, "address") }).toEqual(saved);
  // Several addresses begin with the one that was there.
  const several = { ...saved, ...toDestination(saved, "addresses") };
  expect(build(several).pool?.upstreams).toMatchObject([
    {
      ports: { end: 8080, start: 8080 },
      target_hostname: "app.internal",
      target_ip: "10.0.0.5",
    },
  ]);
  expect(build(several)).toMatchObject({ mappings: [], target_ip: null });
});

test("a rule reads the same before and after it is saved", () => {
  const request = buildForwardRequest(
    { ...DRAFT, incoming: "80,443", protocol: "both", target: "8080,8443" },
    { confirmed: true, enabled: true, hadPool: false },
  );
  const lines = forwardLines(describedRequest(request, "a"), names).map(
    ({ label, value }) => `${label}: ${value}`,
  );
  expect(lines).toEqual([
    "Name: web",
    "Server: alpha",
    "Comes in: TCP and UDP 80, 443 on every IPv4 address",
    "Goes to: 10.0.0.5, ports 8080, 8443",
    "Ports: 80 to 8080, 443 to 8443",
    "Replies: Through this server, the target sees this server's address",
  ]);
});

/* The map -------------------------------------------------------------------- */

test("the map writes a long name in full while it has room for it", () => {
  const label = (tunnels: number, narrow: boolean) =>
    mapTunnel(
      {
        plan: {
          left_current_ospf_cost: 31,
          name: "newyork-web-03-london-backup-05",
          plan: { ospf: {} },
          right_current_ospf_cost: 47,
        },
        status: { group: "healthy", label: "Healthy" },
      } as unknown as TunnelRow,
      names.server,
      longestName(tunnels, narrow),
    ).label;
  expect(label(8, false)).toBe("newyork-web-03-london-backup-05 · L31/R47");
  expect(label(9, false)).toBe("newyork-web-03-london-b… · L31/R47");
  expect(label(5, true)).toBe("newyork-web-03-london-b… · L31/R47");
});
