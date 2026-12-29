import type {
  MonitoringCardView,
  TelemetryNetworkRateRecord,
  TelemetryRollupRecord,
} from "../types";
import { timestampMillis } from "../utils";

/** The last minutes of a server as plain series; null is a gap. */
export type CardHistory = Record<
  "cpu" | "disk" | "load" | "memory" | "ping" | "received" | "sent",
  Array<number | null>
>;

/** As many points as a sparkline of this width can show apart. */
const POINTS_SHOWN = 18;

type Bucket = { bucket_secs: number; bucket_start: string };

export function cardHistory(card: MonitoringCardView | null): CardHistory {
  const resources = newestPerBucket(card?.resource_history ?? []);
  const rates = totalsPerBucket(card?.network_history ?? []);
  const pings = inOrder(card?.primary_ping_history ?? []);
  return {
    cpu: series(resources, (row) => row.cpu_usage_avg),
    disk: series(resources, (row) =>
      (row.disk_sample_count ?? 0) > 0 ? row.disk_used_ratio_avg : null,
    ),
    load: series(resources, (row) => row.cpu_load_1_avg),
    memory: series(resources, (row) => row.memory_used_ratio_avg),
    ping: series(pings, (row) => row.latency_avg_ms),
    received: series(rates, (row) => row.received),
    sent: series(rates, (row) => row.sent),
  };
}

/** A pause of more than two intervals is drawn as a gap, not as a line. */
function series<T extends Bucket>(
  buckets: readonly T[],
  value: (bucket: T) => number | null | undefined,
): Array<number | null> {
  const values: Array<number | null> = [];
  let previous: T | null = null;
  for (const bucket of buckets.slice(-POINTS_SHOWN)) {
    if (
      previous &&
      timestampMillis(bucket.bucket_start) -
        timestampMillis(previous.bucket_start) >
        Math.max(previous.bucket_secs, bucket.bucket_secs) * 2_000
    ) {
      values.push(null);
    }
    const own = value(bucket);
    values.push(own != null && Number.isFinite(own) && own >= 0 ? own : null);
    previous = bucket;
  }
  return values;
}

function newestPerBucket(
  records: readonly TelemetryRollupRecord[],
): TelemetryRollupRecord[] {
  const buckets = new Map<string, TelemetryRollupRecord>();
  for (const record of records) {
    const known = buckets.get(record.bucket_start);
    if (
      !known ||
      timestampMillis(record.latest_observed_at) >=
        timestampMillis(known.latest_observed_at)
    ) {
      buckets.set(record.bucket_start, record);
    }
  }
  return inOrder([...buckets.values()]);
}

/** One total over all interfaces for every bucket. */
function totalsPerBucket(
  records: readonly TelemetryNetworkRateRecord[],
): Array<Bucket & { received: number; sent: number }> {
  const rates = new Map<string, TelemetryNetworkRateRecord>();
  for (const record of records) {
    rates.set(`${record.interface}\0${record.bucket_start}`, record);
  }
  const buckets = new Map<
    string,
    Bucket & { received: number; sent: number }
  >();
  for (const rate of rates.values()) {
    const total = buckets.get(rate.bucket_start) ?? {
      bucket_secs: rate.bucket_secs,
      bucket_start: rate.bucket_start,
      received: 0,
      sent: 0,
    };
    total.received += rate.rx_bps_avg;
    total.sent += rate.tx_bps_avg;
    buckets.set(rate.bucket_start, total);
  }
  return inOrder([...buckets.values()]);
}

function inOrder<T extends Bucket>(buckets: readonly T[]): T[] {
  return [...buckets].sort(
    (left, right) =>
      timestampMillis(left.bucket_start) - timestampMillis(right.bucket_start),
  );
}
