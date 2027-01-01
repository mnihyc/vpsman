import { expect, test } from "@playwright/test";
import {
  countedBytes,
  countingProblem,
  interfaceRows,
  readInterfaces,
} from "../src/servers/page/interfaces";
import { lastChecks, lastHour } from "../src/servers/page/lastHour";
import type {
  JobOutputRecord,
  TelemetryNetworkRateRecord,
  TelemetryTunnelRecord,
  TrafficAccountingRecord,
  TrafficAccountingSelectorBreakdown,
  VpsRuleValueRecord,
} from "../src/types";

function output(
  answer: unknown,
  fields: Partial<JobOutputRecord> = {},
): JobOutputRecord {
  return {
    client_id: "v-1",
    created_at: "2026-12-29T10:00:00Z",
    data_base64: btoa(
      typeof answer === "string" ? answer : JSON.stringify(answer),
    ),
    done: true,
    exit_code: 0,
    job_id: "job-1",
    seq: 0,
    stream: "status",
    ...fields,
  };
}

const ANSWER = {
  address_source: { error: null, status: "ok" },
  counter_source: { error: null, status: "ok" },
  interfaces: [
    {
      addresses: [
        { address: "203.0.113.7", family: "ipv4", prefix_len: 24 },
        { address: "2001:db8::7", family: "ipv6", prefix_len: 64 },
      ],
      mac: "02:00:00:00:00:01",
      mtu: 1500,
      name: "eth0",
      operstate: "up",
      rx_bytes: 1_000,
      tx_bytes: 2_000,
    },
    { flags: ["up"], name: "wg0" },
    { name: "eth1", operstate: "down" },
  ],
  observed_unix: 1_798_538_400,
  sysfs_source: { error: null, status: "ok" },
  type: "network_interfaces",
};

function rate(
  name: string,
  received: number,
  sent: number,
): TelemetryNetworkRateRecord {
  return {
    bucket_secs: 60,
    bucket_start: "2026-12-29T10:00:00Z",
    client_id: "v-1",
    interface: name,
    rx_bps_avg: received,
    rx_bytes_avg: 0,
    rx_bytes_delta: 0,
    sample_count: 1,
    tx_bps_avg: sent,
    tx_bytes_avg: 0,
    tx_bytes_delta: 0,
    updated_at: "2026-12-29T10:00:00Z",
  };
}

function counted(
  fields: Partial<TrafficAccountingSelectorBreakdown>,
): TrafficAccountingSelectorBreakdown {
  return {
    cycle_rx_bytes: 10,
    cycle_total_bytes: 30,
    cycle_tx_bytes: 20,
    direction: "total",
    incomplete_reasons: [],
    interface: "eth0",
    latest_rx_bytes: 100,
    latest_tx_bytes: 200,
    sample_age_secs: 30,
    source: "host",
    state: "ok",
    ...fields,
  };
}

function rule(key: string, value: unknown): VpsRuleValueRecord {
  return {
    client_id: "v-1",
    key,
    state: "ok",
    value_json: value,
  } as unknown as VpsRuleValueRecord;
}

const NOTHING = {
  rates: [],
  reading: null,
  rules: [],
  traffic: null,
  tunnels: [],
};

test("reads the newest usable answer and says what is missing in it", () => {
  const reading = readInterfaces([
    output({ ...ANSWER, interfaces: [{ name: "older" }] }),
    output({
      ...ANSWER,
      address_source: { error: "getifaddrs failed", status: "error" },
      counter_source: { status: "error" },
    }),
    output("not json"),
    output(ANSWER, { stream: "stdout" }),
  ]);
  expect(reading?.interfaces.map(({ name }) => name)).toEqual([
    "eth0",
    "wg0",
    "eth1",
  ]);
  expect(reading?.interfaces[0]).toEqual({
    addresses: ["203.0.113.7/24", "2001:db8::7/64"],
    mac: "02:00:00:00:00:01",
    mtu: 1500,
    name: "eth0",
    receivedBytes: 1_000,
    sentBytes: 2_000,
    state: "up",
  });
  expect(reading?.observedAt).toBe("2026-12-29T10:00:00.000Z");
  expect(reading?.problems).toEqual([
    "Traffic since start could not be read",
    "IP addresses: getifaddrs failed",
  ]);
  expect(readInterfaces([output({ type: "something_else" })])).toBeNull();
  expect(readInterfaces([])).toBeNull();
});

test("one row for each interface, whichever source names it, used ones first", () => {
  const rows = interfaceRows({
    rates: [rate("eth0", 800, 1_600), rate("docker0", 1, 2)],
    reading: readInterfaces([output(ANSWER)]),
    rules: [
      rule("traffic.selectors", {
        mode: "exact",
        selectors: [
          {
            canonical: "eth0",
            direction: "total",
            interface: "eth0",
            source: "host",
          },
        ],
      }),
    ],
    traffic: {
      selector_breakdown: [
        counted({}),
        counted({ interface: "gre1", source: "tunnel" }),
      ],
    } as TrafficAccountingRecord,
    tunnels: [
      { interface: "gre1", operstate: "unknown" } as TelemetryTunnelRecord,
      { interface: "wg0", operstate: "up" } as TelemetryTunnelRecord,
    ],
  });
  expect(rows.map(({ name }) => name)).toEqual([
    "eth0",
    "gre1",
    "docker0",
    "eth1",
    "wg0",
  ]);
  const byName = new Map(rows.map((row) => [row.name, row]));
  expect(byName.get("eth0")).toMatchObject({
    inSpeed: true,
    received: 800,
    sent: 1_600,
    state: "up",
    tunnel: null,
  });
  // A tunnel has no carrier, so the kernel cannot tell; that is not "down".
  expect(byName.get("gre1")).toMatchObject({
    inSpeed: false,
    received: null,
    state: "unknown",
  });
  expect(byName.get("eth1")?.state).toBe("down");
  expect(byName.get("docker0")).toMatchObject({ counted: [], facts: null });
});

test("nothing is chosen for the speed until the rules say so", () => {
  const [row] = interfaceRows({ ...NOTHING, rates: [rate("eth0", 1, 1)] });
  expect(row.inSpeed).toBe(false);
  expect(interfaceRows(NOTHING)).toEqual([]);
});

test("counts the chosen direction and explains a missing count", () => {
  expect(countedBytes(counted({ direction: "rx" }))).toBe(10);
  expect(countedBytes(counted({ direction: "tx" }))).toBe(20);
  expect(countedBytes(counted({ direction: "total" }))).toBe(30);
  const [fine] = interfaceRows({
    ...NOTHING,
    traffic: {
      selector_breakdown: [counted({})],
    } as TrafficAccountingRecord,
  });
  expect(countingProblem(fine)).toBeNull();
  const [broken] = interfaceRows({
    ...NOTHING,
    traffic: {
      selector_breakdown: [
        counted({
          incomplete_reasons: ["host:eth0 sample stale"],
          state: "stale",
        }),
      ],
    } as TrafficAccountingRecord,
  });
  expect(countingProblem(broken)).toBe("eth0 stopped reporting traffic");
});

test("the last hour is evenly spaced, with gaps where nothing was measured", () => {
  const resources = (at: number, cpu: number) => ({
    at,
    cores: 2,
    cpu,
    disk: 0.5,
    diskBytes: 1,
    load1: 1.5,
    load15: null,
    load5: null,
    memory: 0.25,
    memoryBytes: 1,
    swap: null,
    tcp: at > 60 ? 30 : null,
    udp: 4,
  });
  const range = {
    coarse: false,
    endUnix: 330,
    startUnix: 65,
    stepSecs: 60,
    trafficStepSecs: 60,
  };
  const hour = lastHour({
    network: [{ at: 180, received: 7, sent: 9 }],
    range,
    resources: [resources(60, 0.1), resources(240, 0.4)],
  });
  // 60, 120, 180, 240; the bucket at 300 has only begun and is left out.
  expect(hour.cpu).toEqual([0.1, null, null, 0.4]);
  expect(hour.received).toEqual([null, null, 7, null]);
  expect(hour.sent).toEqual([null, null, 9, null]);
  expect(hour.load).toEqual([1.5, null, null, 1.5]);
  // One of the two numbers alone would look like fewer connections.
  expect(hour.connections).toEqual([null, null, null, 34]);
  expect(
    lastHour({ network: null, range, resources: [resources(300, 1)] }).cpu,
  ).toEqual([null, null, null, null, 1]);

  const check = (at: number, latency_avg_ms: number | null, count: number) => ({
    at,
    latency_avg_ms,
    loss_ratio: latency_avg_ms === null ? 1 : 0,
    sample_count: count,
    success_count: latency_avg_ms === null ? 0 : count,
  });
  expect(
    lastChecks(range, [
      check(60, 20, 4),
      check(180, null, 4),
      check(240, null, 0),
    ]),
  ).toEqual([
    { latencyMs: 20, lossRatio: 0 },
    { latencyMs: null, lossRatio: null },
    { latencyMs: null, lossRatio: 1 },
    { latencyMs: null, lossRatio: null },
  ]);
});
