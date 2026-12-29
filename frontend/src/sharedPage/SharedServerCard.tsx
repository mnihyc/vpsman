import { useMemo, type ReactNode } from "react";
import {
  VitalsCard,
  type VitalMeasure,
  type VitalsCardProps,
} from "../components/monitoring/VitalsCard";
import { finite } from "../monitoring/history";
import { useByteCountFormatter, useByteRateFormatter } from "../panelDisplay";
import { daysUntil, nextRenewal, renewalText } from "../panels/home/renewals";
import {
  coresText,
  pingHint,
  pingText,
  trafficHint,
  trafficText,
  usedOf,
} from "../servers/serverWords";
import { formatUptime } from "../telemetryMetrics";
import type { PublicMonitoringCardView } from "../types";
import { Status, Time } from "../ui/display";
import {
  formatBillingRenewal,
  formatUptimeStartTime,
  timestampMillis,
} from "../utils";
import {
  diskOf,
  memoryOf,
  type Capacity,
  type SharedSees,
  type SharedServer,
} from "./sharedServer";

/** The current values of a shared server, on its card and on its own page. */
export function SharedServerCard({
  curves = false,
  detailed,
  heading,
  sees,
  server,
  status,
}: {
  /** Draws the last minutes under each value. */
  curves?: boolean;
  detailed: boolean;
  heading: ReactNode;
  sees: SharedSees;
  server: SharedServer;
  status: ReactNode;
}) {
  const bytes = useByteCountFormatter();
  const rate = useByteRateFormatter();
  const { card, ping, state, traffic } = server;
  const online = state.key === "online";
  const history = useMemo(
    () => (curves ? sharedCardHistory(card) : null),
    [card, curves],
  );
  const { network, resources } = card;
  const cores =
    resources && resources.cpu_cores > 0 ? resources.cpu_cores : null;
  const memory = memoryOf(resources);
  const disk = diskOf(resources);
  const used = (capacity: Capacity | null) =>
    capacity && usedOf(capacity.share * capacity.total, capacity.total, bytes);
  const measure = (
    label: string,
    share: number | null,
    more: Partial<VitalMeasure>,
  ): VitalMeasure => ({
    label,
    percent: share === null ? null : share * 100,
    text: share === null ? null : `${Math.round(share * 100)}%`,
    ...more,
    detail: detailed ? more.detail : null,
  });
  const load = finite(resources?.load_1);
  const measures: VitalMeasure[] = sees.resources
    ? [
        measure("CPU", finite(resources?.cpu_usage_avg), {
          detail: cores === null ? null : coresText(cores),
          history: history && { max: 1, unit: "percent", values: history.cpu },
        }),
        measure("Memory", memory?.share ?? null, {
          detail: used(memory),
          history: history && {
            max: 1,
            unit: "percent",
            values: history.memory,
          },
        }),
        measure("Disk", disk?.share ?? null, {
          detail: used(disk),
          history: history && { max: 1, unit: "percent", values: history.disk },
        }),
        measure("Load", null, {
          detail: resources
            ? `${resources.load_5.toFixed(2)}, ${resources.load_15.toFixed(2)}`
            : null,
          history: history && {
            max: cores ?? undefined,
            unit: "load",
            values: history.load,
          },
          // A full bar is one waiting process per core.
          percent:
            load === null || cores === null ? null : (load / cores) * 100,
          text: load?.toFixed(2) ?? null,
        }),
      ]
    : [];
  const speed = (value: number | null | undefined) => {
    const known = finite(value);
    return known === null ? null : rate(known);
  };
  const showsSpeed = sees.network && network?.rate_expected !== false;

  return (
    <VitalsCard
      dimmed={!online}
      flow={
        showsSpeed
          ? {
              received: {
                history: history?.received,
                text: speed(network?.rx_bps),
              },
              sent: { history: history?.sent, text: speed(network?.tx_bps) },
            }
          : null
      }
      heading={heading}
      measures={measures}
      rows={[
        sees.traffic && trafficRow({ bytes, detailed, server }),
        sees.ping && {
          hint: ping ? pingHint(ping) : undefined,
          history:
            history && ping && ping.state !== "paused"
              ? {
                  color: card.primary_ping?.display_color,
                  unit: "ms",
                  values: history.ping,
                }
              : null,
          label: detailed && ping ? `Ping ${ping.targetName}` : "Ping",
          value: ping ? pingText(ping) : NOT_SET_UP,
        },
        detailed &&
          sees.resources && {
            label: "Connections",
            value: connections(resources) ?? NONE,
          },
        detailed && sees.system_information && uptimeRow(card),
        // The own page of a server lists it with the other facts.
        curves &&
          sees.identity_context && {
            label: "Provider",
            value: providerText(server) ?? NONE,
          },
        detailed && sees.billing && priceRow(card),
      ]}
      status={status}
    />
  );
}

const NONE = <span className="muted">–</span>;
const NOT_SET_UP = <span className="muted">Not set up</span>;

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

type Row = Exclude<
  NonNullable<VitalsCardProps["rows"]>[number],
  false | null | undefined
>;

function trafficRow({
  bytes,
  detailed,
  server: { card, traffic },
}: {
  bytes: ReturnType<typeof useByteCountFormatter>;
  detailed: boolean;
  server: SharedServer;
}): Row {
  const text = trafficText(traffic, bytes);
  const own = card.traffic;
  const received = finite(own?.diagnostic_rx_bytes);
  const sent = finite(own?.diagnostic_tx_bytes);
  const end = own?.cycle_end;
  const resets =
    own?.reset_day === -1 || !end ? null : resetText(new Date(end));
  return {
    detail:
      detailed && text !== null
        ? [
            received !== null &&
              sent !== null &&
              `${bytes(received)} in, ${bytes(sent)} out`,
            resets,
          ]
            .filter(Boolean)
            .join(" · ")
        : null,
    hint: text === null ? undefined : trafficHint(traffic, bytes),
    label: "Traffic",
    meter:
      traffic.percent === null
        ? null
        : {
            label: "Share of the traffic limit",
            tone: traffic.over ? "bad" : undefined,
            value: traffic.percent,
          },
    value:
      text !== null
        ? traffic.unlimited
          ? `${text}, no limit`
          : text
        : traffic.state === "period_ended"
          ? "New period"
          : traffic.state === "not_set_up"
            ? NOT_SET_UP
            : NONE,
  };
}

function resetText(end: Date): string {
  const days = daysUntil(end);
  return days < 0 ? "resets soon" : `resets ${renewalText(days)}`;
}

function connections(
  resources: PublicMonitoringCardView["resources"],
): string | null {
  const tcp = finite(resources?.tcp_sockets);
  const udp = finite(resources?.udp_sockets);
  return tcp === null || udp === null
    ? null
    : `${tcp.toLocaleString()} TCP, ${udp.toLocaleString()} UDP`;
}

function uptimeRow({
  system_information: system,
}: PublicMonitoringCardView): Row {
  const since = formatUptimeStartTime(
    system?.uptime_observed_at,
    system?.uptime_secs,
  );
  return {
    hint: since ? `Up since ${since}` : undefined,
    label: "Uptime",
    value:
      system?.uptime_secs === undefined
        ? NONE
        : formatUptime(system.uptime_secs),
  };
}

function priceRow({ billing }: PublicMonitoringCardView): Row {
  if (!billing || billing.disabled) return { label: "Price", value: NONE };
  const next = nextRenewal({
    cycle: billing.cycle ?? null,
    disabled: billing.disabled,
    period_code: billing.period_code ?? null,
  });
  const renewal = next
    ? `renews ${renewalText(daysUntil(next))}`
    : formatBillingRenewal(billing.cycle)?.toLowerCase();
  return {
    label: "Price",
    value: renewal ? `${billing.display}, ${renewal}` : billing.display,
  };
}

/** "Hetzner CX22, DE, Falkenstein". Null when nothing is known. */
export function providerText(server: SharedServer): string | null {
  const [first, ...others] = server.providers;
  const text = [
    [first, server.card.product_name].filter(Boolean).join(" "),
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

function sharedCardHistory(card: PublicMonitoringCardView) {
  const resources = card.resource_history ?? [];
  const network = card.network_history ?? [];
  return {
    cpu: curve(resources, (row) => row.cpu_usage_avg),
    disk: curve(resources, (row) =>
      (row.disk_sample_count ?? 0) > 0 ? row.disk_used_ratio_avg : null,
    ),
    load: curve(resources, (row) => row.load_1),
    memory: curve(resources, (row) => row.memory_used_ratio_avg),
    ping: curve(card.primary_ping_history ?? [], (row) => row.latency_avg_ms),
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
