import { expect, test } from "@playwright/test";
import { readShared, readSharedServers } from "../src/sharedPage/requests";
import {
  compareSharedServers,
  SHARED_SORTS,
  sharedServer,
  sharedTotals,
  sharedTraffic,
  type SharedSees,
  type SharedServer,
  type SharedSort,
} from "../src/sharedPage/sharedServer";
import type {
  PublicMonitoringCardView,
  PublicMonitoringDataView,
  PublicMonitoringShareView,
} from "../src/types";

const NOW = Date.parse("2026-06-10T12:00:00Z");
const RECENT = new Date(NOW - 20_000).toISOString();

const ALL: SharedSees = {
  billing: true,
  detail_history: true,
  identity_context: true,
  network: true,
  ping: true,
  resources: true,
  system_information: true,
  traffic: true,
};
const NOTHING: SharedSees = {
  billing: false,
  detail_history: false,
  identity_context: false,
  network: false,
  ping: false,
  resources: false,
  system_information: false,
  traffic: false,
};

const RESOURCES: NonNullable<PublicMonitoringCardView["resources"]> = {
  bucket_secs: 60,
  bucket_start: RECENT,
  connections_observed_at: RECENT,
  cpu_cores: 4,
  cpu_usage_avg: 0.5,
  disk_available_bytes: 50,
  disk_sample_count: 1,
  disk_total_bytes: 100,
  disk_used_ratio_avg: 0.5,
  load_1: 1,
  load_5: 1,
  load_15: 1,
  memory_available_bytes: 50,
  memory_total_bytes: 100,
  memory_used_ratio_avg: 0.5,
  observed_at: RECENT,
  sample_count: 1,
  swap_sample_count: 0,
  tcp_sockets: 3,
  udp_sockets: 2,
};

function card(
  patch: Partial<PublicMonitoringCardView> = {},
): PublicMonitoringCardView {
  return {
    client_key: "key-a",
    display_name: "edge",
    network: {
      observed_at: RECENT,
      rate_expected: true,
      rx_bps: 800,
      tx_bps: 200,
    },
    primary_ping: {
      checked_at: RECENT,
      latency_avg_ms: 10,
      loss_ratio: 0,
      state: "ok",
      status: "ok",
      target_name: "gateway",
    },
    resources: RESOURCES,
    status: "online",
    traffic: { configured: false, state: "unconfigured" },
    ...patch,
  };
}

const problems = (patch: Partial<PublicMonitoringCardView>, sees = ALL) =>
  sharedServer(card(patch), sees, NOW).problems;

test.describe("what a visitor is told about a server", () => {
  test("is only wrong about what the page shows", () => {
    const broken = {
      network: undefined,
      primary_ping: { ...card().primary_ping!, state: "down" },
      projection_checked_at: new Date(NOW).toISOString(),
      projection_pending_since: new Date(NOW - 11_000).toISOString(),
      resources: undefined,
      traffic: undefined,
    };
    expect(problems(broken)).toEqual([
      "No metrics yet",
      "No network speed yet",
      "No traffic counted yet",
      "Ping gets no answer",
      "Metrics are delayed",
    ]);
    expect(problems(broken, NOTHING)).toEqual([]);
    expect(sharedServer(card(broken), NOTHING, NOW).group).toBe("online");
  });

  test("leaves out what the owner chose", () => {
    expect(
      problems({
        network: {
          observed_at: null,
          rate_expected: false,
          rx_bps: null,
          tx_bps: null,
        },
        primary_ping: { ...card().primary_ping!, state: "disabled" },
      }),
    ).toEqual([]);
    expect(problems({ primary_ping: undefined })).toEqual([]);
  });

  test("goes by the server for age, except for pings every minute", () => {
    const old = new Date(NOW - 3_600_000).toISOString();
    expect(problems({ resources: { ...RESOURCES, observed_at: old } })).toEqual(
      [],
    );
    expect(
      problems({ primary_ping: { ...card().primary_ping!, checked_at: old } }),
    ).toEqual(["No recent ping result"]);
    // Ten seconds between accepting and showing are normal.
    expect(
      problems({
        projection_checked_at: new Date(NOW).toISOString(),
        projection_pending_since: new Date(NOW - 10_000).toISOString(),
      }),
    ).toEqual([]);
  });

  test("does not speak of keys and inventories", () => {
    const state = (status: string) => {
      const server = sharedServer(card({ status }), ALL, NOW);
      return [server.state.label, server.group];
    };
    expect(state("online")).toEqual(["Online", "online"]);
    expect(state("offline")).toEqual(["Offline", "offline"]);
    expect(state("revoked")).toEqual(["Offline", "offline"]);
    expect(state("never")).toEqual(["Not connected yet", "attention"]);
    expect(state("stale")).toEqual(["Not responding", "attention"]);
    // An offline server has one problem, and that is it.
    expect(
      sharedServer(card({ resources: undefined, status: "offline" }), ALL, NOW)
        .problems,
    ).toEqual([]);
  });

  test("reads traffic like the console", () => {
    expect(sharedTraffic(undefined).state).toBe("unknown");
    expect(sharedTraffic({ configured: false, state: "x" })).toMatchObject({
      state: "not_set_up",
      usedBytes: null,
    });
    expect(
      sharedTraffic({
        configured: true,
        cycle_percent: 125,
        quota_rx_bytes: 4_000,
        quota_total_bytes: -1,
        quota_tx_bytes: 800,
        rx_bytes: 0,
        state: "ok",
        total_bytes: 1_000,
        tx_bytes: 1_000,
      }),
    ).toMatchObject({
      direction: "TX",
      over: true,
      percent: 125,
      quotaBytes: 800,
      state: "counting",
      unlimited: false,
      usedBytes: 1_000,
    });
    expect(
      sharedTraffic({
        configured: true,
        quota_total_bytes: -1,
        rx_bytes: 1,
        state: "stale",
        total_bytes: 3,
        tx_bytes: 2,
      }),
    ).toMatchObject({
      percent: null,
      state: "no_recent_data",
      unlimited: true,
      usedBytes: 3,
    });
  });
});

test("servers sort by value, missing ones last, names in between", () => {
  const profile = (
    name: string,
    values: {
      connections: number;
      cores: number;
      cpu: number;
      disk: [ratio: number, total: number];
      load: number;
      memory: [ratio: number, total: number];
      network: number;
      traffic: [raw: number, ratio: number | undefined] | null;
    },
  ): SharedServer =>
    sharedServer(
      card({
        client_key: name,
        display_name: name,
        network: {
          observed_at: RECENT,
          rate_expected: true,
          rx_bps: values.network / 2,
          tx_bps: values.network / 2,
        },
        resources: {
          ...RESOURCES,
          cpu_cores: values.cores,
          cpu_usage_avg: values.cpu,
          disk_total_bytes: values.disk[1],
          disk_used_ratio_avg: values.disk[0],
          load_1: values.load,
          memory_total_bytes: values.memory[1],
          memory_used_ratio_avg: values.memory[0],
          tcp_sockets: values.connections,
          udp_sockets: 0,
        },
        traffic: values.traffic
          ? {
              configured: true,
              cycle_percent: values.traffic[1],
              state: "ok",
              total_bytes: values.traffic[0],
            }
          : { configured: false, state: "unconfigured" },
      }),
      ALL,
      NOW,
    );
  const servers = [
    profile("A", {
      connections: 0,
      cores: 1,
      cpu: 0,
      disk: [0, 100],
      load: 0,
      memory: [0, 100],
      network: 0,
      traffic: null,
    }),
    profile("B", {
      connections: 2,
      cores: 2,
      cpu: 0.1,
      disk: [0.05, 200],
      load: 0.1,
      memory: [0.05, 200],
      network: 10,
      traffic: [900, undefined],
    }),
    profile("C", {
      connections: 10,
      cores: 4,
      cpu: 0.9,
      disk: [0.2, 10_000],
      load: 2,
      memory: [0.4, 1_000],
      network: 100,
      traffic: [100, 90],
    }),
    profile("D", {
      connections: 50,
      cores: 1,
      cpu: 0.5,
      disk: [0.8, 1_000],
      load: 1.5,
      memory: [0.1, 10_000],
      network: 500,
      traffic: [500, 50],
    }),
  ];
  const order = (sort: SharedSort) =>
    [...servers]
      .sort((left, right) => compareSharedServers(left, right, sort))
      .map(({ name }) => name)
      .join("");
  expect(
    Object.fromEntries(SHARED_SORTS.map(({ value }) => [value, order(value)])),
  ).toEqual({
    connections: "DCBA",
    cpu: "CDBA",
    disk: "DCBA",
    disk_used: "CDBA",
    load: "CDBA",
    load_per_core: "DCBA",
    location: "ABCD",
    memory: "CDBA",
    memory_used: "DCBA",
    name: "ABCD",
    network: "DCBA",
    problems: "ABCD",
    provider: "ABCD",
    traffic: "BDCA",
    traffic_share: "CDAB",
  });

  const same = ["key-2", "key-1"].map((client_key) =>
    sharedServer(card({ client_key }), ALL, NOW),
  );
  expect(
    same
      .sort((left, right) => compareSharedServers(left, right, "problems"))
      .map(({ key }) => key),
  ).toEqual(["key-1", "key-2"]);
});

test("totals count only servers that report right now", () => {
  const servers = [
    card({ tags: ["country:de"] }),
    card({ client_key: "b", tags: ["country:DE"] }),
    card({ client_key: "c", status: "offline", tags: ["country:NL"] }),
  ].map((entry) => sharedServer(entry, ALL, NOW));
  expect(sharedTotals(servers, ALL)).toEqual({
    countries: ["DE", "NL"],
    received: { total: 1_600, servers: 2 },
    sent: { total: 400, servers: 2 },
    traffic: null,
  });
  expect(sharedTotals(servers, NOTHING)).toEqual({
    countries: null,
    received: null,
    sent: null,
    traffic: null,
  });
});

test.describe("the list of a shared page", () => {
  const share: PublicMonitoringShareView = {
    expires_at: RECENT,
    id: "share",
    name: "Page",
    target_count: 3,
    visibility: ALL,
  };
  const page = (
    keys: string[],
    patch: Partial<PublicMonitoringDataView>,
  ): PublicMonitoringDataView => ({
    cards: keys.map((client_key) => card({ client_key })),
    next_offset: null,
    offset: 0,
    share,
    total: 3,
    ...patch,
  });
  const read = (pages: PublicMonitoringDataView[]) => {
    const offsets: number[] = [];
    const parts: number[] = [];
    let index = 0;
    const result = readSharedServers(
      async (offset) => {
        offsets.push(offset);
        return pages[index++];
      },
      (part) => parts.push(part.servers.length),
    );
    return { offsets, parts, result };
  };

  test("is read in parts until it is complete", async () => {
    const { offsets, parts, result } = read([
      page(["a", "b"], { next_offset: 2 }),
      page(["c"], { offset: 2 }),
    ]);
    expect((await result).servers.map((server) => server.client_key)).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(offsets).toEqual([0, 2]);
    expect(parts).toEqual([2]);
  });

  test("does not splice pages from different publication rules", async () => {
    const { result } = read([
      page(["a"], { next_offset: 1 }),
      page(["b", "c"], { offset: 1, share: { ...share, visibility: NOTHING } }),
    ]);
    await expect(result).rejects.toThrow("shared page changed");
  });

  test("is refused when it does not add up", async () => {
    const wrong: Record<string, PublicMonitoringDataView[]> = {
      "another place": [page(["a"], { offset: 1 })],
      "ends early": [page(["a"], {})],
      "more than there are": [page(["a", "b", "c", "d"], {})],
      "no progress": [page([], { next_offset: 0 })],
      "past the end": [page(["a"], { next_offset: 9 })],
      "skips one": [page(["a"], { next_offset: 2 })],
      twice: [page(["a", "b"], { next_offset: 2 }), page(["a"], { offset: 2 })],
    };
    for (const [name, pages] of Object.entries(wrong)) {
      await expect(read(pages).result, name).rejects.toThrow("incomplete");
    }
  });
});

test("public totals use counted traffic, report actual contributors and distinguish measured zero", () => {
  const items = [
    card({
      network: {
        rate_expected: true,
        rx_bps: 0,
        tx_bps: null,
        observed_at: RECENT,
      },
      traffic: {
        configured: true,
        diagnostic_total_bytes: 160,
        total_bytes: 90,
        state: "ok",
      },
    }),
    card({
      network: {
        rate_expected: false,
        rx_bps: 100,
        tx_bps: 100,
        observed_at: RECENT,
      },
      traffic: { configured: true, state: "waiting" },
    }),
  ].map((row) => sharedServer(row, ALL, NOW));
  expect(sharedTotals(items, ALL)).toEqual({
    countries: [],
    received: { total: 0, servers: 1 },
    sent: null,
    traffic: { total: 90, servers: 1 },
  });
});

test("clearing visibility also removes old evidence from search and comparison", () => {
  const visible = sharedServer(
    card({
      tags: ["provider:private"],
      product_name: "old-product",
      billing: { display: "old-price", disabled: false },
    }),
    NOTHING,
    NOW,
  );
  expect(visible.card).toEqual({
    client_key: "key-a",
    display_name: "edge",
    status: "online",
  });
  expect(visible.providers).toEqual([]);
  expect(visible.traffic.usedBytes).toBeNull();
  expect(visible.ping).toBeNull();
});

test("the public report excludes missing and expired readings from every current amount", () => {
  const record = card({
    traffic: {
      configured: true,
      diagnostic_total_bytes: 1500,
      diagnostic_rx_bytes: 400,
      diagnostic_tx_bytes: 1100,
      cycle_end: new Date(NOW).toISOString(),
      reset_day: 10,
      reset_hour: 12,
      quota_total_bytes: 1000,
      cycle_percent: 110,
      total_bytes: 1100,
      state: "ok",
      observed_at: RECENT,
    },
  });
  const before = sharedServer(record, ALL, NOW - 1);
  expect(before.traffic.over).toBe(true);
  expect(sharedTotals([before], ALL).traffic).toEqual({
    total: 1100,
    servers: 1,
  });
  const after = sharedServer(record, ALL, NOW);
  const missing = sharedServer(
    card({
      traffic: {
        configured: true,
        state: "incomplete",
        total_bytes: 0,
        quota_total_bytes: 1000,
        cycle_percent: 0,
      },
    }),
    ALL,
    NOW,
  );
  expect(after.traffic.state).toBe("period_ended");
  expect(after.problems).not.toContain("Over the traffic limit");
  for (const row of [after, missing]) {
    expect(row.traffic.usedBytes).toBeNull();
    expect(row.traffic.percent).toBeNull();
    expect(compareSharedServers(before, row, "traffic")).toBeLessThan(0);
    expect(compareSharedServers(before, row, "traffic_share")).toBeLessThan(0);
  }
  expect(sharedTotals([after, missing], ALL).traffic).toBeNull();
  expect(record.traffic?.total_bytes).toBe(1100);
});

test("a reload is the same visitor, so the visitor cookie goes along", async () => {
  const original = globalThis.fetch;
  const asked: RequestInit[] = [];
  globalThis.fetch = async (_input, init) => {
    asked.push(init ?? {});
    return new Response("{}", {
      headers: { "content-type": "application/json" },
      status: 200,
    });
  };
  try {
    await readShared("/api/v1/public/monitoring-share", "secret");
  } finally {
    globalThis.fetch = original;
  }
  // "omit" would neither send nor keep it: every reload counted as somebody new.
  expect(asked.map(({ credentials }) => credentials)).toEqual(["same-origin"]);
});
