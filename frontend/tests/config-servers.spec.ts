import { expect, test, type Page } from "@playwright/test";
import {
  changeAnswer,
  setAddress,
  holdRequests,
  onlyPhoneTestsOnPhones,
  openConsoleAt,
} from "./support/configActions";

onlyPhoneTestsOnPhones();

const LIST = "#/config";
const FLEET = "/api/v1/fleet/snapshot";
const SOURCES = "/api/v1/configuration-sources";
const row = (page: Page, name: string) =>
  page.getByRole("row", { name: new RegExp(name) });
const filter = (page: Page, name: string) =>
  page.getByRole("group", { name: "Show" }).getByText(new RegExp(`^${name}`));

test("tells which servers run what is saved, and why the others do not", async ({
  page,
}) => {
  await openConsoleAt(page, LIST);
  await expect(row(page, "edge-sfo-01")).toContainText("In sync");
  await expect(row(page, "core-fra-02")).toContainText("Being applied");
  // Offline is not a fault: the settings follow when it is back.
  await expect(row(page, "backup-nyc-03")).toContainText("Waits for the server");
  await expect(page.getByText("3 servers, none needs attention")).toBeVisible();

  await filter(page, "Not connected").click();
  await expect(page).toHaveURL(/#\/config\/waiting$|#\/config\/servers\/waiting$/);
  await expect(row(page, "backup-nyc-03")).toBeVisible();
  await expect(row(page, "edge-sfo-01")).toHaveCount(0);
  await page.reload();
  await expect(row(page, "backup-nyc-03")).toBeVisible();
  await expect(row(page, "edge-sfo-01")).toHaveCount(0);
});

test("claims nothing before the control plane has compared", async ({ page }) => {
  let release = async () => {};
  await openConsoleAt(page, LIST, {}, async () => {
    ({ release } = await holdRequests(page, SOURCES, { fromTheStart: true }));
  });
  await expect(row(page, "edge-sfo-01")).toContainText("Checking");
  await expect(page.getByText("In sync")).toHaveCount(0);
  await expect(page.getByText(/none needs attention/)).toHaveCount(0);
  await release();
  await expect(row(page, "edge-sfo-01")).toContainText("In sync");
});

test("says that the comparison failed instead of calling servers fine", async ({
  page,
}) => {
  await openConsoleAt(page, LIST, { runtimeConfigApplyFailure: true }, () =>
    changeAnswer(page, SOURCES, { status: 503 }),
  );
  await expect(
    page.getByText("The state of the servers cannot be checked"),
  ).toBeVisible();
  await expect(row(page, "edge-sfo-01")).toContainText("Not known");
  await expect(page.getByText("In sync")).toHaveCount(0);
  await expect(page.getByText(/none needs attention/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("counts nothing before the list of servers has arrived", async ({ page }) => {
  let release = async () => {};
  await openConsoleAt(page, LIST, {}, async () => {
    ({ release } = await holdRequests(page, FLEET, { fromTheStart: true }));
  });
  const show = page.getByRole("group", { name: "Show" });
  await expect(show).toContainText("Being applied");
  await expect(show).not.toContainText("0");
  await setAddress(page, "#/config/traffic");
  await expect(show).toContainText("Needs fixing");
  await expect(show).not.toContainText("0");
  await release();
  await expect(show).toContainText("All3");
  await setAddress(page, LIST);
  await expect(show).toContainText("Not connected1");
});

test("a list that could not be loaded is not called empty", async ({ page }) => {
  await openConsoleAt(page, LIST, {}, () =>
    changeAnswer(page, FLEET, { status: 503 }),
  );
  for (const address of [LIST, "#/config/traffic"]) {
    await setAddress(page, address);
    await expect(
      page.getByText("Your servers could not be loaded"),
    ).toBeVisible();
    await expect(page.getByText("No servers yet")).toHaveCount(0);
  }
});

test("takes the selected servers along to Change settings", async ({ page }) => {
  await openConsoleAt(page, LIST);
  await row(page, "edge-sfo-01").getByRole("checkbox").check();
  await row(page, "backup-nyc-03").getByRole("checkbox").check();
  await page
    .getByRole("toolbar", { name: "Selection" })
    .getByRole("button", { name: "Change settings" })
    .click();
  await expect(page).toHaveURL(/#\/config\/change/);
  const servers = page.getByRole("region", { name: "Where to change it" });
  await expect(servers).toContainText("2 servers");
  await expect(servers).toContainText("edge-sfo-01");
  await expect(servers).toContainText("backup-nyc-03");
});
