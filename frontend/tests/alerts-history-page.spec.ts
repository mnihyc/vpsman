import { expect, test, type Page } from "@playwright/test";
import {
  button,
  dialog,
  list,
  row,
  search,
  searchFor,
  shownRows,
} from "./support/alertHelpers";
import { goTo, openConsole, sent } from "./support/serverHelpers";

/** Past alerts: how they ended, and how older ones are found. */

const HISTORY = "Alert history";

/** What was asked for each time, without the parts that never change. */
async function asked(page: Page) {
  const queries = await sent(page, "alertPages");
  return queries
    .filter((query) => query.view === "history")
    .map((query) => {
      expect(query).toMatchObject({ include_muted: true, limit: 200 });
      return query;
    });
}

test("past alerts say how they ended and how long they lasted", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/history");
  await expect(
    row(page, HISTORY, "fleet-alert-network-recovered"),
  ).toContainText(/10 min.*Back to normal/s);
  await expect(
    row(page, HISTORY, "fleet-alert-backup-operator-resolved"),
  ).toContainText(
    "Closed by hand Failure reviewed; a replacement backup completed.",
  );
  // Newest first, and what is still open is part of it.
  const ids = await shownRows(page, HISTORY);
  expect(ids).toHaveLength(13);
  expect(ids[0]).toBe("policy-alert:policy-alert-fixture-01");
  await expect(
    row(page, HISTORY, "fleet-alert-agent-agent-nyc-03-stale"),
  ).toContainText("Still open");

  await searchFor(page, HISTORY, "replacement backup");
  await expect
    .poll(() => shownRows(page, HISTORY))
    .toEqual(["fleet-alert-backup-operator-resolved"]);
  await row(page, HISTORY, "fleet-alert-backup-operator-resolved")
    .getByRole("link")
    .first()
    .click();
  const sheet = dialog(page, "Backup incident resolved");
  await expect(sheet).toContainText("Closed by you");
  await expect(sheet).toContainText(
    "Failure reviewed; a replacement backup completed.",
  );
  await expect(button(sheet, "Acknowledge")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(search(page, HISTORY)).toHaveValue("replacement backup");
});

test("a period and a filter ask for exactly that part", async ({ page }) => {
  await openConsole(page, "#/alerts/history");
  await expect(
    row(page, HISTORY, "fleet-alert-network-recovered"),
  ).toBeVisible();
  // The newest ones come with the other data.
  expect(await asked(page)).toEqual([]);

  const now = Math.floor(Date.now() / 1000);
  await list(page, HISTORY).getByLabel("Period").selectOption("30d");
  await expect.poll(async () => (await asked(page)).length).toBe(1);
  const [{ start_unix: start }] = await asked(page);
  expect(Math.abs(Number(start) - (now - 30 * 86_400))).toBeLessThan(120);

  await button(page, "Filter").click();
  await dialog(page, "Filter alerts")
    .getByLabel("Kind")
    .selectOption("network");
  await expect.poll(async () => (await asked(page)).length).toBe(2);
  expect((await asked(page))[1]).toMatchObject({ category: "network" });
});

test("a full page is not the whole history", async ({ page }) => {
  await openConsole(page, "#/alerts/history", {
    fleetAlertHistorySaturated: true,
  });
  await expect(list(page, HISTORY)).toContainText("Newest 200 alerts");
  await button(list(page, HISTORY), "Load older").click();
  await expect.poll(async () => (await asked(page)).length).toBe(2);
  await expect(list(page, HISTORY)).toContainText("Newest 400 alerts");
  await button(list(page, HISTORY), "Load older").click();
  await expect(button(list(page, HISTORY), "Load older")).toHaveCount(0);
  const pages = await asked(page);
  expect(pages.map((page) => page.cursor)).toEqual([
    null,
    "fleet-alert-history-199",
    "fleet-alert-history-399",
  ]);
  await searchFor(page, HISTORY, "Simultaneous alert 402");
  await expect(row(page, HISTORY, "fleet-alert-history-402")).toBeVisible();

  // How much history there is says nothing about what is wrong now.
  await goTo(page, "#/alerts");
  await expect(page.locator(".pageHeadTop")).toContainText(
    "3 need attention, 1 critical",
  );
});

test("a selected server is found behind two full pages from other servers", async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      "vpsman.fleetViews",
      JSON.stringify({ query: "id:agent-nyc-03" }),
    ),
  );
  await openConsole(page, "#/alerts/history", {
    fleetAlertHistorySaturated: true,
  });
  await expect(row(page, HISTORY, "fleet-alert-history-402")).toBeVisible();
  expect((await asked(page)).at(-1)?.client_ids).toEqual(["agent-nyc-03"]);
  await expect(button(list(page, HISTORY), "Load older")).toHaveCount(0);
});

test("a history that cannot be loaded is not an empty one", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/history", {
    fleetAlertSourceFailure: "history",
  });
  const notice = page.locator(".pageNotice");
  await expect(notice).toContainText("History could not be loaded");
  await expect(page.locator(".main")).not.toContainText(
    "No alerts in this period",
  );
  const reads = (await sent(page, "fleetSnapshotReads")).length;
  await button(notice, "Try again").click();
  await expect
    .poll(async () => (await sent(page, "fleetSnapshotReads")).length)
    .toBeGreaterThan(reads);

  // What is wrong now is not affected.
  await goTo(page, "#/alerts/acknowledged");
  await expect(
    row(page, "Current alerts", "fleet-alert-backup-agent-sfo-01"),
  ).toBeVisible();
  await expect(page.locator(".pageNotice")).toHaveCount(0);
});
