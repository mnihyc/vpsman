import { expect, test, type Page } from "@playwright/test";
import { answerWith, answeredBodies, holdRequests } from "./support/runHelpers";
import { agents, installConsoleApiMock } from "./support/consoleLayoutFixtures";
import {
  openConsoleSubpage,
  waitForConsoleShell,
} from "./support/consoleNavigation";
import { pageProblems } from "./support/pageChecks";
import { measuredCard } from "./support/serverFixtures";

type MockOptions = NonNullable<Parameters<typeof installConsoleApiMock>[1]>;

async function openHome(page: Page, options: MockOptions = {}) {
  await installConsoleApiMock(page, { storedAuthSession: true, ...options });
  await page.goto("/#/home");
  await waitForConsoleShell(page);
}

function block(page: Page, name: string) {
  return page.getByRole("region", { exact: true, name });
}

/** The servers of the board, below the numbers of the fleet. */
function cells(page: Page) {
  return block(page, "Fleet").getByRole("group", {
    exact: true,
    name: "Servers",
  });
}

/** Paths of the GET requests since the page loaded or the log was cleared. */
function requested(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    (
      (
        window as typeof window & {
          __vpsmanFetchRequests?: Array<{ method: string; url: string }>;
        }
      ).__vpsmanFetchRequests ?? []
    )
      .filter((request) => request.method === "GET")
      .map((request) => new URL(request.url, window.location.href).pathname),
  );
}

test("the board shows every server with its worst problem and opens it", async ({
  page,
}) => {
  await openHome(page);
  const board = cells(page);
  await expect(board.getByRole("link")).toHaveCount(3);
  await expect(
    board.getByRole("link", { name: /^backup-nyc-03.*: Not responding$/ }),
  ).toBeVisible();
  await board
    .getByRole("link", {
      name: /^core-fra-02.*Tunnel adapter status failed/,
    })
    .click();
  await expect(page).toHaveURL(/#\/server\/agent-fra-02$/);
});

test("the numbers of the fleet lead to the servers behind them", async ({
  page,
}) => {
  await openHome(page);
  const fleet = block(page, "Fleet");
  for (const text of ["Locations", "Speed now", "Traffic this period"]) {
    await expect(fleet).toContainText(text);
  }
  const waiting = fleet.getByRole("link", { name: /^\d Needs? attention$/ });
  const count = Number.parseInt(await waiting.innerText(), 10);
  expect(count).toBeGreaterThan(0);
  await waiting.click();
  await expect(page).toHaveURL(/\?state=attention#\/servers$/);
  await expect(
    page
      .getByRole("group", { name: "Servers data grid" })
      .locator("[data-row-id]"),
  ).toHaveCount(count);
  await page.goBack();
  await fleet.getByRole("link", { name: "3 Servers" }).click();
  await expect(page).toHaveURL(/\/#\/servers$/);
});

test("the board can be colored by load and grouped, and remembers it", async ({
  page,
}) => {
  await openHome(page);
  const board = block(page, "Fleet");
  await expect(board.getByRole("group", { name: "US" })).toBeVisible();
  await board.getByLabel("Group the board").selectOption("By state");
  await expect(
    board.getByRole("group", { name: "Not responding" }).getByRole("link"),
  ).toHaveCount(1);
  await board.getByLabel("Color the board by").selectOption("Memory");
  await expect(board).toContainText("100%");
  await page.reload();
  await waitForConsoleShell(page);
  await expect(board.getByLabel("Group the board")).toHaveValue("state");
  await expect(board.getByLabel("Color the board by")).toHaveValue("memory");
});

test("attention names the reason and leads to it", async ({ page }) => {
  await openHome(page);
  const first = block(page, "Needs attention").getByRole("link").first();
  await expect(first).toContainText("core-fra-02");
  await expect(first).toContainText("Tunnel adapter status failed");
  await first.click();
  await expect(page).toHaveURL(/#\/server\/agent-fra-02\/activity$/);
});

test("a failing ping leads to the ping charts", async ({ page }) => {
  const [server] = agents;
  const now = new Date().toISOString();
  await openHome(page, {
    monitoringCardsOverride: [
      {
        ...measuredCard(server, now),
        primary_ping: {
          checked_at: now,
          enabled: true,
          generation: 1,
          latency_avg_ms: null,
          loss_ratio: 1,
          reason: null,
          state: "down",
          status: null,
          target_id: "ping-1",
          target_name: "hkg-1",
        },
      },
    ],
  });
  const line = block(page, "Needs attention")
    .getByRole("link")
    .filter({ hasText: "Ping fails" });
  await expect(line).toHaveAttribute(
    "href",
    new RegExp(`\\?show=ping#/server/${server.id}/metrics$`),
  );
  await line.click();
  await expect(page).toHaveURL(/show=ping#\/server\/.*\/metrics$/);
});

test("muted and acknowledged alerts do not ask for attention", async ({
  isMobile,
  page,
}) => {
  await openHome(page, { alertStateCoverage: true });
  const attention = block(page, "Needs attention");
  await expect(attention).toContainText("Escalated daily alert");
  await expect(page.locator(".home")).not.toContainText("Muted daily alert");
  await expect(page.locator(".home")).not.toContainText(
    "Acknowledged daily alert",
  );
  await expect(
    page
      .getByRole("navigation", { name: isMobile ? "Shortcuts" : "Main" })
      .getByRole("img", { name: "2 open, 1 critical" }),
  ).toBeVisible();
});

test("a server with several alerts about one problem is listed once", async ({
  page,
}) => {
  await openHome(page, { alertDomainDuplicateCoverage: true });
  const lines = block(page, "Needs attention").locator("strong");
  await expect(lines.first()).toBeVisible();
  const names = await lines.allInnerTexts();
  expect(new Set(names).size).toBe(names.length);
  await expect(page.locator(".home")).not.toContainText(
    /fixture-(backup|update)/,
  );
});

test("choosing servers narrows Home including jobs and keeps the board reachable", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "servers are chosen from the menu on a phone");
  await openHome(page, {
    operatorRoleOverride: "viewer",
    // Alerts may tell about backups, so they need both.
    operatorScopesOverride: ["fleet:read", "backups:read"],
  });
  const board = block(page, "Fleet");
  await board.getByRole("link", { name: /core-fra/ }).focus();
  // Job status is fleet metadata, including for a reader without output access.
  const job = await page.evaluate(
    async () => (await (await fetch("/api/v1/jobs")).json())[0],
  );
  const search = { method: "POST", path: /jobs\/search$/ };
  await answerWith(page, search, {
    status: 200,
    body: {
      rows: [{ ...job, command_type: "package_update_batch", target_count: 7 }],
    },
  });
  await page.getByRole("button", { name: /^Showing All servers/ }).click();
  const chooser = page.getByRole("combobox", { name: "Servers to show" });
  await chooser.fill("sfo");
  await expect(cells(page).getByRole("link")).toHaveCount(1);
  await expect(block(page, "Needs attention").getByRole("link")).toHaveCount(1);
  await expect(block(page, "Fleet")).toContainText("1Servers");
  await expect(block(page, "Fleet")).toContainText("1Needs attention");
  const jobs = block(page, "Jobs on selected servers");
  await expect(jobs).toContainText("Install OS updates");
  await expect(jobs).toContainText("7 servers total");
  await expect(board.locator("a[tabindex='0']")).toHaveCount(1);
  expect(await answeredBodies(page)).toMatchObject([
    { target_client_ids: ["agent-sfo-01"] },
  ]);
  await expect(block(page, "Next scheduled runs")).toHaveCount(0);

  const release = await holdRequests(page, search);
  await chooser.fill("fra");
  await expect(jobs).toContainText("Loading");
  await expect(jobs).not.toContainText("Install OS updates");
  await chooser.fill("nobody-matches-this");
  const noMatches = page.getByText(
    "No server matches the filter in the sidebar",
  );
  await expect(noMatches).toBeVisible();
  await release();
  await expect(jobs).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page
    .getByRole("main")
    .getByRole("button", { name: "Show all servers" })
    .click();
  await expect(cells(page).getByRole("link")).toHaveCount(3);
});

test("a job in stages that waits for somebody does not look as if it ran", async ({
  isMobile,
  page,
}) => {
  await openHome(page);
  const jobs = block(page, "Jobs");
  await expect(jobs.getByText("Waiting for you")).toBeVisible();
  await expect(jobs.getByText("Running")).toHaveCount(0);
  if (isMobile) return;
  // The same for the jobs of some servers only.
  await page.getByRole("button", { name: /^Showing All servers/ }).click();
  await page.getByRole("combobox", { name: "Servers to show" }).fill("sfo");
  await expect(
    block(page, "Jobs on selected servers").getByText("Waiting for you"),
  ).toBeVisible();
});

test("a failed selection never falls back to unrelated jobs and can be retried", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the selector is in a separate phone menu");
  await openHome(page);
  // Home itself has asked which stages wait by then.
  await expect(block(page, "Jobs").getByText("Waiting for you")).toBeVisible();
  const search = { method: "POST", path: /jobs\/search$/ };
  await answerWith(page, search, {
    status: 403,
    body: { error: "permission_denied" },
  });
  await page.getByRole("button", { name: /^Showing All servers/ }).click();
  await page.getByRole("combobox", { name: "Servers to show" }).fill("fra");
  await page.keyboard.press("Escape");
  const jobs = block(page, "Jobs on selected servers");
  await expect(jobs).toContainText("Could not load these jobs");
  await expect(jobs.locator(".listRow")).toHaveCount(0);
  await answerWith(page, search, { status: 200, body: { rows: [] } });
  await jobs.getByRole("button", { name: "Try again" }).click();
  await expect(jobs).toContainText("No jobs on these servers yet");
  await expect(jobs).not.toContainText("Could not load");
  await jobs.getByRole("link", { name: "Matching jobs" }).click();
  await expect(page).toHaveURL(/#\/jobs/);
  expect(await answeredBodies(page)).toMatchObject([
    { target_client_ids: ["agent-fra-02"] },
    { target_client_ids: ["agent-fra-02"] },
  ]);
});

test("last measurements from offline servers do not lead a live ranking", async ({
  page,
}) => {
  await openHome(page, {
    agentListOverride: agents.map((agent) => ({ ...agent, status: "offline" })),
  });
  const busiest = block(page, "Busiest servers");
  await expect(busiest).toContainText("No servers online");
  await busiest.getByRole("button", { name: "Network" }).click();
  await expect(busiest.getByRole("link")).toHaveCount(0);
});

test("a connection still waiting for its first heartbeat is not a live reading", async ({
  page,
}) => {
  await openHome(page, {
    agentListOverride: agents.map((agent) => ({
      ...agent,
      last_seen_at: null,
    })),
  });
  await expect(block(page, "Busiest servers")).toContainText(
    "No servers online",
  );
});

test("the load ranking switches between CPU, memory and network", async ({
  page,
}) => {
  await openHome(page);
  const busiest = block(page, "Busiest servers");
  await expect(busiest.getByRole("link").first()).toContainText("%");
  await busiest.getByRole("button", { name: "Network" }).click();
  await expect(busiest.getByRole("link").first()).toContainText(/B\/s|bps/);
});

test("quota, renewals and the next runs are listed where they matter", async ({
  page,
}) => {
  await openHome(page);
  await expect(block(page, "Traffic near its limit")).toContainText("80.3%");
  await expect(block(page, "Renewals in the next 30 days")).toContainText(
    "1 due, 29.90 ¥",
  );
  await block(page, "Next scheduled runs")
    .getByRole("link", { name: /edge-health-hourly/ })
    .click();
  await expect(page).toHaveURL(/#\/automation\/schedule\/[^/]+$/);
});

test("the board reports the selected reading and the actual quota above the scale", async ({
  page,
}) => {
  await openHome(page, {
    trafficAccountingOverride: {
      cycle_percent: 100.1,
      total_bytes: 3_003_000_000_000,
    },
  });
  const board = block(page, "Fleet");
  await board.getByLabel("Color the board by").selectOption("Traffic quota");
  await expect(
    board.getByRole("link", { name: /edge-sfo.*Traffic >100%/ }),
  ).toBeVisible();
  await expect(block(page, "Traffic near its limit")).toContainText(">100%");
  await block(page, "Traffic near its limit")
    .getByRole("link", { name: /edge-sfo/ })
    .click();
  await expect(page).toHaveURL(/#\/config\/traffic\/agent-sfo-01$/);
  await expect(page.getByLabel("Traffic quota", { exact: true })).toBeVisible();
});

test("a quota waiting for a count is not called unset and renewal opens that plan", async ({
  page,
}) => {
  await openHome(page, {
    trafficAccountingOverride: {
      state: "incomplete",
      last_sample_at: null,
      cycle_percent: null,
    },
  });
  const traffic = block(page, "Traffic near its limit");
  await expect(traffic).toContainText("1 server with a quota but no count yet");
  await block(page, "Renewals in the next 30 days")
    .getByRole("link", { name: /edge-sfo/ })
    .click();
  await expect(page).toHaveURL(/#\/config\/traffic\/agent-sfo-01$/);
});

test("Home uses the worker's next start for overdue, deferred and retrying schedules", async ({
  page,
}) => {
  const hour = (offset: number) =>
    new Date(Date.now() + offset * 3_600_000).toISOString();
  const deferred = hour(3);
  await openHome(page, {
    schedulesOverride: [
      {
        id: "1",
        name: "Still waiting",
        next_run_at: hour(-5),
        deferred_until: deferred,
      },
      { id: "2", name: "Missed", next_run_at: hour(-2) },
      {
        id: "3",
        name: "Broken",
        operation_error: "schedule_operation_invalid",
      },
      { id: "4", name: "Paused", enabled: false },
      { id: "5", name: "Try again", next_run_at: hour(1), failure_count: 1 },
    ],
  });
  const runs = block(page, "Next scheduled runs");
  const links = runs.locator(".listRow");
  await expect(links).toHaveCount(3);
  await expect(links.nth(0)).toContainText("Overdue by 2 h");
  await expect(links.nth(1)).toContainText("Retry");
  await expect(links.nth(2).locator("time")).toHaveAttribute(
    "datetime",
    deferred,
  );
});

test("an alert trigger does not disappear behind an empty schedule message", async ({
  page,
}) => {
  await openHome(page, {
    schedulesOverride: [
      { trigger_kind: "event", event_argv_template: ["uptime"] },
    ],
  });
  await expect(block(page, "Next scheduled runs")).toContainText(
    "1 alert-triggered schedule",
  );
});

test("a layout with no visible sections can be restored in one step", async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      "vpsman.home",
      JSON.stringify({
        hidden: [
          "attention",
          "board",
          "jobs",
          "busiest",
          "traffic",
          "renewals",
        ],
        order: ["traffic", "board", "jobs"],
      }),
    ),
  );
  await openHome(page, {
    operatorRoleOverride: "viewer",
    operatorScopesOverride: ["fleet:read"],
  });
  await page.getByRole("button", { name: "Show available sections" }).click();
  await expect(page.locator(".homeBlock h2").first()).toHaveText(
    "Traffic near its limit",
  );
  await expect(block(page, "Next scheduled runs")).toHaveCount(0);
  await block(page, "Traffic near its limit")
    .getByRole("link", { name: /edge-sfo/ })
    .click();
  await expect(page).toHaveURL(/#\/server\/agent-sfo-01$/);
});

for (const scopes of [
  ["fleet:read", "jobs:write"],
  ["fleet:read", "jobs:read"],
]) {
  const may = scopes.includes("jobs:write");
  test(`an account that ${may ? "may" : "may not"} run jobs ${may ? "is" : "is not"} offered a command`, async ({
    page,
  }) => {
    await openHome(page, {
      operatorRoleOverride: "operator",
      operatorScopesOverride: scopes,
    });
    await expect(block(page, "Needs attention")).toBeVisible();
    await expect(page.getByRole("button", { name: "Run command" })).toHaveCount(
      may ? 1 : 0,
    );
  });
}

test("blocks can be hidden, moved and put back", async ({ page }) => {
  await openHome(page);
  const titles = () =>
    page
      .locator(".homeBlock h2")
      .allTextContents()
      .then((list) => list.slice(0, 3));
  await expect.poll(titles).toEqual(["Fleet", "Needs attention", "Jobs"]);

  await page.getByRole("button", { name: "Customize Home" }).click();
  await page.getByRole("checkbox", { name: "Fleet board" }).uncheck();
  await page.getByRole("button", { name: "Move Jobs up" }).click();
  await expect
    .poll(titles)
    .toEqual(["Jobs", "Needs attention", "Busiest servers"]);

  await page.reload();
  await waitForConsoleShell(page);
  await expect(block(page, "Jobs")).toBeVisible();
  expect((await titles())[0]).toBe("Jobs");
  await page.getByRole("button", { name: "Customize Home" }).click();
  await page.getByRole("button", { name: "Reset to default" }).click();
  await expect.poll(titles).toEqual(["Fleet", "Needs attention", "Jobs"]);
});

test("an admin without servers is led to adding the first one", async ({
  page,
}) => {
  await openHome(page, { agentListOverride: [] });
  await expect(page.locator(".home")).toHaveCount(0);
  await page.getByRole("button", { name: "Add your first server" }).click();
  await expect(page.getByRole("dialog", { name: "Add server" })).toBeVisible();
});

test("somebody who cannot add servers is told who can", async ({ page }) => {
  await openHome(page, {
    agentListOverride: [],
    operatorRoleOverride: "operator",
  });
  await expect(page.getByText(/Ask an admin to add one/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Add/ })).toHaveCount(0);
});

test("Home fits a laptop, a tablet and a phone", async ({ isMobile, page }) => {
  test.skip(isMobile, "this test sets the widths itself");
  await openHome(page);
  for (const width of [1440, 1024, 900, 390]) {
    await page.setViewportSize({ height: 900, width });
    await expect(cells(page).getByRole("link")).toHaveCount(3);
    expect(await pageProblems(page), `${width} px`).toEqual([]);
  }
});

test("a live update during startup keeps the metrics of the first answer", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the order of requests does not depend on the width");
  await openHome(page, { holdInitialHomeSnapshot: true });
  const snapshots = async () =>
    (await requested(page)).filter((path) => path === "/api/v1/home/snapshot")
      .length;
  await expect.poll(snapshots).toBe(1);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as typeof window & { __vpsmanTestWebSockets: EventTarget[] })
            .__vpsmanTestWebSockets.length,
      ),
    )
    .toBeGreaterThan(0);

  await page.evaluate(async () => {
    const [summary, agents] = await Promise.all(
      ["/api/v1/fleet/summary", "/api/v1/agents"].map((path) =>
        window.fetch(path).then((response) => response.json()),
      ),
    );
    agents[0] = { ...agents[0], display_name: "WS startup core" };
    (
      window as typeof window & { __vpsmanTestWebSockets: EventTarget[] }
    ).__vpsmanTestWebSockets
      .at(-1)
      ?.dispatchEvent(
        new MessageEvent("message", {
          data: JSON.stringify({
            agents,
            summary: { ...summary, running_jobs: 91 },
            type: "fleet_snapshot",
          }),
        }),
      );
  });
  const board = block(page, "Fleet");
  await expect(board).toContainText("WS startup core");

  await page.evaluate(() =>
    (
      window as typeof window & { __vpsmanReleaseHomeSnapshot?: () => void }
    ).__vpsmanReleaseHomeSnapshot?.(),
  );
  await expect(
    block(page, "Busiest servers").getByRole("link", {
      name: /WS startup core.*%/,
    }),
  ).toBeVisible();
  expect(await snapshots()).toBe(1);
  const paths = await requested(page);
  expect(paths).not.toContain("/api/v1/fleet/snapshot");
  expect(paths).not.toContain("/api/v1/monitoring/cards");
});

test("coming back to Home is one request", async ({ page }) => {
  await openHome(page);
  await openConsoleSubpage(page, "Network", "tunnel_plans");
  await page.evaluate(() => {
    (
      window as typeof window & { __vpsmanFetchRequests?: unknown[] }
    ).__vpsmanFetchRequests = [];
    window.location.hash = "#/home";
  });
  await expect(block(page, "Fleet")).toBeVisible();
  await expect
    .poll(
      async () =>
        (await requested(page)).filter(
          (path) => path === "/api/v1/home/snapshot",
        ).length,
    )
    .toBe(1);
  const own = [
    "/api/v1/audit",
    "/api/v1/backups",
    "/api/v1/jobs",
    "/api/v1/schedules",
    "/api/v1/system/dashboard",
  ];
  expect((await requested(page)).filter((path) => own.includes(path))).toEqual(
    [],
  );
});
