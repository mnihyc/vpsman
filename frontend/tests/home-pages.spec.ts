import { expect, test, type Page } from "@playwright/test";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import {
  openConsoleSubpage,
  waitForConsoleShell,
} from "./support/consoleNavigation";
import { pageProblems } from "./support/pageChecks";

type MockOptions = NonNullable<Parameters<typeof installConsoleApiMock>[1]>;

async function openHome(page: Page, options: MockOptions = {}) {
  await installConsoleApiMock(page, { storedAuthSession: true, ...options });
  await page.goto("/#/home");
  await waitForConsoleShell(page);
}

function block(page: Page, name: string) {
  return page.getByRole("region", { exact: true, name });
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
  const board = block(page, "Fleet");
  await expect(board.getByRole("link")).toHaveCount(3);
  await expect(
    board.getByRole("link", { name: /^backup-nyc-03.*: Not responding$/ }),
  ).toBeVisible();
  await board.getByRole("link", {
      name: /^core-fra-02.*Tunnel adapter status failed/,
    }).click();
  await expect(page).toHaveURL(/#\/server\/agent-fra-02$/);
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
  await expect(page.locator(".home")).not.toContainText(/fixture-(backup|update)/);
});

test("choosing servers narrows Home and says what it cannot narrow", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "servers are chosen from the menu on a phone");
  await openHome(page);
  await page.getByRole("button", { name: /^Showing All servers/ }).click();
  await page.getByRole("combobox", { name: "Servers to show" }).fill("sfo");
  await expect(block(page, "Fleet").getByRole("link")).toHaveCount(1);
  await expect(
    block(page, "Needs attention").getByRole("link"),
  ).toHaveCount(1);
  await expect(page.locator(".pageSummary")).toHaveText(
    "1 server, 1 needs attention",
  );
  await expect(block(page, "Jobs on all servers")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Show all servers" }).click();
  await expect(block(page, "Fleet").getByRole("link")).toHaveCount(3);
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
  await expect(block(page, "Traffic near its limit")).toContainText("80%");
  await expect(block(page, "Renewals in the next 30 days")).toContainText(
    "1 due, 29.90 ¥",
  );
  await block(page, "Next scheduled runs")
    .getByRole("link", { name: /edge-health-hourly/ })
    .click();
  await expect(page).toHaveURL(/#\/automation\/schedule\/[^/]+$/);
});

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
  await expect.poll(titles).toEqual([
    "Jobs",
    "Needs attention",
    "Busiest servers",
  ]);

  await page.reload();
  await waitForConsoleShell(page);
  await expect(block(page, "Jobs")).toBeVisible();
  expect((await titles())[0]).toBe("Jobs");
  await page.getByRole("button", { name: "Customize Home" }).click();
  await page.getByRole("button", { name: "Reset to default" }).click();
  await expect
    .poll(titles)
    .toEqual(["Fleet", "Needs attention", "Jobs"]);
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
  await openHome(page, { agentListOverride: [], operatorRoleOverride: "operator" });
  await expect(page.getByText(/Ask an admin to add one/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Add/ })).toHaveCount(0);
});

test("Home fits a laptop, a tablet and a phone", async ({ isMobile, page }) => {
  test.skip(isMobile, "this test sets the widths itself");
  await openHome(page);
  for (const width of [1440, 1024, 900, 390]) {
    await page.setViewportSize({ height: 900, width });
    await expect(block(page, "Fleet").getByRole("link")).toHaveCount(3);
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
          (
            window as typeof window & { __vpsmanTestWebSockets: EventTarget[] }
          ).__vpsmanTestWebSockets.length,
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
    .poll(async () =>
      (await requested(page)).filter((path) => path === "/api/v1/home/snapshot")
        .length,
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
