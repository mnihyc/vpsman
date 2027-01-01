import { expect, test, type Page } from "@playwright/test";
import { routeForPage, routeHash, SECTIONS } from "../src/console/routes";
import { plan, scheduleOf } from "./support/backupFixtures";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import { waitForConsoleShell } from "./support/consoleNavigation";
import { installMonitoringManagementApiMock } from "./support/monitoringManagementFixtures";
import {
  endedRestore,
  installRestoreMock,
  preparedRestore,
} from "./support/restoreMock";
import { goTo } from "./support/runHelpers";

/**
 * Closing leads back to where something was opened. For a form that is the
 * list with the pencil or the record with its own button, for a record the
 * list or another record. What was typed is asked about once.
 */

/** Lists whose form has an address of its own, and what to type into it. */
const FORMS: ReadonlyArray<[page: string, field: string, typed: string]> = [
  ["network.forwarding", "Incoming port", "8443"],
  ["monitoring.ping", "Host or IP address", "203.0.113.9"],
  ["monitoring.shared", "Name", "Another name"],
  ["alerts.rules", "Name", "Another name"],
  ["alerts.notifications", "Name", "Another name"],
  ["alerts.manual", "Name", "Another name"],
  ["automation", "Name", "Another name"],
  ["backups.plans", "Name", "Another name"],
  ["config.presets", "Description (optional)", "Another text"],
];

/** Lists whose rows open a record with an address of its own. */
const RECORDS = [
  "network.forwarding",
  "network.adapters",
  "monitoring.ping",
  "monitoring.shared",
  "alerts",
  "alerts.history",
  "alerts.rules",
  "alerts.notifications",
  "alerts.manual",
  "alerts.log",
  "automation",
  "automation.os",
  "automation.builds",
  "backups",
  "backups.plans",
  "backups.history",
  "backups.restore",
  "backups.restores",
  "backups.prepared",
  "config.presets",
  "config.traffic",
  "activity",
  "settings.team",
  "settings.keys",
  "settings.retention",
];

const addressOf = (id: string) =>
  routeHash(
    routeForPage(
      SECTIONS.flatMap(({ pages }) => pages).find((page) => page.id === id)!,
    ),
  );
const dialogs = (page: Page) => page.getByRole("dialog");

async function discard(page: Page) {
  await page.keyboard.press("Escape");
  await dialogs(page)
    .filter({ hasText: /^Discard/ })
    .getByRole("button", { exact: true, name: "Discard" })
    .click();
}

test("a form closes to the list or the record it was opened from", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the pencil in a row belongs to wide screens");
  test.setTimeout(120_000);
  await installConsoleApiMock(page, {
    backupPoliciesOverride: [plan()],
    schedulesOverride: [scheduleOf(plan())],
    storedAuthSession: true,
  });
  await installMonitoringManagementApiMock(page);
  await page.goto("/#/home");
  await waitForConsoleShell(page);
  for (const [id, field, typed] of FORMS) {
    await goTo(page, addressOf(id));
    const row = page
      .locator("main [data-row-id]")
      .filter({ has: page.getByRole("button", { name: /^Edit: / }) })
      .first();
    await row.hover();
    await row.getByRole("button", { name: /^Edit: / }).click();
    const form = page.getByRole("dialog", { name: /^Edit / });
    const save = form.getByRole("button", { name: /^(Save|Review) / }).last();
    await expect(save, id).toBeDisabled();
    await form.getByLabel(field, { exact: true }).fill(typed);
    await expect(save, id).toBeEnabled();
    await discard(page);
    await expect(dialogs(page), id).toHaveCount(0);
    await expect(page, id).toHaveURL(new RegExp(`${addressOf(id)}$`));
    // The pencil has the focus again, but nobody asked for its name.
    await expect(page.locator(".tooltip"), id).toHaveCount(0);

    await row.click();
    const record = dialogs(page);
    await record.getByRole("button", { name: /^Edit/ }).click();
    await form.getByLabel(field, { exact: true }).fill(typed);
    await discard(page);
    await expect(form, id).toHaveCount(0);
    await expect(
      record.getByRole("button", { name: /^Edit/ }),
      id,
    ).toBeVisible();
    await record.getByRole("button", { exact: true, name: "Close" }).click();
    await expect(dialogs(page), id).toHaveCount(0);
  }
});

test("a closed record leaves no step behind", async ({ page }) => {
  test.setTimeout(180_000);
  const restores = await installRestoreMock(page, {
    backupPoliciesOverride: [plan()],
    schedulesOverride: [scheduleOf(plan())],
  });
  restores.newer.push(endedRestore({}));
  restores.plans.push(preparedRestore({ target_client_id: "agent-fra-02" }));
  await installMonitoringManagementApiMock(page);
  await page.goto("/#/home");
  await waitForConsoleShell(page);
  for (const id of RECORDS) {
    await goTo(page, "#/run");
    await goTo(page, addressOf(id));
    const row = page.locator("main [data-row-id]").first();
    await row.getByRole("link").first().click();
    await expect(dialogs(page), id).toHaveCount(1);
    await expect(page, id).not.toHaveURL(new RegExp(`${addressOf(id)}$`));
    await page.keyboard.press("Escape");
    await expect(dialogs(page), id).toHaveCount(0);
    await expect(page, id).toHaveURL(new RegExp(`${addressOf(id)}$`));
    await page.goBack();
    await expect(page, id).toHaveURL(/#\/run$/);
  }
});

test("a record opened from another one closes to it", async ({ page }) => {
  await installConsoleApiMock(page, {
    realisticAlerts: true,
    storedAuthSession: true,
  });
  const alert = "policy-alert%3A33333333-0000-4000-8000-000000000005";
  await page.goto(`/#/alert/${alert}`);
  await waitForConsoleShell(page);
  await dialogs(page)
    .getByRole("link", { name: "System operational evidence policies" })
    .click();
  await expect(page).toHaveURL(/#\/alerts\/rule\//);
  await dialogs(page)
    .getByRole("button", { exact: true, name: "Close" })
    .click();
  await expect(page).toHaveURL(new RegExp(`#/alert/${alert}$`));
  await expect(dialogs(page)).toContainText("Restart process timed out");
});

test("a closed record leaves the list where it was, on a phone", async ({
  isMobile,
  page,
}) => {
  test.skip(!isMobile, "a wide screen shows the list beside the record");
  await installConsoleApiMock(page, {
    recordPagesSaturated: true,
    storedAuthSession: true,
  });
  await page.goto("/#/alerts/all");
  await waitForConsoleShell(page);
  const row = page.locator("main [data-row-id]").nth(12);
  await row.scrollIntoViewIfNeeded();
  const place = () =>
    page.locator("#console-main-content").evaluate((main) => main.scrollTop);
  const before = await place();
  expect(before).toBeGreaterThan(300);
  await row.getByRole("link").first().click();
  await expect(dialogs(page)).toHaveCount(1);
  await dialogs(page)
    .getByRole("button", { exact: true, name: "Close" })
    .click();
  await expect(dialogs(page)).toHaveCount(0);
  await expect.poll(place).toBe(before);
});

test("the form of a tunnel closes to where it was opened", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the pencil in a row belongs to wide screens");
  await installConsoleApiMock(page, { storedAuthSession: true });
  await page.goto("/#/home");
  await waitForConsoleShell(page);
  for (const address of [
    "#/network/tunnels",
    "#/server/agent-sfo-01/network",
  ]) {
    for (const typed of [null, "9"]) {
      await goTo(page, address);
      const row = page
        .getByRole("grid", { name: "Tunnels" })
        .locator("[data-row-id]")
        .first();
      await row.hover();
      await row.getByRole("button", { name: /^Edit: / }).click();
      await expect(page).toHaveURL(/#\/network\/tunnel\/.+\/edit$/);
      if (typed) {
        await page
          .getByRole("textbox", { exact: true, name: "Bandwidth" })
          .fill(typed);
      }
      await page.getByRole("button", { exact: true, name: "Cancel" }).click();
      if (typed) {
        await page
          .getByRole("dialog", { name: "Discard your changes?" })
          .getByRole("button", { exact: true, name: "Discard" })
          .click();
      }
      await expect(page, address).toHaveURL(new RegExp(`${address}$`));
    }
  }
});

test("Back takes an open question with it", async ({ page }) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  const rule = "fbfbfbfb-1111-4111-8111-111111111111";
  await page.goto("/#/alerts/rules");
  await waitForConsoleShell(page);
  await goTo(page, `#/alerts/rule/${rule}`);
  await dialogs(page).getByRole("button", { name: "Edit rule" }).click();
  const form = page.getByRole("dialog", { name: /^Edit / });
  await form.getByLabel("Name", { exact: true }).fill("Another name");
  await form.getByRole("button", { exact: true, name: "Cancel" }).click();
  await expect(
    page.getByRole("dialog", { name: "Discard your changes?" }),
  ).toBeVisible();
  await page.goBack();
  const leave = page.getByRole("dialog", { name: "Leave without saving?" });
  await expect(leave).toBeVisible();
  await leave.getByRole("button", { name: "Leave without saving" }).click();
  await expect(page).toHaveURL(new RegExp(`#/alerts/rule/${rule}$`));
  await expect(dialogs(page)).toHaveCount(1);
  await expect(
    dialogs(page).getByRole("button", { name: "Edit rule" }),
  ).toBeVisible();
});

test("a form opened by its address closes to its record", async ({ page }) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  const rule = "fbfbfbfb-1111-4111-8111-111111111111";
  await page.goto(`/#/alerts/rule/${rule}/edit`);
  await waitForConsoleShell(page);
  const form = page.getByRole("dialog", { name: /^Edit / });
  await form.getByRole("button", { exact: true, name: "Cancel" }).click();
  await expect(page).toHaveURL(new RegExp(`#/alerts/rule/${rule}$`));
  await expect(
    dialogs(page).getByRole("button", { name: "Edit rule" }),
  ).toBeVisible();
});

test("Cancel pressed twice goes one step back", async ({ page }) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  const rule = "fbfbfbfb-1111-4111-8111-111111111111";
  await page.goto("/#/alerts/rules");
  await waitForConsoleShell(page);
  await goTo(page, `#/alerts/rule/${rule}`);
  await dialogs(page).getByRole("button", { name: "Edit rule" }).click();
  await page
    .getByRole("dialog", { name: /^Edit / })
    .getByRole("button", { exact: true, name: "Cancel" })
    .evaluate(async (button: HTMLElement) => {
      button.click();
      button.click();
      // Long enough for a second step, if there were one.
      await new Promise((resolve) => setTimeout(resolve, 500));
    });
  expect(new URL(page.url()).hash).toBe(`#/alerts/rule/${rule}`);
  await expect(
    dialogs(page).getByRole("button", { name: "Edit rule" }),
  ).toBeVisible();
});

test("an account and a period that were changed ask once as well", async ({
  page,
}) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  await page.goto("/#/settings/team");
  await waitForConsoleShell(page);
  for (const [id, field] of [
    ["settings.team", "Stay signed in for"],
    ["settings.retention", "Keep for"],
  ]) {
    await goTo(page, addressOf(id));
    await page.locator("main [data-row-id]").first().getByRole("link").click();
    await dialogs(page).getByLabel(field).fill("45");
    await discard(page);
    await expect(dialogs(page), id).toHaveCount(0);
    await expect(page, id).toHaveURL(new RegExp(`${addressOf(id)}$`));
  }
});
