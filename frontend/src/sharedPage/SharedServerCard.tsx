import { ArrowLeftRight, Clock } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import {
  VitalsCard,
  type VitalFact,
  type VitalMeasure,
  type VitalPing,
  type VitalTraffic,
} from "../components/monitoring/VitalsCard";
import { finite } from "../monitoring/history";
import {
  useByteCountFormatter,
  useByteRateFormatter,
  type ByteCountFormatter,
} from "../panelDisplay";
import { pingChecks } from "../servers/cardHistory";
import {
  earlierLoad,
  priceFact,
  productText,
  trafficReset,
  uptimeText,
} from "../servers/cardFacts";
import {
  coresText,
  formatShare,
  pingHint,
  pingText,
  trafficHint,
  trafficText,
  usedOf,
} from "../servers/serverWords";
import type { PublicMonitoringCardView } from "../types";
import { quotaTone, Status, Time, usageTone } from "../ui/display";
import { formatUptimeStartTime, timestampMillis } from "../utils";
import {
  diskOf,
  memoryOf,
  type Capacity,
  type SharedSees,
  type SharedServer,
} from "./sharedServer";

/** The current values of a shared server, on its card and on its own page. */
export function SharedServerCard({
  described = false,
  detailed,
  heading,
  sees,
  server,
  status,
}: {
  /** What the server is stands beside the card already. */
  described?: boolean;
  detailed: boolean;
  heading: ReactNode;
  sees: SharedSees;
  server: SharedServer;
  status: ReactNode;
}) {
  const bytes = useByteCountFormatter();
  const rate = useByteRateFormatter();
  const { card, state } = server;
  const online = state.key === "online";
  const history = useMemo(() => sharedCardHistory(card), [card]);
  const { network, system_information: system } = card;
  const speed = (value: number | null | undefined) => {
    const known = finite(value);
    return known === null ? null : rate(known);
  };
  const showsSpeed = sees.network && network?.rate_expected !== false;
  return (
    <VitalsCard
      detailed={detailed}
      dimmed={!online}
      facts={
        described
          ? undefined
          : [
              sees.identity_context &&
                productText(server.providers[0], card.product_name),
              detailed && sees.identity_context && server.regions.join(", "),
              sees.system_information && system?.os_name,
            ]
      }
      flow={
        showsSpeed && online
          ? {
              received: {
                history: history.received,
                text: speed(network?.rx_bps),
              },
              sent: { history: history.sent, text: speed(network?.tx_bps) },
            }
          : null
      }
      foot={
        online
          ? [
              sees.system_information && uptimeFact(card),
              sees.resources && connectionsFact(card),
              sees.billing && priceFact(card.billing ?? null, detailed),
            ]
          : [sees.billing && priceFact(card.billing ?? null, detailed)]
      }
      heading={heading}
      measures={sees.resources ? measuresOf(server, history, bytes) : []}
      name={server.name}
      ping={sees.ping ? pingLine(server, history) : null}
      status={status}
      tone={server.problems.length > 0 ? "warn" : state.tone}
      traffic={sees.traffic ? trafficLine(server, bytes) : null}
    />
  );
}

function measuresOf(
  { card: { resources }, state }: SharedServer,
  history: SharedHistory,
  bytes: ByteCountFormatter,
): VitalMeasure[] {
  const cores =
    resources && resources.cpu_cores > 0 ? resources.cpu_cores : null;
  const memory = memoryOf(resources);
  const disk = diskOf(resources);
  const load = finite(resources?.load_1);
  const perCore = load === null || cores === null ? null : load / cores;
  // What an offline server had last says nothing about how full it is now.
  const now = (tone: "bad" | "warn" | undefined) =>
    state.key === "online" ? tone : undefined;
  const share = (
    value: number | null,
    values: SharedHistory["cpu"],
  ): Pick<VitalMeasure, "history" | "percent" | "text" | "tone"> => ({
    history: { max: 1, unit: "percent", values },
    percent: value === null ? null : value * 100,
    text: value === null ? null : `${Math.round(value * 100)}%`,
    tone: now(usageTone(value === null ? null : value * 100)),
  });
  const used = (capacity: Capacity | null) =>
    capacity && usedOf(capacity.share * capacity.total, capacity.total, bytes);
  return [
    {
      ...share(finite(resources?.cpu_usage_avg), history.cpu),
      kind: "cpu",
      whole: cores === null ? null : coresText(cores),
    },
    {
      ...share(memory?.share ?? null, history.memory),
      detail: used(memory),
      kind: "memory",
      whole: memory && bytes(memory.total),
    },
    {
      ...share(disk?.share ?? null, history.disk),
      detail: used(disk),
      kind: "disk",
      whole: disk && bytes(disk.total),
    },
    {
      detail: resources && earlierLoad(resources.load_5, resources.load_15),
      history: { max: cores ?? undefined, unit: "load", values: history.load },
      kind: "load",
      // A full bar is one waiting process per core.
      percent: perCore === null ? null : perCore * 100,
      text: load?.toFixed(2) ?? null,
      tone: now(quotaTone(perCore === null ? null : perCore * 100)),
    },
  ];
}

/** The state in a word, and the first reason when something is wrong. */
export function SharedStatus({ server }: { server: SharedServer }) {
  const { problems, state } = server;
  const more = problems.length - 1;
  return (
    <span className="shareStatus">
      <Status tone={state.tone}>{state.label}</Status>
      {problems.length > 0 ? (
        <Status detail={problems.join(". ")} tone="warn">
          {problems[0]}
          {more > 0 && `, ${more} more`}
        </Status>
      ) : (
        state.key !== "online" &&
        server.updatedAt && (
          <span className="muted">
            last values <Time value={server.updatedAt} />
          </span>
        )
      )}
    </span>
  );
}

function trafficLine(
  { card, traffic }: SharedServer,
  bytes: ByteCountFormatter,
): VitalTraffic {
  const used = trafficText(traffic, bytes);
  const own = card.traffic;
  const received = finite(own?.diagnostic_rx_bytes);
  const sent = finite(own?.diagnostic_tx_bytes);
  return {
    gap:
      traffic.state === "period_ended"
        ? "New period"
        : traffic.state === "not_set_up"
          ? "Not set up"
          : undefined,
    hint: used === null ? undefined : trafficHint(traffic, bytes),
    percent: traffic.percent,
    port: own?.port_speed?.display,
    resets:
      used === null || own?.reset_day === -1 || !own?.cycle_end
        ? null
        : trafficReset(own.cycle_end),
    share:
      traffic.percent !== null
        ? formatShare(traffic.percent)
        : traffic.unlimited
          ? "No limit"
          : null,
    tone: quotaTone(traffic.percent),
    used,
    ways:
      received !== null && sent !== null
        ? `${bytes(received)} in, ${bytes(sent)} out`
        : null,
  };
}

function pingLine(
  { card, ping }: SharedServer,
  history: SharedHistory,
): VitalPing {
  if (!ping) return { value: <span className="muted">Not set up</span> };
  return {
    checks:
      ping.state === "paused" || !card.primary_ping ? null : history.checks,
    hint: pingHint(ping),
    target: ping.targetName,
    tone: ping.tone,
    value: pingText(ping),
  };
}

function connectionsFact({
  resources,
}: PublicMonitoringCardView): VitalFact | null {
  const tcp = finite(resources?.tcp_sockets);
  const udp = finite(resources?.udp_sockets);
  if (tcp === null || udp === null) return null;
  return {
    hint: `Connections: ${tcp.toLocaleString()} TCP, ${udp.toLocaleString()} UDP`,
    icon: ArrowLeftRight,
    label: "TCP / UDP",
    value: `${tcp.toLocaleString()} / ${udp.toLocaleString()}`,
  };
}

function uptimeFact({
  system_information: system,
}: PublicMonitoringCardView): VitalFact | null {
  if (system?.uptime_secs === undefined) return null;
  const since = formatUptimeStartTime(
    system.uptime_observed_at,
    system.uptime_secs,
  );
  return {
    hint: since ? `Up since ${since}` : undefined,
    icon: Clock,
    label: "Uptime",
    value: uptimeText(system.uptime_secs),
  };
}

/** "Hetzner CX22, DE, Falkenstein". Null when nothing is known. */
export function providerText(server: SharedServer): string | null {
  const [first, ...others] = server.providers;
  const text = [
    productText(first, server.card.product_name),
    ...others,
    server.country,
    ...server.regions,
  ]
    .filter(Boolean)
    .join(", ");
  return text || null;
}

/* The last minutes ------------------------------------------------------------------ */

/** As many points as a small curve can show apart. */
const POINTS_SHOWN = 18;

type SharedHistory = ReturnType<typeof sharedCardHistory>;

function sharedCardHistory(card: PublicMonitoringCardView) {
  const resources = card.resource_history ?? [];
  const network = card.network_history ?? [];
  return {
    checks: pingChecks(
      (card.primary_ping_history ?? []).map((row) => ({
        bucket_secs: row.bucket_secs,
        bucket_start: row.bucket_start,
        latencyMs: row.latency_avg_ms,
        lossRatio: row.sample_count > 0 ? row.loss_ratio : null,
      })),
    ),
    cpu: curve(resources, (row) => row.cpu_usage_avg),
    disk: curve(resources, (row) =>
      (row.disk_sample_count ?? 0) > 0 ? row.disk_used_ratio_avg : null,
    ),
    load: curve(resources, (row) => row.load_1),
    memory: curve(resources, (row) => row.memory_used_ratio_avg),
    received: curve(network, (row) => row.rx_bps),
    sent: curve(network, (row) => row.tx_bps),
  };
}

/** A pause of more than two intervals is a gap, not a straight line. */
function curve<T extends { bucket_secs: number; bucket_start: string }>(
  rows: readonly T[],
  value: (row: T) => number | null,
): Array<number | null> {
  const ordered = [...rows]
    .sort(
      (left, right) =>
        timestampMillis(left.bucket_start) -
        timestampMillis(right.bucket_start),
    )
    .slice(-POINTS_SHOWN);
  return ordered.flatMap((row, index) => {
    const before = ordered[index - 1];
    const gap =
      before !== undefined &&
      timestampMillis(row.bucket_start) - timestampMillis(before.bucket_start) >
        Math.max(before.bucket_secs, row.bucket_secs) * 2_000;
    const own = finite(value(row));
    return gap ? [null, own] : [own];
  });
}
