import { expect, test, type Page } from "@playwright/test";
import { LatestReadConsumer } from "../src/api";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import {
  openConsoleSubpage,
  waitForConsoleShell,
} from "./support/consoleNavigation";
import { requestCount } from "./support/runHelpers";

type TrackedRequest = { method: string; url: string };

async function installVisibilityControl(page: Page, initiallyHidden: boolean) {
  await page.addInitScript((hiddenAtStartup) => {
    let hidden = hiddenAtStartup;
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => hidden,
    });
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => (hidden ? "hidden" : "visible"),
    });
    Object.defineProperty(window, "__vpsmanSetDocumentHidden", {
      configurable: true,
      value: (nextHidden: boolean) => {
        if (hidden === nextHidden) return;
        hidden = nextHidden;
        document.dispatchEvent(new Event("visibilitychange"));
      },
    });
  }, initiallyHidden);
}

async function setDocumentHidden(page: Page, hidden: boolean) {
  await page.evaluate((nextHidden) => {
    (
      window as typeof window & {
        __vpsmanSetDocumentHidden: (hidden: boolean) => void;
      }
    ).__vpsmanSetDocumentHidden(nextHidden);
  }, hidden);
}

async function clearTrackedRequests(page: Page) {
  await page.evaluate(() => {
    (
      window as typeof window & {
        __vpsmanFetchRequests?: TrackedRequest[];
      }
    ).__vpsmanFetchRequests = [];
  });
}

async function trackedRequests(page: Page): Promise<TrackedRequest[]> {
  return page.evaluate(
    () =>
      (
        window as typeof window & {
          __vpsmanFetchRequests?: TrackedRequest[];
        }
      ).__vpsmanFetchRequests ?? [],
  );
}

function pathCount(requests: TrackedRequest[], pathname: string): number {
  return requests.filter(
    (request) =>
      request.method === "GET" &&
      new URL(request.url, "http://localhost").pathname === pathname,
  ).length;
}

function liveSnapshotCount(requests: TrackedRequest[]): number {
  return requests.filter((request) => {
    const url = new URL(request.url, "http://localhost");
    return (
      request.method === "GET" &&
      url.pathname === "/api/v1/fleet/snapshot" &&
      url.searchParams.get("mode") === "live"
    );
  }).length;
}

function fullSnapshotCount(requests: TrackedRequest[]): number {
  return requests.filter((request) => {
    const url = new URL(request.url, "http://localhost");
    return (
      request.method === "GET" &&
      url.pathname === "/api/v1/fleet/snapshot" &&
      url.searchParams.get("mode") === "full"
    );
  }).length;
}

const SETTINGS = [
  "vps_rule_values",
  "fleet_alert_notification_channels",
  "webhook_rules",
];
const MEASUREMENTS = [
  "telemetry_rollups",
  "telemetry_network_rates",
  "telemetry_tunnels",
  "telemetry_uptimes",
];
const FLEET_CHANGED = { type: "fleet_state_invalidated" };
const SERVER_CONNECTED = {
  client_id: "agent-sfo-01",
  gateway_id: "gateway",
  type: "agent_updated",
};
const JOB_FINISHED = {
  job_id: "30000000-0000-4000-8000-000000000001",
  status: "completed",
  type: "job_finished",
};

/** What each full snapshot left out, besides the form of alerts nobody shows. */
async function snapshotReads(page: Page): Promise<string[][]> {
  return (await trackedRequests(page))
    .map(({ url }) => new URL(url, "http://localhost"))
    .filter(
      ({ pathname, searchParams }) =>
        pathname === "/api/v1/fleet/snapshot" &&
        searchParams.get("mode") === "full",
    )
    .map(({ searchParams }) =>
      (searchParams.get("omit") ?? "")
        .split(",")
        .filter((source) => !/^(current_)?policy_alerts$/.test(source)),
    );
}

/** Forgets the requests until now and delivers these events. */
async function happens(page: Page, ...events: Record<string, string>[]) {
  await clearTrackedRequests(page);
  await page.evaluate((messages) => {
    const socket = (
      window as typeof window & { __vpsmanTestWebSockets: EventTarget[] }
    ).__vpsmanTestWebSockets.at(-1);
    for (const message of messages) {
      socket?.dispatchEvent(
        new MessageEvent("message", { data: JSON.stringify(message) }),
      );
    }
  }, events);
}

test("bursty unknown job completions share history ownership and retain every projection classification", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name.includes("mobile"),
    "request ownership is viewport independent",
  );
  await installConsoleApiMock(page, { storedAuthSession: true });
  await page.goto("/");
  await waitForConsoleShell(page);
  await openConsoleSubpage(page, "Network", "overview");
  await clearTrackedRequests(page);
  await page.evaluate(() => {
    const commandTypes = [
      "runtime_config_sync",
      "network_probe",
      "network_routing_apply",
    ];
    const records = Array.from({ length: 24 }, (_, index) => ({
      actor_id: null,
      command_type: commandTypes[index % commandTypes.length],
      completed_at: new Date(
        Date.parse("2026-06-02T10:00:00Z") + index * 1_000,
      ).toISOString(),
      created_at: new Date(
        Date.parse("2026-06-02T09:59:00Z") + index * 1_000,
      ).toISOString(),
      id: `40000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      max_timeout_secs: 60,
      payload_hash: String(index).padStart(64, "0"),
      privileged: false,
      source_schedule_id: null,
      status: "completed",
      target_count: 1,
    }));
    const originalFetch = window.fetch.bind(window);
    const state: {
      historyGets: number;
      itemGets: number;
      releaseFirst: (() => void) | null;
    } = { historyGets: 0, itemGets: 0, releaseFirst: null };
    Object.defineProperty(window, "__vpsmanJobEventBurst", {
      configurable: true,
      value: state,
    });
    window.fetch = async (input, init) => {
      const request = input instanceof Request ? input : null;
      const url = new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
        window.location.href,
      );
      const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
      if (method === "GET" && url.pathname === "/api/v1/jobs") {
        state.historyGets += 1;
        if (state.historyGets === 1) {
          await new Promise<void>((resolve) => {
            state.releaseFirst = resolve;
          });
        }
        return new Response(JSON.stringify(records), {
          headers: { "Content-Type": "application/json" },
          status: 200,
        });
      }
      if (method === "GET" && /^\/api\/v1\/jobs\/[^/]+$/.test(url.pathname)) {
        state.itemGets += 1;
      }
      return originalFetch(input, init);
    };
    const socket = (
      window as typeof window & {
        __vpsmanTestWebSockets: EventTarget[];
      }
    ).__vpsmanTestWebSockets.at(-1);
    for (const record of records) {
      socket?.dispatchEvent(
        new MessageEvent("message", {
          data: JSON.stringify({
            job_id: record.id,
            status: "completed",
            type: "job_finished",
          }),
        }),
      );
    }
  });

  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as typeof window & {
              __vpsmanJobEventBurst: { historyGets: number };
            }
          ).__vpsmanJobEventBurst.historyGets,
      ),
    )
    .toBe(1);
  await page.evaluate(() => {
    const state = (
      window as typeof window & {
        __vpsmanJobEventBurst: { releaseFirst: (() => void) | null };
      }
    ).__vpsmanJobEventBurst;
    state.releaseFirst?.();
    state.releaseFirst = null;
  });

  await expect
    .poll(async () => {
      const requests = await trackedRequests(page);
      return {
        graph: pathCount(requests, "/api/v1/network/topology-graph") > 0,
        ospfPlans:
          pathCount(requests, "/api/v1/network/ospf-update-plans") > 0,
      };
    })
    .toEqual({ graph: true, ospfPlans: true });
  const requests = await trackedRequests(page);
  for (const path of [
    "/api/v1/network/topology-graph",
    "/api/v1/network/ospf-update-plans",
  ]) {
    expect(pathCount(requests, path)).toBeLessThanOrEqual(2);
  }
  for (const path of [
    "/api/v1/runtime-config/apply-state",
    "/api/v1/network/observations",
    "/api/v1/network/observation-trends",
  ]) {
    expect(pathCount(requests, path), `${path} is not rendered`).toBe(0);
  }
  const requestState = await page.evaluate(
    () =>
      (
        window as typeof window & {
          __vpsmanJobEventBurst: { historyGets: number; itemGets: number };
        }
      ).__vpsmanJobEventBurst,
  );
  expect(requestState.historyGets).toBeLessThanOrEqual(2);
  expect(requestState.itemGets).toBe(0);
});

test("latest desired read has one owner and resolves every coalesced producer", async () => {
  const consumer = new LatestReadConsumer<string>();
  const started: string[] = [];
  let active = 0;
  let maxActive = 0;
  let releaseFirst: (() => void) | undefined;

  const first = consumer.enqueue(async () => {
    started.push("first");
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    active -= 1;
    return "first-result";
  });
  const replaced = consumer.enqueue(async () => {
    started.push("replaced");
    return "replaced-result";
  });
  const latest = consumer.enqueue(async () => {
    started.push("latest");
    active += 1;
    maxActive = Math.max(maxActive, active);
    active -= 1;
    return "latest-result";
  });

  expect(started).toEqual(["first"]);
  releaseFirst?.();
  await expect(first).resolves.toBe("first-result");
  await expect(replaced).resolves.toBe("latest-result");
  await expect(latest).resolves.toBe("latest-result");
  expect(started).toEqual(["first", "latest"]);
  expect(maxActive).toBe(1);
});

test("job_finished source refresh overlays an older held Home job page", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name.includes("mobile"),
    "projection ownership is viewport independent",
  );
  await installConsoleApiMock(page, {
    holdInitialHomeSnapshot: true,
    storedAuthSession: true,
  });
  await page.goto("/");
  await waitForConsoleShell(page);
  await expect
    .poll(async () =>
      pathCount(await trackedRequests(page), "/api/v1/home/snapshot"),
    )
    .toBe(1);

  const exactJobId = "30000000-0000-4000-8000-000000000001";
  await page.evaluate((jobId) => {
    const staleJob = {
      actor_id: null,
      command_type: "shell_argv",
      completed_at: "2026-06-02T10:00:09Z",
      created_at: "2026-06-02T10:00:00Z",
      id: jobId,
      max_timeout_secs: 30,
      payload_hash: "a".repeat(64),
      privileged: false,
      source_schedule_id: null,
      status: "failed",
      target_count: 1,
    };
    const unaffectedFailedJob = {
      ...staleJob,
      created_at: "2026-06-02T09:59:00Z",
      id: "30000000-0000-4000-8000-000000000002",
    };
    const originalJson = Response.prototype.json;
    Response.prototype.json = async function () {
      const payload = await originalJson.call(this);
      if (
        payload &&
        typeof payload === "object" &&
        "generated_at" in payload &&
        "jobs" in payload
      ) {
        const snapshot = payload as {
          jobs?: { data?: unknown[] };
        };
        if (snapshot.jobs?.data) {
          snapshot.jobs.data = [staleJob, unaffectedFailedJob];
        }
      }
      return payload;
    };
    const originalFetch = window.fetch.bind(window);
    const state = { historyGets: 0 };
    Object.defineProperty(window, "__vpsmanJobsProjectionRace", {
      configurable: true,
      value: state,
    });
    window.fetch = async (input, init) => {
      const request = input instanceof Request ? input : null;
      const url = new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
        window.location.href,
      );
      const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
      if (method === "GET" && url.pathname === "/api/v1/jobs") {
        state.historyGets += 1;
        return new Response(
          JSON.stringify([
            {
              ...staleJob,
              completed_at: "2026-06-02T10:00:10Z",
              status: "completed",
            },
            unaffectedFailedJob,
          ]),
          { headers: { "Content-Type": "application/json" }, status: 200 },
        );
      }
      return originalFetch(input, init);
    };
  }, exactJobId);

  await page.evaluate((jobId) => {
    const socket = (
      window as typeof window & {
        __vpsmanTestWebSockets: EventTarget[];
      }
    ).__vpsmanTestWebSockets.at(-1);
    socket?.dispatchEvent(
      new MessageEvent("message", {
        data: JSON.stringify({
          job_id: jobId,
          status: "completed",
          type: "job_finished",
        }),
      }),
    );
  }, exactJobId);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as typeof window & {
              __vpsmanJobsProjectionRace: { historyGets: number };
            }
          ).__vpsmanJobsProjectionRace.historyGets,
      ),
    )
    .toBe(1);

  await page.evaluate(() => {
    (
      window as typeof window & { __vpsmanReleaseHomeSnapshot: () => void }
    ).__vpsmanReleaseHomeSnapshot();
  });
  // The held page still said "failed" for the job that has completed since.
  const jobs = page.getByRole("region", { exact: true, name: "Jobs" });
  await expect(jobs.locator(".listRow")).toHaveCount(2);
  await expect(jobs.getByText("Failed", { exact: true })).toHaveCount(1);
  await expect(jobs.getByText("Succeeded", { exact: true })).toHaveCount(1);
});

test("rapid Jobs aggregate producers retain one active and one latest trailing read", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name.includes("mobile"),
    "request ownership is viewport independent",
  );
  await installConsoleApiMock(page, { storedAuthSession: true });
  await page.goto("/");
  await waitForConsoleShell(page);
  await page.evaluate(() => {
    const originalFetch = window.fetch.bind(window);
    const gates: Array<() => void> = [];
    const state = {
      active: 0,
      maxActive: 0,
      releaseNext: () => gates.shift()?.(),
      started: 0,
    };
    Object.defineProperty(window, "__vpsmanJobsAggregateOwner", {
      configurable: true,
      value: state,
    });
    window.fetch = async (input, init) => {
      const request = input instanceof Request ? input : null;
      const url = new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
        window.location.href,
      );
      const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
      if (method !== "GET" || url.pathname !== "/api/v1/jobs") {
        return originalFetch(input, init);
      }
      state.started += 1;
      state.active += 1;
      state.maxActive = Math.max(state.maxActive, state.active);
      await new Promise<void>((resolve) => gates.push(resolve));
      try {
        return await originalFetch(input, init);
      } finally {
        state.active -= 1;
      }
    };
  });

  await openConsoleSubpage(page, "Jobs", "history");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as typeof window & {
              __vpsmanJobsAggregateOwner: { started: number };
            }
          ).__vpsmanJobsAggregateOwner.started,
      ),
    )
    .toBe(1);
  await openConsoleSubpage(page, "Config", "overview");
  await openConsoleSubpage(page, "Automation", "schedules");
  await openConsoleSubpage(page, "Jobs", "history");
  await page.waitForTimeout(100);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as typeof window & {
              __vpsmanJobsAggregateOwner: {
                active: number;
                maxActive: number;
                started: number;
              };
            }
          ).__vpsmanJobsAggregateOwner,
      ),
    )
    .toEqual({ active: 1, maxActive: 1, started: 1 });

  await page.evaluate(() => {
    (
      window as typeof window & {
        __vpsmanJobsAggregateOwner: { releaseNext: () => void };
      }
    ).__vpsmanJobsAggregateOwner.releaseNext();
  });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as typeof window & {
              __vpsmanJobsAggregateOwner: {
                active: number;
                maxActive: number;
                started: number;
              };
            }
          ).__vpsmanJobsAggregateOwner,
      ),
    )
    .toEqual({ active: 1, maxActive: 1, started: 2 });
  await page.evaluate(() => {
    (
      window as typeof window & {
        __vpsmanJobsAggregateOwner: { releaseNext: () => void };
      }
    ).__vpsmanJobsAggregateOwner.releaseNext();
  });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as typeof window & {
              __vpsmanJobsAggregateOwner: {
                active: number;
                maxActive: number;
                started: number;
              };
            }
          ).__vpsmanJobsAggregateOwner,
      ),
    )
    .toEqual({ active: 0, maxActive: 1, started: 2 });
});

test("a tab hidden before mount defers its expensive Home bootstrap", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name.includes("mobile"),
    "visibility is viewport independent",
  );
  await installVisibilityControl(page, true);
  await installConsoleApiMock(page, { storedAuthSession: true });

  await page.goto("/");
  await waitForConsoleShell(page);
  await page.waitForTimeout(100);
  const hiddenRequests = await trackedRequests(page);
  for (const path of [
    "/api/v1/home/snapshot",
    "/api/v1/fleet/snapshot",
    "/api/v1/dashboard/overview",
    "/api/v1/monitoring/cards",
  ]) {
    expect(pathCount(hiddenRequests, path), `${path} while hidden`).toBe(0);
  }

  await setDocumentHidden(page, false);
  await expect
    .poll(async () =>
      pathCount(await trackedRequests(page), "/api/v1/home/snapshot"),
    )
    .toBe(1);
  const visibleRequests = await trackedRequests(page);
  expect(pathCount(visibleRequests, "/api/v1/fleet/snapshot")).toBe(0);
  expect(pathCount(visibleRequests, "/api/v1/dashboard/overview")).toBe(0);
  expect(pathCount(visibleRequests, "/api/v1/monitoring/cards")).toBe(0);
});

test("hidden WS bursts, reconnect, and timers produce one visible catch-up per source", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name.includes("mobile"),
    "visibility is viewport independent",
  );
  await page.clock.install({ time: new Date("2026-06-02T10:02:00Z") });
  await installVisibilityControl(page, false);
  await installConsoleApiMock(page, { storedAuthSession: true });
  await page.goto("/");
  await waitForConsoleShell(page);
  await expect
    .poll(async () =>
      pathCount(await trackedRequests(page), "/api/v1/home/snapshot"),
    )
    .toBe(1);

  await clearTrackedRequests(page);
  await setDocumentHidden(page, true);
  await page.evaluate(() => {
    const socket = (
      window as typeof window & {
        __vpsmanTestWebSockets: Array<EventTarget & { close?: () => void }>;
      }
    ).__vpsmanTestWebSockets.at(-1);
    for (let index = 0; index < 100; index += 1) {
      socket?.dispatchEvent(
        new MessageEvent("message", {
          data: JSON.stringify({ type: "fleet_telemetry_invalidated" }),
        }),
      );
      socket?.dispatchEvent(
        new MessageEvent("message", {
          data: JSON.stringify({ type: "agent_updated" }),
        }),
      );
    }
    socket?.close?.();
  });
  await page.clock.runFor(65_000);

  const whileHidden = await trackedRequests(page);
  expect(pathCount(whileHidden, "/api/v1/fleet/snapshot")).toBe(0);
  expect(pathCount(whileHidden, "/api/v1/dashboard/overview")).toBe(0);
  expect(pathCount(whileHidden, "/api/v1/monitoring/cards")).toBe(0);

  await setDocumentHidden(page, false);
  await expect
    .poll(async () => {
      const requests = await trackedRequests(page);
      return {
        cards: pathCount(requests, "/api/v1/monitoring/cards"),
        fleet: pathCount(requests, "/api/v1/fleet/snapshot"),
        overview: pathCount(requests, "/api/v1/dashboard/overview"),
      };
    })
    .toEqual({ cards: 1, fleet: 1, overview: 0 });

  const catchUpRequests = await trackedRequests(page);
  const cardsUrl = catchUpRequests
    .map((request) => new URL(request.url, "http://localhost"))
    .find((url) => url.pathname === "/api/v1/monitoring/cards");
  expect(cardsUrl?.searchParams.get("include_history")).toBe("false");
});

test("a rejected job received while hidden catches up through Jobs history only", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name.includes("mobile"),
    "visibility is viewport independent",
  );
  await installVisibilityControl(page, false);
  await installConsoleApiMock(page, { storedAuthSession: true });
  await page.goto("/");
  await waitForConsoleShell(page);
  await openConsoleSubpage(page, "Jobs", "history");
  // The list is read again once the newest jobs are there. Let that be over.
  const searches = () => requestCount(page, "POST", /\/jobs\/search$/);
  await expect(async () => {
    const before = await searches();
    expect(before).toBeGreaterThan(0);
    await page.waitForTimeout(400);
    expect(await searches()).toBe(before);
  }).toPass();

  const rejectedJobId = "50000000-0000-4000-8000-000000000001";
  await page.evaluate((jobId) => {
    const originalFetch = window.fetch.bind(window);
    const record = {
      actor_id: null,
      command_type: "shell_argv",
      completed_at: "2026-06-02T10:01:00Z",
      created_at: "2026-06-02T10:01:00Z",
      id: jobId,
      max_timeout_secs: 60,
      payload_hash: "f".repeat(64),
      privileged: false,
      source_schedule_id: null,
      status: "rejected",
      target_count: 1,
    };
    const state = { itemGets: 0, listGets: 0, searches: 0 };
    Object.defineProperty(window, "__vpsmanHiddenRejectedJob", {
      configurable: true,
      value: state,
    });
    window.fetch = async (input, init) => {
      const request = input instanceof Request ? input : null;
      const url = new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
        window.location.href,
      );
      const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
      if (method === "GET" && url.pathname === "/api/v1/jobs") {
        state.listGets += 1;
        return new Response(JSON.stringify([record]), {
          headers: { "Content-Type": "application/json" },
          status: 200,
        });
      }
      if (url.pathname === "/api/v1/jobs/search" && method === "POST") {
        state.searches += 1;
        return new Response(
          JSON.stringify({ next_cursor: null, rows: [record], total: 1 }),
          { headers: { "Content-Type": "application/json" }, status: 200 },
        );
      }
      if (method === "GET" && /^\/api\/v1\/jobs\/[^/]+$/.test(url.pathname)) {
        state.itemGets += 1;
      }
      return originalFetch(input, init);
    };
  }, rejectedJobId);

  await setDocumentHidden(page, true);
  await page.evaluate((jobId) => {
    const socket = (
      window as typeof window & { __vpsmanTestWebSockets: EventTarget[] }
    ).__vpsmanTestWebSockets.at(-1);
    socket?.dispatchEvent(
      new MessageEvent("message", {
        data: JSON.stringify({
          job_id: jobId,
          status: "rejected",
          type: "job_rejected",
        }),
      }),
    );
  }, rejectedJobId);
  await page.waitForTimeout(100);
  expect(
    await page.evaluate(
      () =>
        (
          window as typeof window & {
            __vpsmanHiddenRejectedJob: {
              itemGets: number;
              listGets: number;
              searches: number;
            };
          }
        ).__vpsmanHiddenRejectedJob,
    ),
  ).toEqual({ itemGets: 0, listGets: 0, searches: 0 });

  await setDocumentHidden(page, false);
  await expect(
    page.locator(`.gridBody [data-row-id="${rejectedJobId}"]`),
  ).toBeVisible();
  const requestState = await page.evaluate(
    () =>
      (
        window as typeof window & {
          __vpsmanHiddenRejectedJob: {
              itemGets: number;
              listGets: number;
              searches: number;
            };
        }
      ).__vpsmanHiddenRejectedJob,
  );
  expect(requestState.listGets).toBeGreaterThan(0);
  expect(requestState.listGets).toBeLessThanOrEqual(2);
  expect(requestState.searches).toBeGreaterThan(0);
  expect(requestState.itemGets).toBe(0);
});

test("hide and show during a held Home bootstrap waits for Home before one catch-up", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name.includes("mobile"),
    "visibility is viewport independent",
  );
  await installVisibilityControl(page, false);
  await installConsoleApiMock(page, {
    holdInitialHomeSnapshot: true,
    storedAuthSession: true,
  });
  await page.goto("/");
  await waitForConsoleShell(page);
  await expect
    .poll(async () =>
      pathCount(await trackedRequests(page), "/api/v1/home/snapshot"),
    )
    .toBe(1);

  await setDocumentHidden(page, true);
  await setDocumentHidden(page, false);
  await page.waitForTimeout(100);
  let requests = await trackedRequests(page);
  expect(pathCount(requests, "/api/v1/fleet/snapshot")).toBe(0);
  expect(pathCount(requests, "/api/v1/dashboard/overview")).toBe(0);
  expect(pathCount(requests, "/api/v1/monitoring/cards")).toBe(0);

  await page.evaluate(() => {
    (
      window as typeof window & { __vpsmanReleaseHomeSnapshot: () => void }
    ).__vpsmanReleaseHomeSnapshot();
  });
  await expect
    .poll(async () => {
      const current = await trackedRequests(page);
      return {
        cards: pathCount(current, "/api/v1/monitoring/cards"),
        fleet: pathCount(current, "/api/v1/fleet/snapshot"),
        overview: pathCount(current, "/api/v1/dashboard/overview"),
      };
    })
    .toEqual({ cards: 1, fleet: 1, overview: 0 });
  requests = await trackedRequests(page);
  expect(pathCount(requests, "/api/v1/fleet/snapshot")).toBe(1);
  // Home shows nothing from the overview, so it does not read it.
  expect(pathCount(requests, "/api/v1/dashboard/overview")).toBe(0);
  const cards = requests
    .map((request) => new URL(request.url, "http://localhost"))
    .filter((url) => url.pathname === "/api/v1/monitoring/cards");
  expect(cards).toHaveLength(1);
  expect(cards[0]?.searchParams.get("include_history")).toBe("false");
});

test("an agent event during a held full snapshot schedules one trailing full refresh", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name.includes("mobile"),
    "coalescing is viewport independent",
  );
  await installConsoleApiMock(page, {
    holdInitialFleetSnapshots: true,
    storedAuthSession: true,
  });
  await page.goto("/");
  await waitForConsoleShell(page);
  await expect
    .poll(async () =>
      pathCount(await trackedRequests(page), "/api/v1/home/snapshot"),
    )
    .toBe(1);
  await clearTrackedRequests(page);

  const dispatchAgentUpdates = async (count: number) => {
    await page.evaluate((eventCount) => {
      const socket = (
        window as typeof window & { __vpsmanTestWebSockets: EventTarget[] }
      ).__vpsmanTestWebSockets.at(-1);
      for (let index = 0; index < eventCount; index += 1) {
        socket?.dispatchEvent(
          new MessageEvent("message", {
            data: JSON.stringify({ type: "agent_updated" }),
          }),
        );
      }
    }, count);
  };

  await dispatchAgentUpdates(1);
  await expect
    .poll(async () => fullSnapshotCount(await trackedRequests(page)))
    .toBe(1);
  await dispatchAgentUpdates(100);
  await page.waitForTimeout(850);
  expect(fullSnapshotCount(await trackedRequests(page))).toBe(1);
  await page.evaluate(() => {
    (
      window as typeof window & { __vpsmanReleaseFleetSnapshots: () => void }
    ).__vpsmanReleaseFleetSnapshots();
  });
  await expect
    .poll(async () => fullSnapshotCount(await trackedRequests(page)))
    .toBe(2);
  await page.waitForTimeout(100);
  expect(fullSnapshotCount(await trackedRequests(page))).toBe(2);
});

test("an event reads only what it can have changed, and settings stay as they were read", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name.includes("mobile"),
    "what is read is viewport independent",
  );
  await installConsoleApiMock(page, { storedAuthSession: true });
  await page.goto("/#/config/traffic");
  await waitForConsoleShell(page);
  await expect.poll(() => snapshotReads(page)).toEqual([[]]);

  await happens(page, SERVER_CONNECTED);
  await expect.poll(() => snapshotReads(page)).toEqual([SETTINGS]);
  await happens(page, JOB_FINISHED);
  await expect
    .poll(() => snapshotReads(page))
    .toEqual([[...SETTINGS, ...MEASUREMENTS]]);
  // One read answers both, so it has to know what both can have changed.
  await happens(page, JOB_FINISHED, SERVER_CONNECTED);
  await expect.poll(() => snapshotReads(page)).toEqual([SETTINGS]);
  await happens(page, JOB_FINISHED, FLEET_CHANGED, SERVER_CONNECTED);
  await expect.poll(() => snapshotReads(page)).toEqual([[]]);

  // What was not read again is neither lost nor reported as missing.
  await happens(page, JOB_FINISHED);
  await expect.poll(async () => (await snapshotReads(page)).length).toBe(1);
  await page.evaluate(() => (window.location.hash = "#/alerts/rules"));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Alerts/);
  await page.evaluate(() => (window.location.hash = "#/config/traffic"));
  await expect(page.getByRole("main")).toContainText("3.0 TB");
  await expect(page.getByText("You see the last known state")).toHaveCount(0);
  await expect(page.getByText("Cannot load")).toHaveCount(0);
});

test("the next event asks again for what could not be read", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name.includes("mobile"),
    "what is read is viewport independent",
  );
  await installConsoleApiMock(page, { storedAuthSession: true });
  await page.goto("/#/servers");
  await waitForConsoleShell(page);
  await expect.poll(() => snapshotReads(page)).toEqual([[]]);
  /** The next snapshot fails: as a whole, or only this source of it. */
  const failNext = (source: string | null) =>
    page.evaluate((name) => {
      const before = window.fetch;
      window.fetch = async (input, init) => {
        const answer = await before(input, init);
        const url = input instanceof Request ? input.url : String(input);
        if (!url.includes("/api/v1/fleet/snapshot?mode=full")) return answer;
        window.fetch = before;
        if (name === null) {
          return Response.json({ error: "database_busy" }, { status: 503 });
        }
        const snapshot = await answer.json();
        snapshot[name] = { data: null, error: "Database busy" };
        return Response.json(snapshot);
      };
    }, source);
  const warning = page
    .getByRole("main")
    .getByText("You see the last known state");

  // The settings are not known to be current then, whoever reports next.
  for (const failed of [null, "webhook_rules"]) {
    await failNext(failed);
    await happens(page, FLEET_CHANGED);
    await expect(warning.first()).toBeVisible();
    await happens(page, SERVER_CONNECTED);
    await expect.poll(() => snapshotReads(page)).toEqual([[]]);
    await expect(warning).toHaveCount(0);
    await happens(page, SERVER_CONNECTED);
    await expect.poll(() => snapshotReads(page)).toEqual([SETTINGS]);
  }
  // Nor are the measurements after a read that was to bring them.
  await failNext(null);
  await happens(page, SERVER_CONNECTED);
  await expect(warning.first()).toBeVisible();
  await happens(page, JOB_FINISHED);
  await expect.poll(() => snapshotReads(page)).toEqual([SETTINGS]);
  await expect(warning).toHaveCount(0);
  await happens(page, JOB_FINISHED);
  await expect
    .poll(() => snapshotReads(page))
    .toEqual([[...SETTINGS, ...MEASUREMENTS]]);
});

test("a WS burst during one live request schedules exactly one trailing refresh", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name.includes("mobile"),
    "coalescing is viewport independent",
  );
  await installConsoleApiMock(page, {
    holdInitialFleetSnapshots: true,
    storedAuthSession: true,
  });
  await page.goto("/");
  await waitForConsoleShell(page);
  await expect
    .poll(async () =>
      pathCount(await trackedRequests(page), "/api/v1/home/snapshot"),
    )
    .toBe(1);
  await clearTrackedRequests(page);

  await page.evaluate(() => {
    const socket = (
      window as typeof window & { __vpsmanTestWebSockets: EventTarget[] }
    ).__vpsmanTestWebSockets.at(-1);
    socket?.dispatchEvent(
      new MessageEvent("message", {
        data: JSON.stringify({ type: "fleet_telemetry_invalidated" }),
      }),
    );
  });
  await expect
    .poll(async () => liveSnapshotCount(await trackedRequests(page)))
    .toBe(1);

  await page.evaluate(() => {
    const socket = (
      window as typeof window & { __vpsmanTestWebSockets: EventTarget[] }
    ).__vpsmanTestWebSockets.at(-1);
    for (let index = 0; index < 100; index += 1) {
      socket?.dispatchEvent(
        new MessageEvent("message", {
          data: JSON.stringify({ type: "fleet_telemetry_invalidated" }),
        }),
      );
    }
    (
      window as typeof window & { __vpsmanReleaseFleetSnapshots: () => void }
    ).__vpsmanReleaseFleetSnapshots();
  });

  await expect
    .poll(async () => liveSnapshotCount(await trackedRequests(page)))
    .toBe(2);
  await page.waitForTimeout(100);
  expect(liveSnapshotCount(await trackedRequests(page))).toBe(2);
});

for (const first of ["page", "snapshot"] as const) {
  test(`Home remembers a tab switch before its display loads, with the ${first} arriving first`, async ({
    page,
  }) => {
    let navigations = 0;
    page.on("request", (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame())
        navigations++;
    });
    await page.clock.install();
    await installVisibilityControl(page, false);
    await installConsoleApiMock(page, {
      holdInitialHomeSnapshot: true,
      storedAuthSession: true,
    });
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let waiting = false;
    await page.route(
      (url) => /\/HomePage(?:-[^/]+)?[.](?:tsx|js)$/.test(url.pathname),
      async (route) => {
        waiting = true;
        await held;
        await route.continue();
      },
    );
    const reads = async (path: string) =>
      pathCount(await trackedRequests(page), "/api/v1/" + path);
    const deliver = () =>
      page.evaluate(() =>
        (
          window as typeof window & { __vpsmanReleaseHomeSnapshot: () => void }
        ).__vpsmanReleaseHomeSnapshot(),
      );
    try {
      await page.goto("/");
      await waitForConsoleShell(page);
      await expect.poll(() => waiting).toBe(true);
      await expect.poll(() => reads("home/snapshot")).toBe(1);
      await setDocumentHidden(page, true);
      // The browser may suspend the download while another tab is in use.
      // Stay away longer than the page timeout without spending a retry.
      await page.clock.runFor(20_000);
      expect(navigations).toBe(1);
      await setDocumentHidden(page, false);
      if (first === "snapshot") {
        await deliver();
        await expect.poll(() => reads("fleet/snapshot")).toBe(1);
      }
      expect(await reads("monitoring/cards")).toBe(0);
    } finally {
      release();
    }
    if (first === "page") {
      await expect(
        page.getByRole("status", { name: "Loading your servers" }),
      ).toBeVisible();
      expect(await reads("monitoring/cards")).toBe(0);
      await deliver();
    }
    await expect(page.locator(".home")).toBeVisible();
    await expect.poll(() => reads("monitoring/cards")).toBe(1);
    await expect.poll(() => reads("fleet/snapshot")).toBe(1);
    expect(await reads("home/snapshot")).toBe(1);
    expect(await reads("dashboard/overview")).toBe(0);
    expect(navigations).toBe(1);
  });
}

test("a stalled page keeps one foreground deadline across two tab switches", async ({
  page,
}) => {
  await page.clock.install();
  await installVisibilityControl(page, false);
  await installConsoleApiMock(page, { storedAuthSession: true });
  await page.goto("/");
  await expect(page.locator(".home")).toBeVisible();
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);

  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let waiting = false;
  await page.route(
    (url) => /\/BackupsPages(?:-[^/]+)?[.](?:tsx|js)$/.test(url.pathname),
    async (route) => {
      waiting = true;
      await held;
      await route.continue();
    },
  );
  try {
    await page.evaluate(() => {
      location.hash = "#/backups";
    });
    await expect.poll(() => waiting).toBe(true);
    const error = page
      .getByRole("alert")
      .filter({ hasText: "This page could not be loaded" });
    // Spend ten of the fifteen seconds looking at the page. Neither absence
    // should count toward that time or give a stalled page a new deadline.
    for (let pause = 0; pause < 2; pause++) {
      await page.clock.runFor(5_000);
      await setDocumentHidden(page, true);
      await page.clock.runFor(20_000);
      await expect(error).toHaveCount(0);
      await setDocumentHidden(page, false);
    }
    await page.clock.runFor(4_000);
    await expect(error).toHaveCount(0);
    await page.clock.runFor(1_000);
    await expect(
      error.getByRole("button", { name: "Reload the console" }),
    ).toBeVisible();
  } finally {
    release();
  }
});
