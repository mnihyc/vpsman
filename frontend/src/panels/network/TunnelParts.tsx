import type { ReactNode } from "react";
import { ServerLink } from "../../console/navigation";
import { costText } from "../../tunnelRouting";
import type { TunnelStatus } from "../../tunnelStatus";
import type { TunnelPlanRecord } from "../../types";
import { Status } from "../../ui/display";
import { TUNNEL_KIND_LABELS } from "./networkText";
import type { TunnelRow } from "./useTunnelRows";

/** Small pieces that look the same wherever a tunnel is mentioned. */

export function TunnelState({
  status,
  withDetail = true,
}: {
  status: TunnelStatus;
  /** Off where the explanation is already written beside it. */
  withDetail?: boolean;
}) {
  return (
    <Status
      detail={withDetail ? status.detail : null}
      pulse={status.busy}
      tone={status.tone}
    >
      {status.label}
    </Status>
  );
}

export function TunnelServers({ plan }: { plan: TunnelPlanRecord }) {
  return (
    <span className="netPair">
      <ServerLink id={plan.left_client_id} />
      <span aria-label="and"> ↔ </span>
      <ServerLink id={plan.right_client_id} />
    </span>
  );
}

/** "WireGuard wg1" */
export function tunnelType(plan: TunnelPlanRecord): string {
  return `${TUNNEL_KIND_LABELS[plan.kind] ?? plan.kind} ${plan.plan.interface_name}`;
}

export function Missing({ children = "–" }: { children?: ReactNode }) {
  return <span className="muted">{children}</span>;
}

/** The reported cost of both ends; what the server suggests only if it waits. */
export function TunnelCost({ row }: { row: TunnelRow }) {
  if (!row.plan.plan.ospf) return <Missing />;
  const { left_current_ospf_cost: left, right_current_ospf_cost: right } =
    row.plan;
  const known = left != null || right != null;
  return (
    <span className="num">
      {known ? costText(left, right) : <Missing>?</Missing>}
      {row.needsApproval && row.update && (
        <span className="muted">
          , suggested{" "}
          {costText(
            row.update.left_recommended_ospf_cost,
            row.update.right_recommended_ospf_cost,
          )}
        </span>
      )}
    </span>
  );
}
