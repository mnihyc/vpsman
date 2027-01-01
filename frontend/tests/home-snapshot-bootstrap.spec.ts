import { expect, test, type Page } from "@playwright/test";
import { requestCount } from "./support/runHelpers";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import {
  openConsoleSubpage,
  waitForConsoleShell,
} from "./support/consoleNavigation";

test.skip(
  process.env.VPSMAN_FRONTEND_PRODUCTION_TEST !== "1",
  "the Home bootstrap request contract is verified against a production bundle",
);

test.beforeEach(({}, testInfo) => {
  test.skip(
    testInfo.project.name.includes("mobile"),
    "the bootstrap request contract is viewport independent",
  );
});

function boardServers(page: Page) {
  return page
    .getByRole("region", { exact: true, name: "Fleet" })
    .getByRole("group", { exact: true, name: "Servers" })
    .getByRole("link");
}

async function trackedGetPaths(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const trackedWindow = window as typeof window & {
      __vpsmanFetchRequests?: Array<{ method: string; url: string }>;
    };
    return (trackedWindow.__vpsmanFetchRequests ?? [])
      .filter((request) => request.method === "GET")
      .map((request) => new URL(request.url, window.location.href).pathname);
  });
}

async function clearTrackedRequests(page: Page): Promise<void> {
  await page.evaluate(() => {
    (
      window as typeof window & {
        __vpsmanFetchRequests?: Array<{ method: string; url: string }>;
      }
    ).__vpsmanFetchRequests = [];
  });
}

test("initial Home hydrates from one request and navigation loads owned data", async ({
  page,
}) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  await page.goto("/");
  await waitForConsoleShell(page);

  await expect(boardServers(page)).toHaveCount(3);
  await expect
    .poll(() => trackedGetPaths(page))
    .toEqual(["/api/v1/home/snapshot"]);
  await page.waitForTimeout(300);
  expect(await trackedGetPaths(page)).toEqual(["/api/v1/home/snapshot"]);
  expect(
    await page.evaluate(() => {
      const trackedWindow = window as typeof window & {
        __vpsmanFetchRequests?: Array<{ method: string; url: string }>;
      };
      const home = trackedWindow.__vpsmanFetchRequests?.find((request) =>
        request.url.includes("/api/v1/home/snapshot"),
      );
      return home
        ? Object.fromEntries(
            new URL(home.url, window.location.href).searchParams,
          )
        : null;
    }),
    // Lists and charts that no part of Home shows are not even read.
  ).toEqual({
    include_system_history: "false",
    omit: "audit,backup_artifacts,dashboard_overview,file_transfers,terminal_sessions",
  });

  await clearTrackedRequests(page);
  await openConsoleSubpage(page, "Jobs", "history");
  // Stage summaries travel with each page. The badge reads only the totals.
  await expect
    .poll(() => trackedGetPaths(page))
    .toEqual(
      expect.arrayContaining(["/api/v1/jobs", "/api/v1/jobs/search/fields"]),
    );
  await expect
    .poll(() => requestCount(page, "POST", /\/job-approvals\/counts$/))
    .toBe(1);
  await page.waitForTimeout(300);
  expect(await requestCount(page, "POST", /\/job-approvals\/search$/)).toBe(0);
  const others =
    /job-approvals|job-rollouts|agent-update-releases|command-templates|file-transfer|process-supervisor|server-jobs|terminal-sessions/;
  expect(
    (await trackedGetPaths(page)).filter((path) => others.test(path)),
  ).toEqual([]);

  await clearTrackedRequests(page);
  await openConsoleSubpage(page, "System", "overview");
  await expect
    .poll(
      async () =>
        (await trackedGetPaths(page)).filter(
          (path) => path === "/api/v1/system/dashboard",
        ).length,
    )
    .toBe(1);
});

test("one failed Home source stays local and is not read on its own", async ({
  page,
}) => {
  await installConsoleApiMock(page, {
    homeSnapshotSourceFailure: "monitoring_cards",
    storedAuthSession: true,
  });
  await page.goto("/");
  await waitForConsoleShell(page);

  // Prices and quotas are missing then; servers and their state are not.
  await expect(boardServers(page)).toHaveCount(3);
  await expect(
    page.getByRole("region", { name: "Needs attention" }),
  ).toContainText("core-fra-02");
  await expect
    .poll(() => trackedGetPaths(page))
    .toEqual(["/api/v1/home/snapshot"]);
});
