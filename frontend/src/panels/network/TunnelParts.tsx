import type { ReactNode } from "react";
import { ServerLink } from "../../console/navigation";
import type { TunnelEnd } from "../../tunnelEnds";
import { costText } from "../../tunnelRouting";
import type { TunnelStatus } from "../../tunnelStatus";
import type { TunnelPlanRecord } from "../../types";
import { Dot, Status, TwoLines, type Tone } from "../../ui/display";
import { TUNNEL_KIND_LABELS } from "./networkText";
import type { TunnelRow } from "./useTunnelRows";

/** Small pieces that look the same wherever a tunnel is mentioned. */

/** "web-1 (v-12)": the ID of a server could break at its hyphen. */
const SERVER_ID = /(\([^\s()]+\))/;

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
      {status.label.split(SERVER_ID).map((part, index) =>
        index % 2 === 1 ? (
          <span className="netServerId" key={index}>
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </Status>
  );
}

/** Both servers below each other, each with the state of its own end. */
export function TunnelEndNames({ ends }: { ends: readonly TunnelEnd[] }) {
  const [first, second] = ends.map((end) => (
    <span className="netEndName" key={end.side}>
      <Dot pulse={end.busy} tone={endTone(end)} />
      <ServerLink id={end.clientId} />
    </span>
  ));
  return (
    <TwoLines below={second} equal>
      {first}
    </TwoLines>
  );
}

/** The interface can be up although nothing answers through it. */
function endTone({ reach, tone }: TunnelEnd): Tone {
  return tone === "ok" ? reach.tone : tone;
}

/** "Up, reaches the other end" */
export function endText({ label, reach }: TunnelEnd): string {
  return reach.label === "Off"
    ? label
    : `${label}, ${reach.label.toLowerCase()}`;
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
