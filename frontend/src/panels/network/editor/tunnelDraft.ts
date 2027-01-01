import {
  DEFAULT_RUNTIME_FOU_OPTIONS,
  DEFAULT_RUNTIME_OPENVPN_OPTIONS,
  DEFAULT_RUNTIME_WIREGUARD_OPTIONS,
  defaultAgentTunnelMtu,
  isDerivedAgentTunnelMtu,
  MAX_TUNNEL_PLAN_NAME_BYTES,
} from "../../../topologyRuntime";
import { TUNNEL_SIDES } from "../../../tunnelEnds";
import type {
  AgentView,
  AllocateTunnelEndpointsResponse,
  TunnelKind,
  TunnelPlanRecord,
} from "../../../types";
import {
  applyAllocation,
  initialTunnelPlanForm,
  tunnelPlanFormFromRecord,
  type TunnelPlanForm,
} from "../tunnelForm";
import { iproute2UnderlayFamily, observedPeerAddress } from "../tunnelPrefill";
import { freePort } from "./tunnelConflicts";

/**
 * A tunnel being written. Suggestions follow from what the person chose, and
 * only into fields nobody touched: typing something, or clearing it, makes the
 * field theirs for good. Live data never changes a draft.
 */
export type SuggestedField =
  | "bandwidthMbps"
  | "fouPeerPort"
  | "fouPort"
  | "interfaceName"
  | "ipv4"
  | "ipv6"
  | "leftMtu"
  | "leftRemoteUnderlay"
  | "name"
  | "openvpnPort"
  | "rightMtu"
  | "rightRemoteUnderlay"
  | "wireguardLeftListenPort"
  | "wireguardRightListenPort";

export type TunnelDraft = {
  form: TunnelPlanForm;
  isNew: boolean;
  /** Fields a person typed or cleared. */
  owned: ReadonlySet<SuggestedField>;
};

/** What suggestions are made from. Read when the person makes a choice. */
export type DraftWorld = {
  agents: AgentView[];
  /** Interfaces that exist on a server, whoever made them. */
  interfacesOn: (clientId: string) => Iterable<string>;
  plans: readonly TunnelPlanRecord[];
};

const OWNER: Partial<Record<keyof TunnelPlanForm, SuggestedField>> = {
  bandwidthMbps: "bandwidthMbps",
  fouPeerPort: "fouPeerPort",
  fouPort: "fouPort",
  interfaceName: "interfaceName",
  ipv4Prefix: "ipv4",
  ipv6Prefix: "ipv6",
  leftIpv4: "ipv4",
  leftIpv6: "ipv6",
  leftMtu: "leftMtu",
  leftRemoteUnderlay: "leftRemoteUnderlay",
  name: "name",
  openvpnPort: "openvpnPort",
  rightIpv4: "ipv4",
  rightIpv6: "ipv6",
  rightMtu: "rightMtu",
  rightRemoteUnderlay: "rightRemoteUnderlay",
  wireguardLeftListenPort: "wireguardLeftListenPort",
  wireguardRightListenPort: "wireguardRightListenPort",
};

export function newTunnelDraft(
  kind: TunnelKind,
  leftClientId: string | null,
  world: DraftWorld,
): TunnelDraft {
  const empty: TunnelDraft = {
    form: initialTunnelPlanForm(),
    isNew: true,
    owned: new Set(),
  };
  return editDraft(
    empty,
    { kind, ...(leftClientId ? { leftClientId } : {}) },
    world,
  );
}

/** A saved tunnel is the person's own work; only derived MTUs still follow. */
export function draftOfTunnel(plan: TunnelPlanRecord): TunnelDraft {
  const { input } = plan;
  const builtin =
    (input.runtime_control?.manager ?? "agent_builtin") === "agent_builtin";
  const owned = new Set(Object.values(OWNER));
  for (const side of TUNNEL_SIDES) {
    const mtu = input[`${side}_mtu`];
    if (
      mtu == null ||
      (builtin &&
        isDerivedAgentTunnelMtu(
          input.kind,
          mtu,
          input.runtime_control?.fou?.tunnel_kind,
        ))
    ) {
      owned.delete(`${side}Mtu`);
    }
  }
  return { form: tunnelPlanFormFromRecord(plan), isNew: false, owned };
}

export function editDraft(
  draft: TunnelDraft,
  patch: Partial<TunnelPlanForm>,
  world: DraftWorld,
): TunnelDraft {
  const owned = new Set(draft.owned);
  for (const key of Object.keys(patch) as Array<keyof TunnelPlanForm>) {
    const field = OWNER[key];
    if (field) owned.add(field);
  }
  const form = { ...draft.form, ...patch };
  const before = draft.form;
  const typeChanged =
    form.kind !== before.kind ||
    form.runtimeManager !== before.runtimeManager ||
    form.fouTunnelKind !== before.fouTunnelKind;
  if (typeChanged) suggestMtu(form, owned);
  if (draft.isNew) {
    suggestOuterAddresses(form, before, owned, world);
    suggestPorts(form, owned, world);
    const serversChanged = TUNNEL_SIDES.some(
      (side) => form[`${side}ClientId`] !== before[`${side}ClientId`],
    );
    if (serversChanged && !owned.has("name")) {
      form.name = suggestName(form, world);
    }
    if ((serversChanged || typeChanged) && !owned.has("interfaceName")) {
      form.interfaceName = suggestInterface(form, world);
    }
  }
  return { ...draft, form, owned };
}

function suggestMtu(form: TunnelPlanForm, owned: ReadonlySet<SuggestedField>) {
  if (form.runtimeManager !== "agent_builtin") return;
  const mtu = defaultAgentTunnelMtu(form.kind, form.fouTunnelKind);
  if (mtu === null) return;
  for (const side of TUNNEL_SIDES) {
    if (!owned.has(`${side}Mtu`)) form[`${side}Mtu`] = String(mtu);
  }
}

/** Where a server was last seen connecting from, if the type can use it. */
function suggestOuterAddresses(
  form: TunnelPlanForm,
  before: TunnelPlanForm,
  owned: ReadonlySet<SuggestedField>,
  { agents }: DraftWorld,
) {
  const familyChanged =
    form.kind !== before.kind ||
    form.runtimeManager !== before.runtimeManager ||
    (form.fouTunnelKind !== before.fouTunnelKind &&
      iproute2UnderlayFamily(before.kind, before.fouTunnelKind) !==
        iproute2UnderlayFamily(form.kind, form.fouTunnelKind));
  const seenAt = (clientId: string) =>
    observedPeerAddress(
      agents,
      clientId,
      form.runtimeManager,
      form.kind,
      form.fouTunnelKind,
    ) ?? "";
  if (
    !owned.has("leftRemoteUnderlay") &&
    (familyChanged || form.rightClientId !== before.rightClientId)
  ) {
    form.leftRemoteUnderlay = seenAt(form.rightClientId);
  }
  if (
    !owned.has("rightRemoteUnderlay") &&
    (familyChanged || form.leftClientId !== before.leftClientId)
  ) {
    form.rightRemoteUnderlay = seenAt(form.leftClientId);
  }
}

/** The usual port of the type, or the next one that is free there. */
function suggestPorts(
  form: TunnelPlanForm,
  owned: ReadonlySet<SuggestedField>,
  { plans }: DraftWorld,
) {
  const suggest = (
    fields: ReadonlyArray<SuggestedField & keyof TunnelPlanForm>,
    usual: number,
    transport: "tcp" | "udp",
    clientIds: readonly string[],
  ) => {
    const free = String(freePort(usual, transport, clientIds, plans));
    for (const field of fields) {
      if (!owned.has(field)) Object.assign(form, { [field]: free });
    }
  };
  const { leftClientId: left, rightClientId: right } = form;
  suggest(
    ["wireguardLeftListenPort"],
    DEFAULT_RUNTIME_WIREGUARD_OPTIONS.left_listen_port,
    "udp",
    [left],
  );
  suggest(
    ["wireguardRightListenPort"],
    DEFAULT_RUNTIME_WIREGUARD_OPTIONS.right_listen_port,
    "udp",
    [right],
  );
  suggest(
    ["openvpnPort"],
    DEFAULT_RUNTIME_OPENVPN_OPTIONS.port,
    form.openvpnTransport,
    [form.openvpnListenerSide === "left" ? left : right],
  );
  suggest(["fouPort", "fouPeerPort"], DEFAULT_RUNTIME_FOU_OPTIONS.port, "udp", [
    left,
    right,
  ]);
}

function suggestName(
  form: TunnelPlanForm,
  { agents, plans }: DraftWorld,
): string {
  if (!form.leftClientId || !form.rightClientId) return "";
  const serverName = (clientId: string) =>
    agents.find((agent) => agent.id === clientId)?.display_name?.trim() ||
    clientId;
  const base = `${serverName(form.leftClientId)}-${serverName(form.rightClientId)}`;
  const taken = new Set(plans.map((plan) => plan.name));
  for (let number = 1; ; number += 1) {
    const suffix = number === 1 ? "" : `-${number}`;
    const name = `${cutToBytes(base, MAX_TUNNEL_PLAN_NAME_BYTES - suffix.length)}${suffix}`;
    if (!taken.has(name)) return name;
  }
}

function cutToBytes(value: string, limit: number): string {
  const encoder = new TextEncoder();
  let text = value;
  while (encoder.encode(text).byteLength > limit) {
    text = Array.from(text).slice(0, -1).join("");
  }
  return text;
}

const INTERFACE_PREFIX: Record<TunnelKind, string> = {
  custom: "tun",
  fou: "fou",
  gre: "gre",
  gre6: "gre6-",
  ipip: "ipip",
  openvpn: "ovpn",
  sit: "sit",
  tun_tap: "tun",
  wireguard: "wg",
};

/**
 * The first free name on both servers. It starts at 1, because the kernel
 * itself creates names such as gre0. A tunnel that is only watched exists
 * already, so its name is for the person to say.
 */
function suggestInterface(
  form: TunnelPlanForm,
  { interfacesOn, plans }: DraftWorld,
): string {
  if (
    !form.leftClientId ||
    !form.rightClientId ||
    form.runtimeManager === "external_observed"
  ) {
    return "";
  }
  const servers = [form.leftClientId, form.rightClientId];
  const taken = new Set(servers.flatMap((id) => [...interfacesOn(id)]));
  for (const plan of plans) {
    if (
      servers.includes(plan.left_client_id) ||
      servers.includes(plan.right_client_id)
    ) {
      taken.add(plan.plan.interface_name);
    }
  }
  for (let number = 1; ; number += 1) {
    const name = `${INTERFACE_PREFIX[form.kind]}${number}`;
    if (!taken.has(name)) return name;
  }
}

/** The bandwidth from the port speeds of both servers, once it is known. */
export function withSuggestedBandwidth(
  draft: TunnelDraft,
  bandwidthMbps: string | null,
): TunnelDraft {
  if (
    !draft.isNew ||
    bandwidthMbps === null ||
    draft.owned.has("bandwidthMbps") ||
    draft.form.bandwidthMbps === bandwidthMbps
  ) {
    return draft;
  }
  return { ...draft, form: { ...draft.form, bandwidthMbps } };
}

/* Tunnel addresses ---------------------------------------------------------- */

/** New tunnels get addresses by themselves, as soon as both ends are known. */
export function wantsAddresses({ form, isNew, owned }: TunnelDraft): boolean {
  if (!isNew || !form.leftClientId || !form.rightClientId) return false;
  const empty = (left: string, right: string) => !left.trim() && !right.trim();
  return (
    (form.includeIpv4 &&
      !owned.has("ipv4") &&
      empty(form.leftIpv4, form.rightIpv4)) ||
    (form.includeIpv6 &&
      !owned.has("ipv6") &&
      empty(form.leftIpv6, form.rightIpv6))
  );
}

/** Picked addresses give way to a new pick; typed ones are kept and completed. */
export function withoutPickedAddresses({
  form,
  owned,
}: TunnelDraft): TunnelPlanForm {
  return {
    ...form,
    ...(owned.has("ipv4") ? {} : { leftIpv4: "", rightIpv4: "" }),
    ...(owned.has("ipv6") ? {} : { leftIpv6: "", rightIpv6: "" }),
  };
}

export function withPickedAddresses(
  draft: TunnelDraft,
  response: AllocateTunnelEndpointsResponse,
): TunnelDraft {
  return { ...draft, form: applyAllocation(draft.form, response) };
}

/* Last used type ------------------------------------------------------------ */

const KIND_KEY = "vpsman.network.tunnelKind";

export function lastTunnelKind(kinds: readonly TunnelKind[]): TunnelKind {
  const stored = window.localStorage.getItem(KIND_KEY);
  return kinds.find((kind) => kind === stored) ?? "gre";
}

export function rememberTunnelKind(kind: TunnelKind) {
  window.localStorage.setItem(KIND_KEY, kind);
}
