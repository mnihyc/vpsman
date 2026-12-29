import { expect, test } from "@playwright/test";
import { cardHistory } from "../src/servers/cardHistory";
import type {
  MonitoringCardView,
  PingRollupView,
  TelemetryNetworkRateRecord,
  TelemetryRollupRecord,
} from "../src/types";

const START = Date.parse("2026-06-01T12:00:00Z");
const at = (minute: number) => new Date(START + minute * 60_000).toISOString();

function rollup(minute: number, cpu: number | null, seen = minute): TelemetryRollupRecord {
  return {
    bucket_secs: 60,
    bucket_start: at(minute),
    cpu_load_1_avg: 1,
    cpu_usage_avg: cpu,
    disk_sample_count: 0,
    disk_used_ratio_avg: 0.5,
    latest_observed_at: at(seen),
    memory_used_ratio_avg: 0.25,
  } as TelemetryRollupRecord;
}

function rate(minute: number, name: string, rx: number, tx: number): TelemetryNetworkRateRecord {
  return {
    bucket_secs: 60,
    bucket_start: at(minute),
    interface: name,
    rx_bps_avg: rx,
    tx_bps_avg: tx,
  } as TelemetryNetworkRateRecord;
}

function card(part: Partial<MonitoringCardView>): MonitoringCardView {
  return {
    network_history: [],
    primary_ping_history: [],
    resource_history: [],
    ...part,
  } as MonitoringCardView;
}

test("values run from old to new, and the newest answer for a minute counts", () => {
  const { cpu, disk, memory } = cardHistory(
    card({
      resource_history: [rollup(2, 0.3), rollup(1, 0.2), rollup(1, 0.9, 5), rollup(0, null)],
    }),
  );
  expect(cpu).toEqual([null, 0.9, 0.3]);
  expect(memory).toEqual([0.25, 0.25, 0.25]);
  // A disk that was never sampled is unknown, not half full.
  expect(disk).toEqual([null, null, null]);
});

test("a pause in reporting is a gap", () => {
  const { cpu } = cardHistory(
    card({ resource_history: [rollup(0, 0.1), rollup(1, 0.2), rollup(9, 0.3)] }),
  );
  expect(cpu).toEqual([0.1, 0.2, null, 0.3]);
});

test("interfaces are added up per minute, each once", () => {
  const { received, sent } = cardHistory(
    card({
      network_history: [
        rate(1, "eth0", 10, 1),
        rate(0, "eth0", 5, 2),
        rate(0, "eth1", 7, 3),
        rate(0, "eth1", 7, 3),
      ],
    }),
  );
  expect(received).toEqual([12, 10]);
  expect(sent).toEqual([5, 1]);
});

test("a failed ping has no latency, and no card has no history", () => {
  const ping = (minute: number, latency_avg_ms: number | null) =>
    ({ bucket_secs: 60, bucket_start: at(minute), latency_avg_ms }) as PingRollupView;
  expect(
    cardHistory(card({ primary_ping_history: [ping(0, 20), ping(1, null)] })).ping,
  ).toEqual([20, null]);
  expect(cardHistory(null).cpu).toEqual([]);
});
