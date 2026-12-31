import { RouteLink, useServers } from "../../../console/navigation";
import { endCostLabel } from "../../../tunnelRouting";
import type {
  NetworkAdapterKind,
  NetworkAdapterPreviewResponse,
} from "../../../types";
import { Status } from "../../../ui/display";
import { plural } from "../networkText";

type Resource = NetworkAdapterPreviewResponse["affected_resources"][number];

export function impactSummary(
  kind: NetworkAdapterKind,
  resources: readonly Resource[],
): string {
  if (!resources.length)
    return "Nothing uses this adapter yet. No server work is queued.";
  const active = resources.filter((item) => item.enabled);
  const now = new Set(active.flatMap((item) => item.client_ids));
  const pending = resources.filter((item) => item.cleanup_pending);
  if (kind === "routing_cost") {
    return now.size
      ? `Clears the last cost and verification on ${plural(now.size, "server")}. The next check or cost change uses the new commands. Nothing runs right now.`
      : "Only disabled tunnels refer to this adapter. Nothing runs right now.";
  }
  if (!active.length)
    return pending.length
      ? "Only cleanup is queued for previous bindings. No rule is started."
      : "Only disabled resources refer to this adapter. They stay off. Nothing runs right now.";
  const unit = kind === "runtime_tunnel" ? "tunnel" : "forwarding rule";
  return (
    `${plural(active.length, unit)} on ${plural(now.size, "server")} may be interrupted as the agent removes old settings and applies new ones.` +
    (pending.length
      ? ` ${plural(pending.length, "earlier binding")} still ${pending.length === 1 ? "needs" : "need"} cleanup.`
      : "")
  );
}

function statusOf(resource: Resource) {
  if (resource.cleanup_pending) return "Cleanup only";
  if (!resource.enabled) return "Off, stays off";
  if (resource.kind === "routing_cost") return "Verify again";
  return resource.kind === "runtime_tunnel" ? "Tunnel restart" : "Reapply rule";
}

function timing(status: string | undefined) {
  switch (status) {
    case "online":
      return "Online";
    case "revoked":
      return "Access revoked";
    case "suspended":
      return "Suspended";
    case "never":
      return "On first connection";
    case "disconnected":
    case "offline":
      return "On reconnect";
    case "stale":
      return "Connection stale";
    default:
      return "Connection unknown";
  }
}

/** Show only the bound ends. The peer is useful for context, but does not
 * itself get changed unless it is separately bound to this adapter. */
export function AdapterImpact({
  resources,
  links = false,
}: {
  resources: readonly Resource[];
  links?: boolean;
}) {
  const { name, byId } = useServers();
  if (!resources.length) return null;
  return (
    <ul aria-label="What uses this adapter" className="netAffected">
      {resources.map((item) => {
        const label = item.resource_name;
        const routing = item.kind === "routing_cost";
        const active = item.enabled || item.cleanup_pending;
        const ends = item.endpoints ?? [];
        return (
          <li key={item.kind + ":" + item.resource_id}>
            <div className="btnRow">
              <strong>
                {links ? (
                  <RouteLink
                    view="Network"
                    subpage={
                      item.kind === "port_forward"
                        ? "port_forwards"
                        : "tunnel_plans"
                    }
                    item={item.resource_id}
                  >
                    {label}
                  </RouteLink>
                ) : (
                  label
                )}
              </strong>
              <Status tone={active ? (routing ? "info" : "warn") : "off"}>
                {statusOf(item)}
              </Status>
              {item.revision != null && (
                <span className="muted">Revision {item.revision}</span>
              )}
            </div>
            {ends.map((end) => (
              <span key={end.side}>
                {end.side === "left" ? "Left" : "Right"} · {name(end.client_id)}{" "}
                · Peer {name(end.peer_id)}
                {routing &&
                  end.verification &&
                  ` · ${endCostLabel(end.verification).label}`}
                {routing &&
                  end.observed_cost != null &&
                  ` · Last cost ${end.observed_cost}`}
                {active &&
                  !routing &&
                  ` · ${timing(byId.get(end.client_id)?.status)}`}
              </span>
            ))}
            {!ends.length &&
              item.client_ids.map((id) => (
                <span key={id}>
                  {name(id)}
                  {item.protocol && ` · ${item.protocol.toUpperCase()}`}
                  {item.mapping_count != null &&
                    ` · ${plural(item.mapping_count, "mapping")}`}
                  {active && !routing && ` · ${timing(byId.get(id)?.status)}`}
                </span>
              ))}
          </li>
        );
      })}
    </ul>
  );
}
