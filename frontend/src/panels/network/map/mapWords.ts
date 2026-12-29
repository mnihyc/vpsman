import type { ServerState } from "../../../agentDisplayState";
import type { TunnelPlanRecord } from "../../../types";
import { lossPercent, megabits, milliseconds, plural } from "../networkText";
import type { TunnelRow } from "../useTunnelRows";
import type { MapServer, MapTunnel } from "./MapCanvas";

/**
 * Longer names are cut on the map. The tooltip has all of it. Few tunnels leave
 * room for a name made of two server names: up to these numbers, long labels
 * find a free place about as often as short ones, also in a small window.
 */
export function longestName(tunnelCount: number, narrow: boolean): number {
  return tunnelCount <= (narrow ? 4 : 8) ? 44 : 24;
}

/**
 * "sfo-fra · 14", or "sfo-fra · L31/R47" when the directions differ. The cost
 * is what the servers reported last, "?" while one of them has not.
 */
function tunnelLabel(plan: TunnelPlanRecord, longest: number): string {
  const name =
    plan.name.length > longest
      ? `${plan.name.slice(0, longest - 1)}…`
      : plan.name;
  if (!plan.plan.ospf) return name;
  const { left_current_ospf_cost: left, right_current_ospf_cost: right } = plan;
  const cost =
    left === right
      ? String(left ?? "?")
      : `L${left ?? "?"}/R${right ?? "?"}`;
  return `${name} · ${cost}`;
}

export function mapTunnel(
  row: TunnelRow,
  name: (clientId: string) => string,
  longest: number,
): MapTunnel {
  const { edge, plan, status } = row;
  const left = name(plan.left_client_id);
  const right = name(plan.right_client_id);
  const { left_current_ospf_cost: there, right_current_ospf_cost: back } = plan;
  const measured = [
    milliseconds(edge?.latest_latency_avg_ms),
    edge?.latest_packet_loss_ratio != null &&
      `${lossPercent(edge.latest_packet_loss_ratio)} loss`,
    megabits(edge?.latest_speed_mbps),
  ].filter(Boolean);
  return {
    id: plan.id,
    label: tunnelLabel(plan, longest),
    left: plan.left_client_id,
    right: plan.right_client_id,
    routed: Boolean(plan.plan.ospf),
    state:
      status.group === "healthy"
        ? "healthy"
        : status.group === "problem"
          ? "problem"
          : "unconfirmed",
    title: [
      plan.name,
      `${left} ↔ ${right}`,
      [status.label, status.detail].filter(Boolean).join(". "),
      measured.join(", "),
      plan.plan.ospf &&
        (there === back
          ? `Cost ${there ?? "not reported yet"}`
          : `Cost ${there ?? "unknown"} from ${left}, ${back ?? "unknown"} from ${right}`),
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

export function mapServer(
  id: string,
  {
    name,
    rows,
    state,
    tags,
  }: {
    name: string;
    rows: readonly TunnelRow[];
    /** Missing for a server that was deleted. */
    state: ServerState | undefined;
    tags: readonly string[];
  },
): MapServer {
  const problems = rows.filter((row) => row.status.group === "problem").length;
  const calm = state?.tone === "ok";
  const detail = [
    calm ? placeOf(tags) : (state?.label ?? "Deleted"),
    plural(rows.length, "tunnel"),
  ]
    .filter(Boolean)
    .join(", ");
  return {
    detail,
    id,
    name,
    state:
      state === undefined || state.tone === "info" ? "off" : toneOf(state.tone),
    title: [
      name,
      state ? `${state.label}. ${state.detail}` : "This server was deleted.",
      `${plural(rows.length, "tunnel")}${problems > 0 ? `, ${problems} with a problem` : ""}`,
      tags.slice(0, 6).join(", "),
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

function toneOf(tone: ServerState["tone"]): MapServer["state"] {
  return tone === "bad" || tone === "ok" || tone === "warn" ? tone : "off";
}

/** Where a server stands, if its tags say so. */
function placeOf(tags: readonly string[]): string | null {
  for (const key of ["country:", "region:"]) {
    const tag = tags.find((candidate) => candidate.startsWith(key));
    if (tag) return tag.slice(key.length);
  }
  return null;
}

export function searchText(
  { plan, status }: TunnelRow,
  describe: (clientId: string) => string,
): string {
  return [
    plan.name,
    plan.id,
    plan.kind,
    plan.plan.interface_name,
    plan.plan.ipv4_tunnel?.left,
    plan.plan.ipv4_tunnel?.right,
    plan.plan.ipv6_tunnel?.left,
    plan.plan.ipv6_tunnel?.right,
    status.label,
    status.detail,
    describe(plan.left_client_id),
    describe(plan.right_client_id),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}
