import { expect, test, type Page } from "@playwright/test";
import { openAt, goTo } from "./support/runHelpers";
import { plan, scheduleOf, OTHER_PLAN_ID } from "./support/backupFixtures";
import { installMonitoringManagementApiMock } from "./support/monitoringManagementFixtures";
import { pageProblems } from "./support/pageChecks";

const SFO = "agent-sfo-01",
  FRA = "agent-fra-02";
const shared = plan({
  name: "Both ends",
  selector_expression: "id:" + SFO + " || id:" + FRA,
  target_client_ids: [SFO, FRA],
});
const other = plan({
  name: "Only Frankfurt",
  selector_expression: "id:" + FRA,
  target_client_ids: [FRA],
  schedule_id: OTHER_PLAN_ID,
});

async function scoped(page: Page, address: string) {
  await page.addInitScript(
    (id) =>
      window.localStorage.setItem(
        "vpsman.fleetViews",
        JSON.stringify({ query: "id:" + id }),
      ),
    SFO,
  );
  await installMonitoringManagementApiMock(page);
  await openAt(page, address, {
    backupPoliciesOverride: [shared, other],
    schedulesOverride: [scheduleOf(shared), scheduleOf(other)],
  });
}

for (const [address, label] of [
  ["#/automation/schedules", "Schedules"],
  ["#/backups/plans", "Backup plans"],
]) {
  test(
    label + " list uses saved membership without shrinking a saved job",
    async ({ page }) => {
      await scoped(page, address);
      const list = page.getByRole("group", { name: label + " data grid" });
      await expect(list.locator("[data-row-id]")).toHaveCount(1);
      await expect(list).not.toContainText(other.name);
      await expect(page.getByRole("main")).toContainText(
        "Includes servers outside the filter",
      );
      await list.getByRole("link", { name: shared.name }).click();
      const sheet = page.getByRole("dialog", { name: shared.name });
      await expect(sheet).toContainText("edge-sfo-01");
      await expect(sheet).toContainText("core-fra-02");
      await page.keyboard.press("Escape");
      // A direct link still opens the exact plan.
      await goTo(page, "#/backups/plan/" + other.schedule_id);
      await expect(
        page.getByRole("dialog", { name: other.name }),
      ).toContainText("core-fra-02");
    },
  );
}

for (const [address, name] of [
  ["#/backups/new", "Back up now"],
  ["#/backups/plans/new", "New backup plan"],
  ["#/automation/schedules/new", "New schedule"],
  ["#/monitoring/ping/new", "New ping target"],
  ["#/monitoring/shared/new", "New shared page"],
  ["#/alerts/rules/new", "New rule"],
]) {
  test(
    name + " starts with the sidebar selection and leaves it editable",
    async ({ page }) => {
      await scoped(page, address);
      const sheet = page.getByRole("dialog", { name });
      if (name === "New rule")
        await sheet.getByText("High CPU use", { exact: true }).click();
      await expect(sheet.getByLabel("Servers", { exact: true })).toContainText(
        "1 server",
      );
      await expect(sheet).toContainText("edge-sfo-01");
      await sheet.getByRole("button", { name: /^Remove edge-sfo/ }).click();
      await expect(sheet.getByLabel("Servers", { exact: true })).toContainText(
        "Choose servers",
      );
      expect(await pageProblems(page)).toEqual([]);
    },
  );
}

test("scoped ping targets, shared pages and keys keep their own counts", async ({
  page,
}) => {
  await scoped(page, "#/monitoring/ping");
  const main = page.getByRole("main");
  await expect(main).toContainText("Frankfurt gateway");
  await expect(main).not.toContainText("Status endpoint");
  await goTo(page, "#/monitoring/shared");
  await expect(main).toContainText("Customer status");
  await page.getByRole("button", { name: /^Expired/ }).click();
  await expect(main).not.toContainText("Expired handoff");
  await goTo(page, "#/settings/server-keys");
  await expect(main.locator("[data-row-id]")).toHaveCount(1);
  await expect(main).toContainText("edge-sfo-01");
  await page.getByRole("button", { name: "Retired keys" }).click();
  await expect(main).toContainText("No retired keys for these servers");
  await main.getByRole("button", { name: "Show all servers" }).click();
  await expect(main).toContainText("Fixture rebuild");
});

test("live alert rules follow selected servers and job-wide checks keep their full scope", async ({
  page,
}) => {
  await scoped(page, "#/alerts/rules");
  const list = page.getByRole("group", { name: "Alert rules data grid" });
  await expect(list).toContainText("edge-resource-policy");
  await expect(list).toContainText("Default agent connectivity");
  await page
    .getByRole("button", { name: "New rule", exact: true })
    .first()
    .click();
  const sheet = page.getByRole("dialog", { name: "New rule" });
  await sheet.getByText("Job failed", { exact: true }).click();
  await expect(sheet).toContainText("All servers");
  await expect(sheet).not.toContainText("edge-sfo-01");
});

test("direct links and an empty filter never turn into a fleet-wide action", async ({
  page,
}) => {
  await page.addInitScript(() =>
    window.localStorage.setItem(
      "vpsman.fleetViews",
      JSON.stringify({ query: "id:gone" }),
    ),
  );
  await openAt(page, "#/backups/plans", {
    backupPoliciesOverride: [other],
    schedulesOverride: [scheduleOf(other)],
  });
  const main = page.getByRole("main");
  await expect(main).toContainText("No backup plans saved for these servers");
  await main.getByRole("button", { name: "New plan", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "New backup plan" });
  await expect(editor).toContainText("gone");
  await expect(editor.getByLabel("Servers", { exact: true })).toContainText(
    "0 servers",
  );
  await expect(editor).not.toContainText("All servers");
});
