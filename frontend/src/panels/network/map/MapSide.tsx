import { ArrowLeft, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { agentDisplayState } from "../../../agentDisplayState";
import { Sparkline } from "../../../components/charts";
import { useConsole } from "../../../console/ConsoleContext";
import {
  RouteButton,
  ServerLink,
  useNavigation,
  useServers,
} from "../../../console/navigation";
import { Button } from "../../../ui/controls";
import { Empty, Facts, Status, Tag, Time } from "../../../ui/display";
import { lossPercent, megabits, milliseconds } from "../networkText";
import { RoutingCard } from "../RoutingCard";
import { TestCard } from "../TestCard";
import { Missing, TunnelCost, TunnelState, tunnelType } from "../TunnelParts";
import { useNetworkAccess } from "../useNetworkAccess";
import { useOpenWithServer } from "../useOpenWithServer";
import type { TunnelRow } from "../useTunnelRows";
import { useTunnelTest } from "../useTunnelTest";
import type { MapSelection } from "./MapCanvas";

/** The tunnels of the map as a list, those that need a look first. */
export function TunnelRows({
  empty,
  onChoose,
  rows,
}: {
  empty: ReactNode;
  onChoose: (selection: MapSelection) => void;
  rows: readonly TunnelRow[];
}) {
  const { name } = useServers();
  if (rows.length === 0) return <>{empty}</>;
  return (
    <ul className="netMapRows">
      {rows.map((row) => (
        <li key={row.id}>
          <button
            onClick={() => onChoose({ id: row.id, kind: "tunnel" })}
            type="button"
          >
            <span className="netMapRowName">
              <strong>{row.plan.name}</strong>
              {row.plan.plan.ospf && (
                <span>
                  <span className="muted">cost </span>
                  <TunnelCost row={row} />
                </span>
              )}
            </span>
            <span className="muted">
              {name(row.plan.left_client_id)} ↔ {name(row.plan.right_client_id)}
            </span>
            <span className="netMapRowState">
              <TunnelState status={row.status} withDetail={false} />
              <span className="num">{measuredText(row)}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function measuredText({ edge }: TunnelRow): string {
  return [
    milliseconds(edge?.latest_latency_avg_ms),
    edge?.latest_packet_loss_ratio
      ? `${lossPercent(edge.latest_packet_loss_ratio)} loss`
      : null,
  ]
    .filter(Boolean)
    .join(", ");
}

export function SideHead({
  onBack,
  title,
}: {
  onBack: () => void;
  title: ReactNode;
}) {
  return (
    <div className="netMapHead">
      <Button icon={ArrowLeft} onClick={onBack} size="sm" variant="quiet">
        All tunnels
      </Button>
      <h2>{title}</h2>
    </div>
  );
}

/** One tunnel beside the map: how it is, a test, and its routing cost. */
export function MapTunnelPanel({
  onOnly,
  only,
  row,
}: {
  onOnly: () => void;
  /** The map shows nothing but this tunnel. */
  only: boolean;
  row: TunnelRow;
}) {
  const { dashboard } = useConsole();
  const { edge, ends, plan, status } = row;
  const test = useTunnelTest(plan, () => void dashboard.refreshTunnelResults());
  const curve = edge?.latency_series_ms ?? [];
  return (
    <div className="netMapPanel">
      <div>
        <TunnelState status={status} withDetail={false} />
        {status.detail && <p className="muted">{status.detail}</p>}
      </div>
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
                <span className="netFactNote">
                  {plan.enabled
                    ? `${end.label}, ${end.reach.label.toLowerCase()}`
                    : end.label}
                </span>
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
            value: lossPercent(edge?.latest_packet_loss_ratio) ?? <Missing />,
          },
          {
            label: "Speed",
            value: megabits(edge?.latest_speed_mbps) ?? <Missing />,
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
        <Button onClick={onOnly} pressed={only} variant="quiet">
          {only ? "Show all tunnels" : "Show only this one"}
        </Button>
      </div>
      <TestCard controls={test} plan={plan} />
      <RoutingCard row={row} />
    </div>
  );
}

/** One server beside the map, with its tunnels. */
export function MapServerPanel({
  clientId,
  onChoose,
  rows,
}: {
  clientId: string;
  onChoose: (selection: MapSelection) => void;
  /** Its tunnels that are on. */
  rows: readonly TunnelRow[];
}) {
  const { byId } = useServers();
  const { openServer } = useNavigation();
  const { writeReason } = useNetworkAccess();
  const openWith = useOpenWithServer();
  const server = byId.get(clientId);
  const state = server ? agentDisplayState(server) : null;
  return (
    <div className="netMapPanel">
      {server && state ? (
        <>
          <div>
            <Status tone={state.tone}>{state.label}</Status>
            {state.tone !== "ok" && <p className="muted">{state.detail}</p>}
          </div>
          {server.tags.length > 0 && (
            <span className="netInline">
              {server.tags.map((tag) => (
                <Tag key={tag}>{tag}</Tag>
              ))}
            </span>
          )}
          <div className="btnRow">
            <Button onClick={() => openServer(clientId)} size="sm">
              Open server
            </Button>
            <Button
              disabledReason={writeReason}
              icon={Plus}
              onClick={() => openWith("tunnel_plans", clientId)}
              size="sm"
              variant="quiet"
            >
              New tunnel
            </Button>
            <Button
              disabledReason={writeReason}
              icon={Plus}
              onClick={() => openWith("port_forwards", clientId)}
              size="sm"
              variant="quiet"
            >
              Forward a port
            </Button>
          </div>
        </>
      ) : (
        <p className="muted">This server was deleted.</p>
      )}
      <TunnelRows
        empty={
          <Empty compact title="No tunnel of this server is on">
            That is why it is not on the map.
          </Empty>
        }
        onChoose={onChoose}
        rows={rows}
      />
    </div>
  );
}
