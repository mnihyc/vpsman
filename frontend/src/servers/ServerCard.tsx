import { ArrowLeftRight, Clock, Unplug } from "lucide-react";
import { useMemo } from "react";
import { lastContactAt } from "../agentDisplayState";
import type { GridCardState } from "../components/ConsoleDataGrid";
import { CountryFlag } from "../components/CountryFlag";
import {
  VitalsCard,
  type VitalFact,
  type VitalMeasure,
  type VitalPing,
  type VitalTraffic,
} from "../components/monitoring/VitalsCard";
import { ServerLink } from "../console/navigation";
import { useConsole } from "../console/ConsoleContext";
import {
  useByteCountFormatter,
  useByteRateFormatter,
  type ByteCountFormatter,
} from "../panelDisplay";
import type { Tone } from "../ui/display";
import { formatMoment, formatUptimeStartTime } from "../utils";
import {
  earlierLoad,
  priceFact,
  productText,
  trafficReset,
  uptimeText,
} from "./cardFacts";
import { cardHistory, type CardHistory } from "./cardHistory";
import { loadPerCore } from "./serverMetrics";
import type { ServerRow } from "./serverRow";
import type { ServerTraffic } from "./serverTraffic";
import { ServerStatus } from "./ServerStatus";
import {
  capacityText,
  coresText,
  formatShare,
  pingHint,
  pingText,
  trafficHint,
  trafficText,
} from "./serverWords";

/** What a list uses at all. What nobody uses takes no room on any card. */
export type CardShows = { ping: boolean; traffic: boolean };

export function cardShows(rows: readonly ServerRow[]): CardShows {
  return {
    ping: rows.some((row) => row.ping !== null),
    traffic: rows.some(
      (row) => !["not_set_up", "unknown"].includes(row.traffic.state),
    ),
  };
}

/** One server of the list as a card, with the same tick and menu as a row. */
export function ServerCard({
  detailed,
  pending,
  row,
  shows,
  state: { menu, selected, toggle },
}: {
  detailed: boolean;
  /** The first values are still on their way. */
  pending: boolean;
  row: ServerRow;
  shows: CardShows;
  state: GridCardState;
}) {
  const { preferences } = useConsole();
  const bytes = useByteCountFormatter();
  const rate = useByteRateFormatter();
  const { network, system } = row;
  const history = useMemo(() => cardHistory(row.card), [row.card]);
  const online = row.state.key === "online";
  const frame = {
    actions: menu,
    detailed,
    facts: [
      productText(row.provider, row.product),
      detailed && row.region,
      system?.os_name,
      detailed && system?.virtualization,
    ],
    heading: (
      <>
        {preferences.show_country_flags && (
          <CountryFlag country={row.country} fallback="none" />
        )}
        <ServerLink id={row.id} />
      </>
    ),
    name: row.name,
    select: toggle && (
      <label className="srvTick" onClick={(event) => event.stopPropagation()}>
        <input
          aria-label={`Select ${row.name}`}
          checked={selected}
          onChange={toggle}
          type="checkbox"
        />
      </label>
    ),
    status: <ServerStatus row={row} />,
    tone: cardTone(row),
  };
  const price = priceFact(row.billing, detailed);
  // Nothing is measured there, and nobody is waiting for it.
  if (row.state.key === "suspended") {
    return <VitalsCard {...frame} foot={[price]} />;
  }
  return (
    <VitalsCard
      {...frame}
      dimmed={!online}
      flow={
        online
          ? {
              received: {
                history: history.received,
                text: network.rxBps === null ? null : rate(network.rxBps),
              },
              sent: {
                history: history.sent,
                text: network.txBps === null ? null : rate(network.txBps),
              },
            }
          : null
      }
      foot={
        online
          ? [uptimeFact(row), connectionsFact(row), price]
          : [contactFact(row), price]
      }
      measures={measuresOf(row, history, bytes)}
      pending={pending}
      ping={shows.ping ? pingLine(row, history) : null}
      traffic={shows.traffic ? trafficLine(row, bytes) : null}
    />
  );
}

/** What it is about first: a problem, or that all is well. */
function cardTone(row: ServerRow): Tone {
  return row.reasons[0]?.tone ?? row.state.tone;
}

function measuresOf(
  { metrics, tones }: ServerRow,
  history: CardHistory,
  bytes: ByteCountFormatter,
): VitalMeasure[] {
  const { cores, disk, load1, load5, load15, memory } = metrics;
  const perCore = loadPerCore(metrics);
  const percent = (value: number | null | undefined) =>
    value == null ? null : `${Math.round(value)}%`;
  const share = (values: CardHistory["cpu"]) =>
    ({ max: 1, unit: "percent", values }) as const;
  return [
    {
      history: share(history.cpu),
      kind: "cpu",
      percent: metrics.cpuPercent,
      text: percent(metrics.cpuPercent),
      tone: tones.cpu,
      whole: cores === null ? null : coresText(cores),
    },
    {
      detail: memory && capacityText(memory, bytes),
      history: share(history.memory),
      kind: "memory",
      percent: memory?.percent ?? null,
      text: percent(memory?.percent),
      tone: tones.memory,
      whole: memory && bytes(memory.totalBytes),
    },
    {
      detail: disk && capacityText(disk, bytes),
      history: share(history.disk),
      kind: "disk",
      percent: disk?.percent ?? null,
      text: percent(disk?.percent),
      tone: tones.disk,
      whole: disk && bytes(disk.totalBytes),
    },
    {
      detail:
        load5 !== null && load15 !== null ? earlierLoad(load5, load15) : null,
      history: { max: cores ?? undefined, unit: "load", values: history.load },
      kind: "load",
      // A full bar is one waiting process per core.
      percent: perCore === null ? null : perCore * 100,
      text: load1?.toFixed(2) ?? null,
      tone: tones.load,
    },
  ];
}

function trafficLine(
  { portSpeed, tones, traffic }: ServerRow,
  bytes: ByteCountFormatter,
): VitalTraffic {
  const used = trafficText(traffic, bytes);
  const { record } = traffic;
  return {
    gap: TRAFFIC_GAPS[traffic.state],
    hint: trafficHint(traffic, bytes),
    percent: traffic.percent,
    port: portSpeed?.display,
    resets:
      used === null || record?.reset_day === -1 || !record?.cycle_end
        ? null
        : trafficReset(record.cycle_end),
    share:
      traffic.percent !== null
        ? formatShare(traffic.percent)
        : traffic.unlimited
          ? "No limit"
          : null,
    tone:
      tones.traffic ?? (traffic.state === "incomplete" ? "warn" : undefined),
    used,
    ways:
      used !== null && record
        ? `${bytes(record.rx_bytes)} in, ${bytes(record.tx_bytes)} out`
        : null,
  };
}

const TRAFFIC_GAPS: Partial<Record<ServerTraffic["state"], string>> = {
  incomplete: "Needs fixing",
  not_set_up: "Not counted",
  period_ended: "New period",
  waiting: "Waiting",
};

function pingLine({ ping }: ServerRow, history: CardHistory): VitalPing {
  if (!ping) return { value: <span className="muted">Not set up</span> };
  return {
    checks: ping.state === "paused" ? null : history.checks,
    hint: pingHint(ping),
    target: ping.targetName,
    tone: ping.tone,
    value: pingText(ping),
  };
}

function contactFact({ server }: ServerRow): VitalFact | null {
  const contact = lastContactAt(server);
  return contact
    ? {
        icon: Unplug,
        label: "Last contact",
        named: true,
        value: formatMoment(contact),
      }
    : null;
}

function uptimeFact({ uptime }: ServerRow): VitalFact | null {
  return (
    uptime && {
      hint: `Up since ${formatUptimeStartTime(uptime.observedAt, uptime.seconds)}`,
      icon: Clock,
      label: "Uptime",
      value: uptimeText(uptime.seconds),
    }
  );
}

function connectionsFact({
  metrics: { connections },
}: ServerRow): VitalFact | null {
  if (!connections) return null;
  const tcp = connections.tcp.toLocaleString();
  const udp = connections.udp.toLocaleString();
  return {
    hint: `Connections: ${tcp} TCP, ${udp} UDP`,
    icon: ArrowLeftRight,
    label: "TCP / UDP",
    value: `${tcp} / ${udp}`,
  };
}
