import { expect, test } from "@playwright/test";
import {
  buildNetworkEvidenceSearch,
  decodeNetworkObservations,
  NETWORK_OBSERVATION_FIELDS,
  type CompactNetworkObservations,
} from "../src/networkEvidence";
import {
  failingSince,
  needsAverages,
  pingSeries,
  pingTrendSeries,
  sameTunnel,
  speedTests,
} from "../src/panels/network/tunnelHistory";
import { readTestResults } from "../src/panels/network/testResults";
import type {
  JobOutputRecord,
  NetworkObservationRecord,
  NetworkObservationTrendRecord,
  TunnelPlanRecord,
} from "../src/types";

/* Stored measurements of a tunnel, from the wire to lines and sentences. */

const plan = {
  id: "plan-a",
  left_client_id: "left",
  right_client_id: "right",
} as TunnelPlanRecord;

const START = Date.parse("2026-09-22T12:00:00Z") / 1_000;
const at = (seconds: number) => new Date((START + seconds) * 1_000).toISOString();

function result(
  index: number,
  change: Partial<NetworkObservationRecord> = {},
): NetworkObservationRecord {
  return {
    address_family: "ipv4",
    bytes: null,
    client_id: "left",
    endpoint_side: "left",
    healthy: true,
    id: `result-${index}`,
    interface_name: "tun-a",
    job_id: null,
    kind: "tunnel_reachability",
    latency_avg_ms: 10,
    latency_max_ms: 11,
    latency_mdev_ms: 0,
    latency_min_ms: 9,
    metadata: {},
    observed_at: at(index),
    packet_loss_ratio: 0,
    peer_client_id: "right",
    plan_id: "plan-a",
    plan_name: "Plan A",
    reason: null,
    received: 5,
    received_at: at(index),
    role: null,
    seq: index,
    source: "automatic",
    stale_after_secs: 180,
    target: "192.0.2.1",
    throughput_mbps: null,
    topology_identity_hash: "identity-a",
    transmitted: 5,
    ...change,
  };
}

/* The wire ------------------------------------------------------------------ */

function compact(records: NetworkObservationRecord[]): CompactNetworkObservations {
  return JSON.parse(
    JSON.stringify({
      fields: NETWORK_OBSERVATION_FIELDS,
      rows: records.map((record) =>
        NETWORK_OBSERVATION_FIELDS.map((field) => record[field]),
      ),
    }),
  );
}

test("compact results keep every value, also empty and unusual ones", () => {
  const speed = result(7, {
    bytes: Number.MAX_SAFE_INTEGER,
    interface_name: "",
    job_id: "22222222-2222-4222-8222-222222222222",
    kind: "network_speed_test",
    metadata: JSON.parse(
      '{"":null,"nested":[true,false,0,-1.25,{"id":"not-a-column","__proto__":{"safe":true}}]}',
    ),
    observed_at: "2026-09-26T01:02:03.123456Z",
    plan_name: 'Plan "quoted" / 隧道',
    reason: 'line\nquote"',
    role: "client",
    source: "manual",
    target: "[2001:db8::1]:5201",
    throughput_mbps: 42.125,
  });
  const empty = result(8, {
    address_family: null,
    client_id: "",
    endpoint_side: null,
    healthy: null,
    interface_name: null,
    latency_avg_ms: null,
    metadata: null,
    packet_loss_ratio: null,
    peer_client_id: null,
    plan_id: null,
    received: null,
    seq: null,
    topology_identity_hash: null,
    transmitted: null,
  });
  const records = [
    speed,
    empty,
    ...[[], {}, "", false, 12.5].map((metadata) => ({ ...empty, metadata })),
  ];
  const response = compact(records);
  const restored = decodeNetworkObservations(response);
  expect(restored).toEqual(records);
  expect(restored[0].metadata).toBe(response.rows[0][27]);
  expect(new Set(NETWORK_OBSERVATION_FIELDS).size).toBe(30);
  expect(decodeNetworkObservations(compact([]))).toEqual([]);
});

test("results in another layout are refused, never guessed", () => {
  const response = compact([result(1)]);
  for (const payload of [
    [],
    { ...response, fields: response.fields.slice(1) },
    {
      ...response,
      fields: response.fields.map((field, index) => (index === 1 ? "id" : field)),
    },
    { ...response, fields: response.fields.slice().reverse() },
    { ...response, rows: [response.rows[0].slice(1)] },
    { ...response, rows: [[...response.rows[0], "unexpected"]] },
  ]) {
    expect(() =>
      decodeNetworkObservations(JSON.parse(JSON.stringify(payload))),
    ).toThrow(/compact network observation/);
  }
});

test("the period goes to the control plane as it was chosen", () => {
  expect(buildNetworkEvidenceSearch({ limit: 240.9 })).toBe("window=1d&limit=240");
  expect(
    buildNetworkEvidenceSearch({
      endUnix: 20,
      planIds: ["one", "two"],
      source: "manual",
      startUnix: 10,
      window: "custom",
    }),
  ).toBe(
    "window=custom&start_unix=10&end_unix=20&plan_ids=one%2Ctwo&source=manual",
  );
  expect(() => buildNetworkEvidenceSearch({ window: "custom" })).toThrow();
});

/* Pings ---------------------------------------------------------------------- */

const bounds = { endUnix: START + 3_600, startUnix: START };

test("both ends share one time axis, and a missing ping is a gap", () => {
  const { latency, loss } = pingSeries(
    [
      result(0, { latency_avg_ms: 10 }),
      result(20, { client_id: "right", latency_avg_ms: 30 }),
      result(60, {
        healthy: false,
        latency_avg_ms: null,
        packet_loss_ratio: 1,
      }),
      result(80, { client_id: "right", latency_avg_ms: 50 }),
      // Of another tunnel's server, another kind, and outside the period.
      result(30, { client_id: "other" }),
      result(31, { kind: "network_status" }),
      result(-5),
      result(3_700),
    ],
    plan,
    bounds,
  );
  expect(latency).toEqual({
    left: [10, null],
    right: [30, 50],
    stepSecs: 60,
    times: [START, START + 60],
  });
  expect(loss).toMatchObject({ left: [0, 1], right: [0, 0] });
});

test("a year of pings stays one line without running into argument limits", () => {
  const many = Array.from({ length: 250_000 }, (_, index) =>
    result(index, { latency_avg_ms: index % 7, observed_at: at(index % 3_600) }),
  );
  const { latency } = pingSeries(many, plan, bounds);
  expect(latency.times.length).toBeLessThanOrEqual(61);
  expect(latency.left.every((value) => value !== null)).toBe(true);
  expect(latency.right.every((value) => value === null)).toBe(true);
});

test("averages count by how many pings are in them", () => {
  const trend = (change: Partial<NetworkObservationTrendRecord>) =>
    ({
      bucket_secs: 300,
      bucket_start: at(0),
      client_id: "left",
      kind: "tunnel_reachability",
      latency_avg_ms: 10,
      packet_loss_avg_ratio: 0,
      sample_count: 1,
      ...change,
    }) as NetworkObservationTrendRecord;
  const { latency, loss } = pingTrendSeries(
    [
      trend({ latency_avg_ms: 10, sample_count: 3 }),
      trend({
        latency_avg_ms: 50,
        packet_loss_avg_ratio: 1,
        sample_count: 1,
      }),
      trend({ kind: "network_speed_test" }),
    ],
    plan,
  );
  expect(latency).toMatchObject({ left: [20], right: [null], stepSecs: 300 });
  expect(loss.left).toEqual([0.25]);
});

test("a day is drawn from single pings, anything longer from averages", () => {
  const now = START + 100_000;
  expect(needsAverages({ window: "1d" }, now)).toBe(false);
  expect(needsAverages({ window: "7d" }, now)).toBe(true);
  expect(needsAverages({ window: "all" }, now)).toBe(true);
  expect(
    needsAverages(
      { endUnix: now, startUnix: now - 90_000, window: "custom" },
      now,
    ),
  ).toBe(true);
});

test("a failure lasts since the first ping that failed in a row", () => {
  const pings = [
    result(30, { healthy: false }),
    result(10),
    result(20, { healthy: false }),
    result(0, { healthy: false }),
    result(40, { client_id: "right" }),
    // Not known yet, so it neither ends nor begins anything.
    result(35, { healthy: null }),
  ];
  expect(failingSince(pings, "left")).toEqual({
    atLeast: false,
    lastGood: at(10),
    since: at(20),
  });
  expect(failingSince(pings, "right")).toBeNull();
  expect(failingSince(pings, "left", "result-30")?.since).toBe(at(20));
  expect(failingSince(pings, "left", "result-20")).toBeNull();
  expect(failingSince(pings, "left", "missing")).toBeNull();
  expect(failingSince(pings.slice(0, 1), "left")).toEqual({
    atLeast: true,
    lastGood: null,
    since: at(30),
  });
});

test("a tied ping time uses the same observation order as the control plane", () => {
  const first = result(40, { id: "a" });
  const second = result(40, { id: "b", healthy: false });
  for (const order of [
    [first, second],
    [second, first],
  ]) {
    expect(failingSince(order, "left", "b")?.since).toBe(at(40));
    expect(failingSince(order, "left", "a")).toBeNull();
  }
});

test("a tunnel keeps its history when renamed, not when its ends change", () => {
  const records = [
    result(1, { plan_name: "old name" }),
    result(2, { plan_name: "new name" }),
    result(3, { topology_identity_hash: "identity-b" }),
  ];
  expect(sameTunnel(records, "identity-a").map(({ id }) => id)).toEqual([
    "result-1",
    "result-2",
  ]);
  expect(sameTunnel(records, null)).toHaveLength(3);
});

/* Speed tests ---------------------------------------------------------------- */

test("one transfer counts once, as the receiving server saw it", () => {
  const speed = (index: number, change: Partial<NetworkObservationRecord>) =>
    result(index, { kind: "network_speed_test", ...change });
  expect(
    speedTests(
      [
        speed(20, { job_id: "back", role: "client", throughput_mbps: 80 }),
        speed(1, { job_id: "there", role: "client", throughput_mbps: 95 }),
        speed(2, {
          client_id: "right",
          job_id: "there",
          role: "server",
          throughput_mbps: 90,
        }),
        speed(5, { client_id: "other", job_id: "else", role: "server" }),
      ],
      plan,
    ),
  ).toEqual([
    { at: START + 2, from: "left", mbps: 90 },
    // Without the receiver's report the sender's has to do.
    { at: START + 20, from: "left", mbps: 80 },
  ]);
});

/* The answer of a test --------------------------------------------------------- */

function output(client: string, report: object, job = "job"): JobOutputRecord {
  return {
    client_id: client,
    created_at: at(0),
    data_base64: btoa(JSON.stringify(report)),
    done: true,
    exit_code: 0,
    job_id: job,
    seq: 0,
    stream: "status",
  };
}

test("a ping, a check and a speed test read the same whoever answers first", () => {
  const speed = (role: string, extra: object) => ({
    direction: "left_to_right",
    role,
    success: true,
    type: "network_speed_test",
    ...extra,
  });
  const results = readTestResults([
    output("left", {
      parsed: { healthy: true, latency_avg_ms: 12.5, packet_loss_ratio: 0 },
      type: "tunnel_reachability",
    }),
    output("right", {
      runtime: {
        summary: { healthy: false, reasons: ["runtime_interface_missing"] },
      },
      type: "network_status",
    }),
    output("left", speed("client", { throughput_mbps: 95 })),
    output("right", speed("server", { bytes: 1_000, throughput_mbps: 90 })),
  ]);
  expect(results).toMatchObject([
    { averageMs: 12.5, clientId: "left", kind: "ping", ok: true },
    {
      kind: "status",
      ok: false,
      reasons: ["The interface does not exist on the server."],
    },
    {
      averageMbps: 90,
      kind: "speed",
      measuredBy: "receiver",
      receiverId: "right",
      reporters: ["left", "right"],
      senderId: "left",
      senderMbps: 95,
      state: "ok",
    },
  ]);
  // One side alone is a result, but not a complete one.
  expect(
    readTestResults([output("left", speed("client", { throughput_mbps: 95 }))]),
  ).toMatchObject([{ measuredBy: "sender", state: "partial" }]);
});
