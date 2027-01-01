import { costText, routingModeLabel } from "../../tunnelRouting";
import { Stat, Stats, Time } from "../../ui/display";
import { lossPercent, lossTone, megabits, milliseconds } from "./networkText";
import type { TunnelTraffic } from "./tunnelTraffic";
import type { TunnelRow } from "./useTunnelRows";

const NOTHING = "–";

/** How one tunnel does right now, to be read at a glance. */
export function TunnelNumbers({
  row: { edge, needsApproval, plan, update },
  traffic,
}: {
  row: TunnelRow;
  traffic: TunnelTraffic | null;
}) {
  const loss = edge?.latest_packet_loss_ratio;
  const { left_current_ospf_cost: left, right_current_ospf_cost: right } = plan;
  const failed = edge?.degraded_count ?? 0;
  return (
    <Stats>
      <Stat
        detail={
          edge?.latency_avg_ms != null &&
          `${milliseconds(edge.latency_avg_ms)} on average`
        }
        label="Latency"
        value={milliseconds(edge?.latest_latency_avg_ms) ?? NOTHING}
      />
      <Stat
        detail={
          edge?.packet_loss_avg_ratio != null &&
          `${lossPercent(edge.packet_loss_avg_ratio)} on average`
        }
        label="Loss"
        tone={lossTone(loss)}
        value={lossPercent(loss) ?? NOTHING}
      />
      <Stat
        detail={`of ${megabits(plan.plan.bandwidth_mbps)}`}
        label="Speed"
        value={megabits(edge?.latest_speed_mbps) ?? NOTHING}
      />
      {traffic && (
        <Stat
          detail={`← ${megabits(traffic[1]) ?? NOTHING}`}
          label="Traffic now"
          value={`→ ${megabits(traffic[0]) ?? NOTHING}`}
        />
      )}
      {plan.plan.ospf && (
        <Stat
          detail={
            needsApproval && update
              ? `Approve ${costText(update.left_recommended_ospf_cost, update.right_recommended_ospf_cost)}`
              : routingModeLabel(plan.plan.ospf.mode)
          }
          label="Routing cost"
          tone={needsApproval ? "warn" : undefined}
          value={left == null && right == null ? "?" : costText(left, right)}
        />
      )}
      {edge && (
        <Stat
          detail={
            edge.latest_observed_at && (
              <>
                last test <Time value={edge.latest_observed_at} />
              </>
            )
          }
          label="Failed tests"
          tone={failed > 0 ? "warn" : undefined}
          value={
            <>
              {failed.toLocaleString()}
              <small> of {edge.sample_count.toLocaleString()}</small>
            </>
          }
        />
      )}
    </Stats>
  );
}
