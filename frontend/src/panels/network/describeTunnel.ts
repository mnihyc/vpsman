import {
  calculateDirectionalOspfCosts,
  calculateOspfCostPreview,
  DEFAULT_RUNTIME_FOU_OPTIONS,
  DEFAULT_RUNTIME_OPENVPN_OPTIONS,
  DEFAULT_RUNTIME_WIREGUARD_OPTIONS,
  isTunnelLinkLocal,
} from "../../topologyRuntime";
import { HOOK_ORDER } from "../../tunnelAdvanced";
import { costText, routingModeLabel } from "../../tunnelRouting";
import { otherSide, TUNNEL_SIDES } from "../../tunnelEnds";
import type {
  RuntimeTunnelLifecycleHooks,
  RuntimeTunnelRoute,
  TunnelEndpointSide,
  TunnelPlanInput,
} from "../../types";
import { MANAGER_LABELS, TUNNEL_KIND_LABELS } from "./networkText";

/**
 * Every setting of a tunnel in words. The tunnel's page, the review before
 * saving and the list of changes all read the same lines.
 */
export type SettingLine = {
  id: string;
  label: string;
  value: string;
};

export type SettingGroup = {
  id: "addresses" | "commands" | "path" | "routing" | "speed" | "type";
  lines: SettingLine[];
  title: string;
};

export type SettingNames = {
  /** Name of an adapter, or its id when it is gone. */
  adapter: (id: string) => string;
  server: (clientId: string) => string;
};

export function describeTunnel(
  input: TunnelPlanInput,
  names: SettingNames,
): SettingGroup[] {
  const server = {
    left: names.server(input.left_client_id),
    right: names.server(input.right_client_id),
  };
  const manager = input.runtime_control?.manager ?? "agent_builtin";
  const builtin = manager === "agent_builtin";
  const line = (
    id: string,
    label: string,
    value: string | null | undefined | false,
  ): SettingLine[] => (value ? [{ id, label, value }] : []);
  const perServer = (
    id: string,
    label: (name: string) => string,
    value: (side: TunnelEndpointSide) => string | null | undefined | false,
  ) =>
    TUNNEL_SIDES.flatMap((side) =>
      line(`${id}.${side}`, label(server[side]), value(side)),
    );

  const groups: SettingGroup[] = [
    {
      id: "type",
      lines: [
        ...line("name", "Name", input.name),
        ...line("servers", "Servers", `${server.left} ↔ ${server.right}`),
        ...line("kind", "Type", TUNNEL_KIND_LABELS[input.kind] ?? input.kind),
        ...line("interface", "Interface", input.interface_name),
        ...line("manager", "Run by", MANAGER_LABELS[manager]),
        ...(manager === "custom_adapter"
          ? perServer(
              "script",
              (name) => `Script on ${name}`,
              (side) => {
                const id =
                  input.runtime_control?.[`${side}_adapter_template_id`];
                return id ? names.adapter(id) : "None";
              },
            )
          : []),
        ...(builtin ? typeLines(input, server) : []),
      ],
      title: "Tunnel",
    },
    {
      id: "path",
      lines: perServer(
        "path",
        (name) => `From ${name}`,
        (side) => {
          const remote = input[`${side}_remote_underlay`];
          const local = input[`${side}_local_underlay`]?.trim();
          return remote
            ? `to ${remote}${local ? `, from its address ${local}` : ""}`
            : "address of the other end not needed";
        },
      ),
      title: "How they reach each other",
    },
    { id: "addresses", lines: addressLines(input, server, builtin), title: "Tunnel addresses" },
    {
      id: "speed",
      lines: [
        ...line(
          "bandwidth",
          "Bandwidth",
          `${input.bandwidth_mbps} Mbps${input.dynamic_bandwidth ? ", follows recent speed tests up to this limit" : ""}`,
        ),
        ...(builtin
          ? perServer(
              "mtu",
              (name) => `MTU on ${name}`,
              (side) => {
                const mtu = input[`${side}_mtu`];
                return mtu == null ? null : String(mtu);
              },
            )
          : []),
        ...line("limits", "Traffic limits", limitText(input)),
      ],
      title: "Speed and limits",
    },
    { id: "routing", lines: routingLines(input, server, names), title: "Routing cost" },
  ];
  if (builtin) {
    const lines = commandLines(input, server);
    if (lines.length > 0) {
      groups.push({ id: "commands", lines, title: "Commands and routes" });
    }
  }
  return groups;
}

type Servers = Record<TunnelEndpointSide, string>;

function typeLines(input: TunnelPlanInput, server: Servers): SettingLine[] {
  const control = input.runtime_control;
  if (input.kind === "wireguard") {
    const options = control?.wireguard ?? DEFAULT_RUNTIME_WIREGUARD_OPTIONS;
    return [
      {
        id: "wireguard.fixed",
        label: "Fixed address",
        value: wireguardFixedText(options.endpoint_mode, server),
      },
      ...TUNNEL_SIDES.map((side) => ({
        id: `wireguard.port.${side}`,
        label: `UDP port on ${server[side]}`,
        value: `${options[`${side}_listen_port`]}, ${options[`${side}_keepalive_secs`] === 0 ? "no keepalive" : `keepalive every ${options[`${side}_keepalive_secs`]} s`}`,
      })),
    ];
  }
  if (input.kind === "openvpn") {
    const options = control?.openvpn ?? DEFAULT_RUNTIME_OPENVPN_OPTIONS;
    return [
      {
        id: "openvpn.listener",
        label: "Connection",
        value: `${server[otherSide(options.listener_side)]} connects to ${server[options.listener_side]} on ${options.transport.toUpperCase()} ${options.port}`,
      },
      ...TUNNEL_SIDES.flatMap((side) => {
        const lines = options[`${side}_config_override`]?.trim();
        return lines
          ? [
              {
                id: `openvpn.extra.${side}`,
                label: `Extra OpenVPN lines on ${server[side]}`,
                value: lines,
              },
            ]
          : [];
      }),
    ];
  }
  if (input.kind === "fou") {
    const options = control?.fou ?? DEFAULT_RUNTIME_FOU_OPTIONS;
    return [
      {
        id: "fou",
        label: "Inside UDP",
        value: `${options.tunnel_kind.toUpperCase()}, received on port ${options.port}, sent to port ${options.peer_port}`,
      },
    ];
  }
  return [];
}

export function wireguardFixedText(
  mode: "both" | TunnelEndpointSide,
  server: Servers,
): string {
  return mode === "both"
    ? "Both servers"
    : `Only ${server[mode]}, ${server[otherSide(mode)]} connects to it`;
}

function addressLines(
  input: TunnelPlanInput,
  server: Servers,
  builtin: boolean,
): SettingLine[] {
  const lines: SettingLine[] = [];
  for (const [id, label, pair] of [
    ["ipv4", "IPv4", input.ipv4_tunnel],
    ["ipv6", "IPv6", input.ipv6_tunnel],
  ] as const) {
    if (!pair) continue;
    lines.push({
      id,
      label,
      value: `${pair.left}/${pair.prefix_len} on ${server.left}, ${pair.right}/${pair.prefix_len} on ${server.right}`,
    });
  }
  if (input.ipv4_tunnel && input.ipv6_tunnel) {
    lines.push({
      id: "ping_family",
      label: "Pings use",
      value: input.latency_primary_family === "ipv6" ? "IPv6" : "IPv4",
    });
  }
  if (!builtin) return lines;
  for (const side of TUNNEL_SIDES) {
    const extra = input.additional_addresses?.[side];
    const addresses = [...(extra?.ipv4 ?? []), ...(extra?.ipv6 ?? [])];
    if (addresses.length === 0) continue;
    lines.push({
      id: `extra.${side}`,
      label: `Also on ${server[side]}`,
      value: addresses.join(", "),
    });
  }
  const manual = TUNNEL_SIDES.flatMap((side) =>
    [
      input.ipv6_tunnel?.[side],
      ...(input.additional_addresses?.[side].ipv6 ?? []),
    ].filter((address) => address && isTunnelLinkLocal(address)),
  );
  lines.push({
    id: "link_local",
    label: "IPv6 link-local",
    value:
      input.manage_link_local === false
        ? `Left to the system${manual.length > 0 ? ", except the ones above" : ""}`
        : `Set by vpsman${manual.length > 0 ? ", together with the ones above" : ""}`,
  });
  return lines;
}

function limitText(input: TunnelPlanInput): string {
  const limit = input.runtime_control?.traffic_limit;
  return (
    [
      limit?.ingress_kbps && `in ${limit.ingress_kbps / 1_000} Mbps`,
      limit?.egress_kbps && `out ${limit.egress_kbps / 1_000} Mbps`,
      limit?.burst_kb && `bursts up to ${limit.burst_kb} KiB`,
    ]
      .filter(Boolean)
      .join(", ") || "None"
  );
}

function routingLines(
  input: TunnelPlanInput,
  server: Servers,
  names: SettingNames,
): SettingLine[] {
  const { ospf } = input;
  if (!ospf) return [{ id: "ospf", label: "OSPF cost", value: "Off" }];
  const planned = calculateDirectionalOspfCosts(
    calculateOspfCostPreview({
      bandwidthMbps: input.bandwidth_mbps,
      latencyMs: ospf.planned_latency_ms,
      packetLossRatio: ospf.planned_packet_loss_ratio,
      policy: ospf.policy,
      preference: ospf.preference,
    }),
    ospf,
  );
  const { policy } = ospf;
  return [
    { id: "ospf", label: "OSPF cost", value: routingModeLabel(ospf.mode) },
    {
      id: "ospf.planned",
      label: "Planned values",
      value: `${ospf.planned_latency_ms} ms, ${trim(ospf.planned_packet_loss_ratio * 100)}% loss, gives ${costText(planned.left, planned.right)}`,
    },
    {
      id: "ospf.preference",
      label: "Preference",
      value: `${ospf.preference}, rounded down to steps of ${ospf.cost_floor}`,
    },
    ...TUNNEL_SIDES.map((side) => ({
      id: `ospf.adjust.${side}`,
      label: `${server[side]} to ${server[otherSide(side)]}`,
      value: adjustmentText(
        ospf[`${side}_cost_offset`],
        ospf[`${side}_cost_multiplier`],
      ),
    })),
    {
      id: "ospf.delta",
      label: "Smallest change",
      value: String(ospf.min_cost_delta),
    },
    {
      id: "ospf.windows",
      label: "Good tests needed",
      value: `${ospf.healthy_windows} in a row, for automatic changes`,
    },
    {
      id: "ospf.weights",
      label: "Weights",
      value: `latency ${policy.latency_weight}, loss ${policy.loss_weight}, bandwidth ${policy.bandwidth_weight}, bias ${policy.preference_bias}`,
    },
    {
      id: "ospf.bounds",
      label: "Limits",
      value: `${policy.min_cost} to ${policy.max_cost}`,
    },
    ...TUNNEL_SIDES.map((side) => {
      const adapter = ospf[`${side}_adapter_template_id`];
      return {
        id: `ospf.command.${side}`,
        label: `Command on ${server[side]}`,
        value: adapter ? names.adapter(adapter) : "The server's preset",
      };
    }),
  ];
}

function adjustmentText(offset: number, multiplier: number): string {
  if (offset === 0 && multiplier === 1) return "No adjustment";
  return [
    offset !== 0 && `${offset > 0 ? "plus" : "minus"} ${Math.abs(offset)}`,
    multiplier !== 1 && `times ${multiplier}`,
  ]
    .filter(Boolean)
    .join(", then ");
}

const HOOK_LABELS: Record<keyof RuntimeTunnelLifecycleHooks, string> = {
  post_shutdown: "After stop",
  post_start: "After start",
  pre_shutdown: "Before stop",
  pre_start: "Before start",
};

export function hookLabel(hook: keyof RuntimeTunnelLifecycleHooks): string {
  return HOOK_LABELS[hook];
}

function commandLines(input: TunnelPlanInput, server: Servers): SettingLine[] {
  const topology = input.runtime_topology;
  return [
    ...TUNNEL_SIDES.flatMap((side) =>
      HOOK_ORDER.flatMap((hook) => {
        const command = input.runtime_control?.hooks?.[side]?.[hook];
        return command
          ? [
              {
                id: `hook.${hook}.${side}`,
                label: `${HOOK_LABELS[hook]} on ${server[side]}`,
                value: command.argv.join(" "),
              },
            ]
          : [];
      }),
    ),
    ...listLine(
      "interfaces",
      "Interfaces that must exist",
      topology?.desired_interfaces,
    ),
    ...listLine(
      "stale_interfaces",
      "Interfaces to remove",
      topology?.stale_interfaces,
    ),
    ...listLine("routes", "Routes", topology?.routes?.map(routeText)),
    ...listLine(
      "stale_routes",
      "Routes to remove",
      topology?.stale_routes?.map(routeText),
    ),
  ];
}

function listLine(
  id: string,
  label: string,
  values: readonly string[] | undefined,
): SettingLine[] {
  return values && values.length > 0
    ? [{ id, label, value: values.join(", ") }]
    : [];
}

function routeText(route: RuntimeTunnelRoute): string {
  return [
    route.destination_cidr,
    route.via && `via ${route.via}`,
    route.interface_name && `dev ${route.interface_name}`,
    route.metric != null && `metric ${route.metric}`,
  ]
    .filter(Boolean)
    .join(" ");
}

function trim(value: number): string {
  return String(Math.round(value * 1_000) / 1_000);
}

/* Changes ------------------------------------------------------------------- */

export type SettingChange = {
  after: string;
  before: string;
  id: string;
  label: string;
};

/** What saving would change, setting by setting, in the order of the form. */
export function changedSettings(
  before: readonly SettingGroup[],
  after: readonly SettingGroup[],
): SettingChange[] {
  return changedLines(
    before.flatMap((group) => group.lines),
    after.flatMap((group) => group.lines),
  );
}

export function changedLines(
  before: readonly SettingLine[],
  after: readonly SettingLine[],
): SettingChange[] {
  const old = new Map(before.map((line) => [line.id, line]));
  const kept = new Set(after.map((line) => line.id));
  return [
    ...after.flatMap((line) => {
      const previous = old.get(line.id)?.value ?? "None";
      return previous === line.value
        ? []
        : [{ after: line.value, before: previous, id: line.id, label: line.label }];
    }),
    ...[...old.values()]
      .filter((line) => !kept.has(line.id))
      .map((line) => ({
        after: "None",
        before: line.value,
        id: line.id,
        label: line.label,
      })),
  ];
}
