import { useMemo } from "react";
import type { GridCardState } from "../components/ConsoleDataGrid";
import { CountryFlag } from "../components/CountryFlag";
import {
  VitalsCard,
  type VitalMeasure,
} from "../components/monitoring/VitalsCard";
import { ServerLink } from "../console/navigation";
import { useConsole } from "../console/ConsoleContext";
import { useByteCountFormatter, useByteRateFormatter } from "../panelDisplay";
import { daysUntil, nextRenewal, renewalText } from "../panels/home/renewals";
import { formatUptime } from "../telemetryMetrics";
import { formatUptimeStartTime } from "../utils";
import { cardHistory } from "./cardHistory";
import { loadPerCore } from "./serverMetrics";
import type { ServerRow } from "./serverRow";
import { ServerStatus } from "./ServerStatus";
import {
  capacityText,
  coresText,
  pingHint,
  pingText,
  trafficGap,
  trafficHint,
  trafficText,
} from "./serverWords";

/** One server of the list as a card, with the same tick and menu as a row. */
export function ServerCard({
  detailed,
  pending,
  row,
  state: { menu, selected, toggle },
}: {
  detailed: boolean;
  /** The first values are still on their way. */
  pending: boolean;
  row: ServerRow;
  state: GridCardState;
}) {
  const { preferences } = useConsole();
  const bytes = useByteCountFormatter();
  const rate = useByteRateFormatter();
  const { alerts, metrics, network, ping, traffic } = row;
  const history = useMemo(
    () => (detailed ? cardHistory(row.card) : null),
    [detailed, row.card],
  );
  const online = row.state.key === "online";
  const shared = {
    after: menu,
    before: toggle && (
      <label className="srvTick" onClick={(event) => event.stopPropagation()}>
        <input
          aria-label={`Select ${row.name}`}
          checked={selected}
          onChange={toggle}
          type="checkbox"
        />
      </label>
    ),
    heading: (
      <>
        {preferences.show_country_flags && (
          <CountryFlag country={row.country} decorative fallback="none" />
        )}
        <ServerLink id={row.id} />
      </>
    ),
    status: <ServerStatus row={row} />,
  };
  // Nothing is measured there, and nobody is waiting for it.
  if (row.state.key === "suspended") return <VitalsCard {...shared} />;

  const percent = (value: number | null | undefined) =>
    value == null ? null : `${Math.round(value)}%`;
  const perCore = loadPerCore(metrics);
  const measures: VitalMeasure[] = [
    {
      detail:
        detailed && metrics.cores !== null ? coresText(metrics.cores) : null,
      history: history && { max: 1, unit: "percent", values: history.cpu },
      label: "CPU",
      percent: metrics.cpuPercent,
      text: percent(metrics.cpuPercent),
      tone: alerts.tones.cpu,
    },
    {
      detail:
        detailed && metrics.memory ? capacityText(metrics.memory, bytes) : null,
      history: history && { max: 1, unit: "percent", values: history.memory },
      label: "Memory",
      percent: metrics.memory?.percent ?? null,
      text: percent(metrics.memory?.percent),
      tone: alerts.tones.memory,
    },
    {
      detail:
        detailed && metrics.disk ? capacityText(metrics.disk, bytes) : null,
      history: history && { max: 1, unit: "percent", values: history.disk },
      label: "Disk",
      percent: metrics.disk?.percent ?? null,
      text: percent(metrics.disk?.percent),
      tone: alerts.tones.disk,
    },
    {
      detail:
        detailed && metrics.load5 !== null && metrics.load15 !== null
          ? `${metrics.load5.toFixed(2)}, ${metrics.load15.toFixed(2)}`
          : null,
      history: history && {
        max: metrics.cores ?? undefined,
        unit: "load",
        values: history.load,
      },
      label: "Load",
      // A full bar is one waiting process per core.
      percent: perCore === null ? null : perCore * 100,
      text: metrics.load1?.toFixed(2) ?? null,
      tone: alerts.tones.load,
    },
  ];
  const trafficNow = trafficText(traffic, bytes);
  const renewal = nextRenewal(row.billing);
  const priced = row.billing && !row.billing.disabled ? row.billing : null;
  const { connections } = metrics;
  return (
    <VitalsCard
      {...shared}
      dimmed={!online}
      flow={
        online
          ? {
              received: {
                history: history?.received,
                text: network.rxBps === null ? null : rate(network.rxBps),
              },
              sent: {
                history: history?.sent,
                text: network.txBps === null ? null : rate(network.txBps),
              },
            }
          : null
      }
      measures={measures}
      pending={pending}
      rows={[
        (trafficNow !== null ||
          traffic.state === "incomplete" ||
          traffic.state === "period_ended") && {
          detail:
            trafficNow === null
              ? trafficGap(traffic)
              : detailed && traffic.record?.cycle_end
                ? trafficReset(traffic.record.cycle_end)
                : null,
          hint: trafficHint(traffic, bytes),
          label: "Traffic",
          meter:
            traffic.percent === null
              ? null
              : {
                  label: "Share of the traffic quota",
                  tone: traffic.over ? "bad" : alerts.tones.traffic,
                  value: traffic.percent,
                },
          value:
            trafficNow ??
            (traffic.state === "period_ended" ? "New period" : "Needs fixing"),
        },
        ping && {
          hint: pingHint(ping),
          history:
            history && ping.state !== "paused"
              ? { unit: "ms", values: history.ping }
              : null,
          label: detailed ? `Ping ${ping.targetName}` : "Ping",
          value: pingText(ping),
        },
        detailed &&
          connections && {
            label: "Connections",
            value: `${connections.tcp.toLocaleString()} TCP, ${connections.udp.toLocaleString()} UDP`,
          },
        detailed &&
          row.uptime && {
            hint: `Up since ${formatUptimeStartTime(row.uptime.observedAt, row.uptime.seconds)}`,
            label: "Uptime",
            value: formatUptime(row.uptime.seconds),
          },
        detailed &&
          (row.product !== null || row.portSpeed !== null) && {
            label: "Plan",
            value: [row.product, row.portSpeed?.display]
              .filter(Boolean)
              .join(", "),
          },
        detailed &&
          priced && {
            label: "Price",
            value: renewal
              ? `${priced.display}, renews ${renewalText(daysUntil(renewal))}`
              : priced.display,
          },
      ]}
    />
  );
}

function trafficReset(cycleEnd: string): string {
  const days = daysUntil(new Date(cycleEnd));
  return days < 0 ? "Resets soon" : `Resets ${renewalText(days)}`;
}
