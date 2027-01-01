import type { ReactNode } from "react";
import { Sparkline } from "../../components/charts";
import { RouteButton, ServerLink } from "../../console/navigation";
import { Facts, Time } from "../../ui/display";
import { lossPercent, lossTone, megabits, milliseconds } from "./networkText";
import { RoutingCard } from "./RoutingCard";
import { TestCard } from "./TestCard";
import { endText, Missing, TunnelState, tunnelType } from "./TunnelParts";
import { useTunnelTest } from "./useTunnelTest";
import type { TunnelRow } from "./useTunnelRows";

/**
 * One tunnel beside the map or the list: how it is, a test, and its routing
 * cost. Everything else is on its page.
 */
export function TunnelPanel({
  actions,
  row,
  testFirst = false,
}: {
  /** Buttons beside the link to its page. */
  actions?: ReactNode;
  row: TunnelRow;
  /** It was opened to test the tunnel. */
  testFirst?: boolean;
}) {
  const { edge, ends, plan, status } = row;
  const test = useTunnelTest(plan);
  const curve = edge?.latency_series_ms ?? [];
  const loss = edge?.latest_packet_loss_ratio;
  const card = <TestCard controls={test} plan={plan} />;
  return (
    <div className="netMapPanel">
      <div>
        <TunnelState status={status} withDetail={false} />
        {status.detail && <p className="muted">{status.detail}</p>}
      </div>
      {testFirst && card}
      <Facts
        items={[
          { label: "Type", value: tunnelType(plan) },
          ...ends.map((end, index) => ({
            label: index === 0 ? "Between" : "And",
            value: (
              <>
                <span className="netTarget">
                  <ServerLink id={end.clientId} />
                </span>
                <span className="netFactNote">{endText(end)}</span>
              </>
            ),
          })),
          {
            label: "Latency",
            value: (
              <span className="netCurve">
                {milliseconds(edge?.latest_latency_avg_ms) ?? <Missing />}
                {curve.length > 1 && (
                  <Sparkline
                    label={`Latency of ${plan.name}`}
                    unit="ms"
                    values={curve}
                  />
                )}
              </span>
            ),
          },
          {
            label: "Loss",
            value: (
              <span className="netValue" data-tone={lossTone(loss)}>
                {lossPercent(loss) ?? <Missing />}
              </span>
            ),
          },
          {
            label: "Speed",
            value: (
              <>
                {megabits(edge?.latest_speed_mbps) ?? <Missing />}
                <span className="netAside">
                  of {megabits(plan.plan.bandwidth_mbps)}
                </span>
              </>
            ),
          },
          Boolean(edge?.latest_observed_at) && {
            label: "Last result",
            value: <Time value={edge?.latest_observed_at ?? null} />,
          },
        ]}
      />
      <div className="btnRow">
        <RouteButton item={plan.id} subpage="tunnel_plans" view="Network">
          Open tunnel
        </RouteButton>
        {actions}
      </div>
      {!testFirst && card}
      <RoutingCard row={row} />
    </div>
  );
}
