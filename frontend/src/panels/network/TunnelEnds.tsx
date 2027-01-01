import type { ReactNode } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { JobLink, ServerLink } from "../../console/navigation";
import { useByteCountFormatter } from "../../panelDisplay";
import type { TunnelEnd } from "../../tunnelEnds";
import type { TelemetryTunnelRecord } from "../../types";
import { CopyValue, Facts, Status, Time } from "../../ui/display";
import { Disclosure, Panel } from "../../ui/page";
import { megabits, milliseconds, tunnelManager } from "./networkText";
import type { InTheWay } from "./TunnelProblem";
import type { TunnelTraffic } from "./tunnelTraffic";
import type { TunnelRow } from "./useTunnelRows";

/** Both ends: does it run there, and does it reach the other? */
export function TunnelEnds({
  explained,
  inTheWay,
  row,
  traffic,
}: {
  /** The notice above the cards says already what an end waits for. */
  explained: boolean;
  inTheWay: InTheWay;
  row: TunnelRow;
  traffic: TunnelTraffic | null;
}) {
  const { dashboard } = useConsole();
  return (
    <div className="netEnds">
      {row.ends.map((end, index) => (
        <EndPanel
          end={end}
          explained={explained}
          key={end.side}
          report={dashboard.telemetryTunnels.find(
            (tunnel) =>
              tunnel.client_id === end.clientId &&
              (tunnel.plan_id === null || tunnel.plan_id === row.plan.id) &&
              (tunnel.endpoint_side === null ||
                tunnel.endpoint_side === end.side) &&
              tunnel.interface === row.plan.plan.interface_name,
          )}
          row={row}
          sends={traffic?.[index] ?? null}
          waitsFor={inTheWay[index]}
        />
      ))}
    </div>
  );
}

function EndPanel({
  end,
  explained,
  report,
  row: { plan },
  sends,
  waitsFor,
}: {
  end: TunnelEnd;
  explained: boolean;
  report: TelemetryTunnelRecord | undefined;
  row: TunnelRow;
  /** What this end puts into the tunnel right now, in Mbps. */
  sends: number | null;
  /** The job that has to finish before this end gets its settings. */
  waitsFor: ReactNode;
}) {
  const formatBytes = useByteCountFormatter();
  const { ipv4_tunnel: ipv4, ipv6_tunnel: ipv6 } = plan.plan;
  const addresses = [ipv4?.[end.side], ipv6?.[end.side]].filter(
    (address): address is string => Boolean(address),
  );
  const wantedMtu = plan.plan[`${end.side}_mtu`] ?? null;
  const mtu = report?.mtu ?? null;
  const traffic = [
    report?.rx_bytes != null && `${formatBytes(report.rx_bytes)} in`,
    report?.tx_bytes != null && `${formatBytes(report.tx_bytes)} out`,
  ]
    .filter(Boolean)
    .join(", ");
  const script =
    tunnelManager(plan) === "custom_adapter" ? report?.adapter_health : null;
  return (
    <Panel
      actions={
        <Status pulse={end.busy} tone={end.tone}>
          {end.label}
        </Status>
      }
      title={
        <span className="netTarget">
          <ServerLink id={end.clientId} tab="network" />
        </span>
      }
    >
      <Facts
        items={[
          plan.enabled && {
            label: "Ping",
            value: (
              <span className="netInline">
                <Status tone={end.reach.tone}>{end.reach.label}</Status>
                {end.reach.latencyMs !== null && (
                  <span className="num">
                    {milliseconds(end.reach.latencyMs)}
                  </span>
                )}
                <span className="muted">
                  {end.reach.reason && `${end.reach.reason}, `}
                  {end.reach.at && <Time value={end.reach.at} />}
                </span>
              </span>
            ),
          },
          addresses.length > 0 && {
            label: "Address",
            value: (
              <span className="netInline">
                {addresses.map((address) => (
                  <CopyValue key={address} label="address" value={address} />
                ))}
              </span>
            ),
          },
          (mtu ?? wantedMtu) !== null && {
            label: "MTU",
            value:
              mtu !== null && wantedMtu !== null && mtu !== wantedMtu
                ? `${mtu}, should be ${wantedMtu}`
                : String(mtu ?? wantedMtu),
          },
          sends !== null && {
            label: "Sends now",
            value: <span className="num">{megabits(sends)}</span>,
          },
          traffic !== "" && { label: "Traffic", value: traffic },
          Boolean(script) && {
            label: "Script",
            value: (
              <span className="netInline">
                {script?.success
                  ? "Reports OK"
                  : script?.timed_out
                    ? "Took too long"
                    : `Failed${script?.exit_code == null ? "" : ` with exit code ${script.exit_code}`}`}
                {script && (
                  <span className="muted">
                    <Time
                      value={new Date(script.checked_unix * 1_000).toISOString()}
                    />
                  </span>
                )}
              </span>
            ),
          },
          {
            label: "Settings",
            value: (
              <span className="netInline">
                {waitsFor ? "Waiting for their turn" : deliveryText(end)}
                {end.changedAt && (
                  <span className="muted">
                    <Time value={end.changedAt} />
                  </span>
                )}
                {end.jobId && <JobLink id={end.jobId}>Open job</JobLink>}
              </span>
            ),
          },
        ]}
      />
      {!explained && waitsFor}
      {/* What it means is written above, once for the whole tunnel. */}
      {end.raw && (
        <Disclosure label="What the server answered">
          <pre className="netRaw">{end.raw}</pre>
        </Disclosure>
      )}
    </Panel>
  );
}

function deliveryText(end: TunnelEnd): string {
  switch (end.delivery) {
    case "applied":
      return "Applied";
    case "removed":
      return "Removed";
    case "queued":
    case "pending":
    case "sending":
      return "On their way";
    case "failed":
      return "Refused";
    default:
      return end.label;
  }
}
