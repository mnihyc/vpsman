import {
  resolveNetworkRateInterfaces,
  selectedNetworkRates,
} from "../networkRateSelection";
import type {
  MonitoringCardView,
  TelemetryNetworkRateRecord,
  TelemetryRollupRecord,
  VpsRuleValueRecord,
} from "../types";
import { quotaTone, strongerTone, usageTone } from "../ui/display";
import { timestampMillis } from "../utils";
import type { ServerMetric } from "./serverAlerts";

/**
 * The newest measured values of one server. Null always means "not measured",
 * never zero.
 */
export type Capacity = {
  percent: number;
  totalBytes: number;
  usedBytes: number;
};

export type ServerMetrics = {
  connections: { tcp: number; udp: number } | null;
  cores: number | null;
  cpuPercent: number | null;
  disk: Capacity | null;
  load1: number | null;
  load5: number | null;
  load15: number | null;
  memory: Capacity | null;
  observedAt: string | null;
};

export type ServerNetwork = {
  /**
   * False when nobody chose an interface to show, so no rate is a gap. Null
   * while it is not known what was chosen.
   */
  expected: boolean | null;
  interfaces: string[];
  observedAt: string | null;
  rxBps: number | null;
  txBps: number | null;
};

/** Rates further apart than this were not measured at the same moment. */
export const SAME_MOMENT_MS = 180_000;

export function serverMetrics(
  rollup: TelemetryRollupRecord | undefined,
): ServerMetrics {
  const tcp = amount(rollup?.tcp_sockets_latest);
  const udp = amount(rollup?.udp_sockets_latest);
  return {
    connections:
      rollup &&
      rollup.connections_sample_count > 0 &&
      tcp !== null &&
      udp !== null
        ? { tcp, udp }
        : null,
    cores: positive(rollup?.cpu_cores_max),
    cpuPercent: percent(ratio(rollup?.cpu_usage_avg)),
    disk:
      (rollup?.disk_sample_count ?? 0) > 0
        ? capacity(rollup?.disk_total_bytes_max, rollup?.disk_used_ratio_avg)
        : null,
    load1: amount(rollup?.cpu_load_1_avg),
    load5: amount(rollup?.cpu_load_5_avg),
    load15: amount(rollup?.cpu_load_15_avg),
    memory: capacity(
      rollup?.memory_total_bytes_max,
      rollup?.memory_used_ratio_avg,
    ),
    observedAt: rollup?.latest_observed_at ?? null,
  };
}

/** 1 means that every core has exactly one process waiting or running. */
export function loadPerCore({
  cores,
  load1,
}: Pick<ServerMetrics, "cores" | "load1">): number | null {
  return load1 === null || cores === null ? null : load1 / cores;
}

export type MeasureTones = Partial<Record<ServerMetric, "bad" | "warn">>;

/**
 * Colors of a server's values: from how full they are, and from alerts about
 * them. What an offline server had last says nothing about how full it is now.
 */
export function measureTones({
  alerts,
  metrics,
  state,
  traffic,
}: {
  alerts: { tones: MeasureTones };
  metrics: ServerMetrics;
  state: { key: string };
  traffic: { percent: number | null };
}): MeasureTones {
  const perCore = loadPerCore(metrics);
  const now = (tone: "bad" | "warn" | undefined) =>
    state.key === "online" ? tone : undefined;
  return {
    cpu: strongerTone(now(usageTone(metrics.cpuPercent)), alerts.tones.cpu),
    disk: strongerTone(
      now(usageTone(metrics.disk?.percent ?? null)),
      alerts.tones.disk,
    ),
    // One process per core keeps a machine busy. Beyond that they queue.
    load: strongerTone(
      now(quotaTone(perCore === null ? null : perCore * 100)),
      alerts.tones.load,
    ),
    memory: strongerTone(
      now(usageTone(metrics.memory?.percent ?? null)),
      alerts.tones.memory,
    ),
    traffic: strongerTone(quotaTone(traffic.percent), alerts.tones.traffic),
  };
}

/**
 * Current speed over the interfaces chosen for it. The snapshot carries every
 * interface and is narrowed here by the server's rules; a card carries the
 * control plane's own selection. The newer of the two wins.
 */
export function serverNetwork({
  card,
  rates,
  rules,
  rulesKnown,
}: {
  card: MonitoringCardView | undefined;
  rates: readonly TelemetryNetworkRateRecord[];
  rules: readonly VpsRuleValueRecord[];
  rulesKnown: boolean;
}): ServerNetwork {
  const own = rulesKnown ? selectedNetworkRates([...rates], [...rules]) : [];
  const chosen =
    newestMoment(own) >= newestMoment(card?.network ?? [])
      ? own
      : (card?.network ?? []);
  const current = sameMoment(chosen);
  const selection = resolveNetworkRateInterfaces([...rules]);
  const newest = newestMoment(current);
  return {
    expected:
      card?.network_rate_expected ??
      (rulesKnown
        ? selection.valid &&
          (selection.mode === "all" || selection.interfaces.size > 0)
        : null),
    interfaces: current.map((rate) => rate.interface),
    observedAt: Number.isFinite(newest) ? new Date(newest).toISOString() : null,
    rxBps: total(current, (rate) => rate.rx_bps_avg),
    txBps: total(current, (rate) => rate.tx_bps_avg),
  };
}

export function newestRollups(
  records: Iterable<TelemetryRollupRecord>,
): Map<string, TelemetryRollupRecord> {
  const newest = new Map<string, TelemetryRollupRecord>();
  for (const record of records) {
    const known = newest.get(record.client_id);
    if (
      !known ||
      timestampMillis(record.latest_observed_at) >
        timestampMillis(known.latest_observed_at)
    ) {
      newest.set(record.client_id, record);
    }
  }
  return newest;
}

/** The newest rate of every interface, by server. */
export function newestRates(
  records: Iterable<TelemetryNetworkRateRecord>,
): Map<string, TelemetryNetworkRateRecord[]> {
  const newest = new Map<string, Map<string, TelemetryNetworkRateRecord>>();
  for (const record of records) {
    let byInterface = newest.get(record.client_id);
    if (!byInterface) {
      byInterface = new Map();
      newest.set(record.client_id, byInterface);
    }
    const known = byInterface.get(record.interface);
    if (
      !known ||
      timestampMillis(record.bucket_start) > timestampMillis(known.bucket_start)
    ) {
      byInterface.set(record.interface, record);
    }
  }
  return new Map(
    [...newest].map(([id, byInterface]) => [id, [...byInterface.values()]]),
  );
}

function sameMoment(
  rates: readonly TelemetryNetworkRateRecord[],
): TelemetryNetworkRateRecord[] {
  const newest = newestMoment(rates);
  if (!Number.isFinite(newest)) return [];
  return rates.filter(
    (rate) => newest - timestampMillis(rate.bucket_start) <= SAME_MOMENT_MS,
  );
}

function newestMoment(rates: readonly TelemetryNetworkRateRecord[]): number {
  return Math.max(
    ...rates
      .map((rate) => timestampMillis(rate.bucket_start))
      .filter(Number.isFinite),
  );
}

function total(
  rates: readonly TelemetryNetworkRateRecord[],
  value: (rate: TelemetryNetworkRateRecord) => number,
): number | null {
  return rates.length === 0
    ? null
    : amount(rates.reduce((sum, rate) => sum + value(rate), 0));
}

function capacity(
  totalBytes: number | null | undefined,
  usedRatio: number | null | undefined,
): Capacity | null {
  const total = positive(totalBytes);
  const used = ratio(usedRatio);
  return total === null || used === null
    ? null
    : { percent: used * 100, totalBytes: total, usedBytes: total * used };
}

function percent(value: number | null): number | null {
  return value === null ? null : value * 100;
}

function amount(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

function positive(value: number | null | undefined): number | null {
  const checked = amount(value);
  return checked !== null && checked > 0 ? checked : null;
}

function ratio(value: number | null | undefined): number | null {
  const checked = amount(value);
  return checked !== null && checked <= 1 ? checked : null;
}
