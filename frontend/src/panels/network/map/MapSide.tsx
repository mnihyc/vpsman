import { ArrowLeft, Plus } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { agentDisplayState } from "../../../agentDisplayState";
import { useNavigation, useServers } from "../../../console/navigation";
import { Button } from "../../../ui/controls";
import { Empty, Status, Tag } from "../../../ui/display";
import { lossPercent, lossTone, megabits, milliseconds } from "../networkText";
import { TunnelPanel } from "../TunnelPanel";
import { TunnelCost, TunnelState } from "../TunnelParts";
import { useNetworkAccess } from "../useNetworkAccess";
import { useOpenWithServer } from "../useOpenWithServer";
import type { TunnelRow } from "../useTunnelRows";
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
              <Measured row={row} />
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** "44.2 ms, 0.4% loss, 608 Mbps", with a loss that stands out. */
function Measured({ row: { edge } }: { row: TunnelRow }) {
  const loss = edge?.latest_packet_loss_ratio;
  const values = [
    milliseconds(edge?.latest_latency_avg_ms),
    loss == null ? null : (
      <span className="netValue" data-tone={lossTone(loss)} key="loss">
        {lossPercent(loss)} loss
      </span>
    ),
    megabits(edge?.latest_speed_mbps),
  ].filter((value) => value !== null);
  return (
    <span className="num">
      {values.map((value, index) => (
        <Fragment key={index}>
          {index > 0 && ", "}
          {value}
        </Fragment>
      ))}
    </span>
  );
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

/** One tunnel beside the map. */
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
  return (
    <TunnelPanel
      actions={
        <Button onClick={onOnly} pressed={only} variant="quiet">
          {only ? "Show all tunnels" : "Show only this one"}
        </Button>
      }
      row={row}
    />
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
