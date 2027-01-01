import { expect, type Page } from "@playwright/test";
import { installConsoleApiMock } from "./consoleLayoutFixtures";
import { manyServers, measuredCard } from "./serverFixtures";
import { visit } from "./serverHelpers";

export type MonitoredServer = {
  cores: number;
  cpu: number;
  id: string;
  memory: number;
  name: string;
  /** Both directions together, in bits per second. */
  network: number;
  /** Highest load of any range, which only the control plane knows. */
  peak: number;
  /** Its history begins this long ago. */
  sinceMinutes: number;
  tags: string[];
  /** Bytes of this cycle; every quota is 1000. */
  traffic: number;
};

const YEAR = 365 * 24 * 60;

/** Busiest processor first. Name, peak and network give other orders. */
export const MONITORED: readonly MonitoredServer[] = [
  {
    cores: 2,
    cpu: 0.91,
    id: "tokyo-0001",
    memory: 0.35,
    name: "Tokyo edge",
    network: 80_000_000,
    peak: 3,
    sinceMinutes: YEAR,
    tags: ["provider:alpha", "country:JP"],
    traffic: 900,
  },
  {
    cores: 8,
    cpu: 0.55,
    id: "berlin-0002",
    memory: 0.88,
    name: "Berlin DB",
    network: 8_000_000,
    peak: 9,
    sinceMinutes: YEAR,
    tags: ["provider:beta", "country:DE", "role:db"],
    traffic: 100,
  },
  {
    cores: 4,
    cpu: 0.2,
    id: "paris-0003",
    memory: 0.4,
    name: "Paris web",
    network: 16_000_000,
    peak: 5,
    sinceMinutes: YEAR,
    tags: ["provider:beta", "country:FR"],
    traffic: 1_200,
  },
  {
    cores: 1,
    cpu: 0.05,
    id: "oslo-0004",
    memory: 0.1,
    name: "Oslo cache",
    network: 800_000,
    peak: 0.2,
    sinceMinutes: YEAR,
    tags: ["provider:alpha", "country:NO"],
    traffic: 10,
  },
];

/** What a spec may do to the answers while the page is open. */
type Control = {
  /** Part of the addresses that are answered with an error. */
  fail: string;
  /** Part of the addresses that wait to be let go. */
  hold: string;
  held: Array<() => void>;
};

/** Opens a page with servers that report, a silent one, and their history. */
export async function openMonitoring(
  page: Page,
  address: string,
  {
    servers = MONITORED,
    states = {},
  }: {
    servers?: readonly MonitoredServer[];
    /** By server ID, for those that are not online. */
    states?: Record<string, string>;
  } = {},
) {
  const [template] = manyServers(1);
  const agents = [
    ...servers.map(({ id, name, tags }) => ({
      ...template,
      display_name: name,
      id,
      status: states[id] ?? "online",
      tags,
    })),
    {
      ...template,
      display_name: "Lima spare",
      id: "lima-0005",
      status: "offline",
      tags: ["provider:beta", "country:PE"],
    },
  ];
  const now = new Date().toISOString();
  await installConsoleApiMock(page, {
    storedAuthSession: true,
    agentListOverride: agents as never,
    monitoringCardsOverride: servers.map((server, index) =>
      measuredCard(agents[index], now, {
        connections: 20,
        cores: server.cores,
        cpu: server.cpu,
        diskRatio: server.memory / 2,
        diskTotal: 100_000_000_000,
        load: server.cpu * server.cores,
        memoryRatio: server.memory,
        memoryTotal: 8_000_000_000,
        network: server.network,
        trafficConfigured: true,
        trafficRatio: server.traffic / 10,
        trafficRaw: server.traffic,
        unlimitedTraffic: false,
      }),
    ),
  });
  await page.addInitScript(answerHistories, servers);
  await visit(page, address);
}

export function controlHistories(page: Page, change: Partial<Control>) {
  return page.evaluate((patch) => {
    const control = (window as unknown as { __histories: Control }).__histories;
    Object.assign(control, patch);
    if (!control.hold) {
      for (const release of control.held.splice(0)) release();
    }
  }, change);
}

/**
 * Runs in the page, after the mock of the console. Its answers keep their
 * shape and get the values of the servers above, for the range asked for.
 */
function answerHistories(servers: readonly MonitoredServer[]) {
  type Row = Record<string, unknown>;
  const control: Control = { fail: "", held: [], hold: "" };
  Object.assign(window, { __histories: control });
  const minutes: Record<string, number> = {
    "15m": 15,
    "1d": 1_440,
    "1h": 60,
    "1y": 525_600,
    "30d": 43_200,
    "7d": 10_080,
    "8h": 480,
  };
  const iso = (unix: number) => new Date(unix * 1_000).toISOString();

  function rangeOf(query: URLSearchParams, points: number) {
    const now = Math.floor(Date.now() / 1_000);
    const unix = (name: string) =>
      Number(query.get(name)) ||
      Math.floor(
        Date.parse(query.get(`${name.split("_")[0]}_at`) ?? "") / 1_000,
      );
    const custom = query.get("window") === "custom" || query.has("start_at");
    const end = custom ? unix("end_unix") : now;
    const start = custom
      ? unix("start_unix")
      : end - (minutes[query.get("window") ?? "1d"] ?? 1_440) * 60;
    const step = Math.max(
      60,
      Math.ceil(Math.ceil((end - start) / Math.max(1, points - 1)) / 60) * 60,
    );
    return { end, start, step };
  }

  function buckets(
    { end, start, step }: { end: number; start: number; step: number },
    sinceMinutes: number,
  ) {
    const from = Math.max(start, end - sinceMinutes * 60);
    const times: number[] = [];
    for (let at = Math.floor(from / step) * step; at <= end; at += step) {
      times.push(at);
    }
    return times;
  }

  function historyOf(id: string, body: Row, query: URLSearchParams): Row {
    const server = servers.find((entry) => entry.id === id);
    if (!server) return { ...body, network: [], resources: [] };
    const points = Number(query.get("points"));
    const range = rangeOf(query, points);
    const times = buckets(range, server.sinceMinutes);
    const [resource] = body.resources as Row[];
    const [rate] = body.network as Row[];
    const [volume] = body.traffic_history as Row[];
    const at = (time: number) => ({
      bucket_secs: range.step,
      bucket_start: iso(time),
      client_id: id,
      latest_observed_at: iso(time),
      updated_at: iso(time),
    });
    return {
      ...body,
      network: times.map((time) => ({
        ...rate,
        ...at(time),
        rx_bps_avg: server.network / 2,
        tx_bps_avg: server.network / 2,
      })),
      range: {
        ...(body.range as Row),
        effective_resolution_secs: 60,
        end_unix: range.end,
        points,
        requested_step_secs: range.step,
        start_unix: range.start,
        step_secs: range.step,
        window: query.get("window"),
      },
      resources: times.map((time) => ({
        ...resource,
        ...at(time),
        cpu_cores_max: server.cores,
        cpu_load_1_avg: server.cpu * server.cores,
        cpu_load_5_avg: server.cpu * server.cores,
        cpu_load_15_avg: server.cpu * server.cores,
        cpu_usage_avg: server.cpu,
        disk_used_ratio_avg: server.memory / 2,
        memory_total_bytes_max: 8_000_000_000,
        memory_used_ratio_avg: server.memory,
      })),
      traffic_history: times.map((time) => ({
        ...volume,
        bucket_secs: range.step,
        bucket_start: iso(time),
        rx_bytes: server.traffic / 2,
        total_bytes: server.traffic,
        tx_bytes: server.traffic / 2,
      })),
    };
  }

  function overviewOf(body: Row, query: URLSearchParams): Row {
    const range = rangeOf(query, Number(query.get("chart_points")));
    const ids=(body.scope as {client_ids:string[]}).client_ids;
    const inScope = servers.filter((server)=>ids.includes(server.id));
    const times = buckets(
      range,
      Math.max(...inScope.map((server) => server.sinceMinutes)),
    );
    const sum = (read: (server: MonitoredServer) => number) =>
      inScope.reduce((total, server) => total + read(server), 0);
    const byPeak = [...inScope].sort((left, right) => right.peak - left.peak);
    const byTraffic = [...inScope].sort(
      (left, right) => right.traffic - left.traffic,
    );
    const curve = body.resource_curve as Row;
    const [group] = body.label_clusters as Row[];
    return {
      ...body,
      generated_at: iso(range.end),
      ...(query.get("group_by") === "clients" && {
        label_clusters: inScope.map(({ id, name }) => ({
          ...group,
          kind: "client",
          label: name,
          query: `id:${id}`,
        })),
      }),
      network: {
        ...(body.network as Row),
        points: times.map((time) => ({
          bucket_start: iso(time),
          rx_bps: sum((server) => server.network / 2),
          tx_bps: sum((server) => server.network / 2),
        })),
        traffic_points: times.map((time) => ({
          bucket_start: iso(time),
          rx_bytes: sum((server) => server.traffic / 2),
          tx_bytes: sum((server) => server.traffic / 2),
        })),
        traffic_series: byTraffic.slice(0, 3).map((server) => ({
          client_id: server.id,
          label: server.name,
          points: times.map((time) => ({
            bucket_start: iso(time),
            rx_bytes: server.traffic / 2,
            tx_bytes: server.traffic / 2,
          })),
          rx_bytes: (server.traffic / 2) * times.length,
          tx_bytes: (server.traffic / 2) * times.length,
        })),
      },
      resource_curve: {
        ...curve,
        series: byPeak.slice(0, 3).map((server) => ({
          ...(curve.series as Row[])[0],
          client_id: server.id,
          current: server.cpu * server.cores,
          label: server.name,
          peak: server.peak,
          points: times.map((time) => ({
            bucket_start: iso(time),
            value: server.cpu * server.cores,
          })),
        })),
      },
      time_range: {
        ...(body.time_range as Row),
        end_at: iso(range.end),
        end_unix: range.end,
        start_at: iso(range.start),
        start_unix: range.start,
        window: query.get("window"),
      },
    };
  }

  const inner = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(
      input instanceof Request ? input.url : String(input),
      window.location.href,
    );
    const id = /^\/api\/v1\/clients\/([^/]+)\/monitoring$/.exec(
      url.pathname,
    )?.[1];
    const overview = url.pathname === "/api/v1/dashboard/overview";
    const response = await inner(input, init);
    if (!id && !overview) return response;
    const address = `${url.pathname}${url.search}`;
    if (control.hold && address.includes(control.hold)) {
      await new Promise<void>((resolve) => control.held.push(resolve));
    }
    const failed = Boolean(control.fail) && address.includes(control.fail);
    const body = (await response.json()) as Row;
    return new Response(
      JSON.stringify(
        failed
          ? { error: "history_unavailable" }
          : id
            ? historyOf(decodeURIComponent(id), body, url.searchParams)
            : overviewOf(body, url.searchParams),
      ),
      {
        headers: { "content-type": "application/json" },
        status: failed ? 500 : 200,
      },
    );
  };
}

/** Chooses a metric: from buttons, or from a list where those do not fit. */
export async function chooseMetric(page: Page, label: string) {
  const list = page
    .locator("select")
    .and(page.getByLabel("Metric", { exact: true }));
  const buttons = page.getByRole("group", { exact: true, name: "Metric" });
  await expect(list.or(buttons)).toBeVisible();
  if ((await list.count()) > 0) await list.selectOption({ label });
  else await buttons.getByRole("button", { exact: true, name: label }).click();
}
