import { expect, test, type Page } from "@playwright/test";
import {
  routeForPage,
  routeHash,
  sectionForPage,
  SECTIONS,
  type ConsolePage,
} from "../src/console/routes";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import {
  goTo,
  openConsoleSubpage,
  rowBox,
  waitForConsoleShell,
} from "./support/consoleNavigation";

/**
 * What somebody searched for, filtered by and ticked in a list stays while they
 * move within its area. The entry of the open list shows everything again, and
 * so does a link that names a list. Back shows every step as it was.
 */

test.beforeEach(async ({ page }) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
});

/** The entry of a page in the sidebar, inside of its open area. */
function entry(page: Page, target: ConsolePage) {
  return page
    .getByRole("navigation", { name: "Main" })
    .getByRole("list", { exact: true, name: sectionForPage(target).label })
    .getByRole("link", { exact: true, name: target.label });
}

const pageOf = (id: string) =>
  SECTIONS.flatMap(({ pages }) => pages).find((page) => page.id === id)!;

/** The search of the list on the page: where "/" leads to. */
const searchOf = (page: Page) =>
  page
    .locator("main .gridSearch [role=combobox], main [data-page-search] input")
    .first();

test("a list is found as it was left after a look at another page of its area", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "the phone goes the same way through its tabs");
  test.setTimeout(120_000);
  await page.goto("/");
  await waitForConsoleShell(page);
  for (const section of SECTIONS) {
    const listed = section.pages.filter((candidate) => !candidate.linkOnly);
    const open = (target: ConsolePage) => entry(page, target).click();
    for (const target of listed) {
      if (!target.views || target.tab) continue;
      const [narrowed] = /[a-z][a-z_-]+/.exec(target.views.source)!;
      const other = listed.find((candidate) => candidate !== target)!;
      const bare = routeHash(routeForPage(target));
      await page.goto(`/${bare}/${narrowed}`);
      await open(other);
      await expect(page).toHaveURL(
        new RegExp(`${routeHash(routeForPage(other))}$`),
      );
      await open(target);
      await expect(page).toHaveURL(new RegExp(`${bare}/${narrowed}$`));
      // On the list itself the same link leads to all of it.
      await open(target);
      await expect(page).toHaveURL(new RegExp(`${bare}$`));
      await open(other);
      await open(target);
      await expect(page).toHaveURL(new RegExp(`${bare}$`));
    }
  }

  // Another area starts afresh.
  await page.goto("/#/jobs/failed");
  const menu = page.getByRole("navigation", { name: "Main" });
  await menu.getByRole("link", { exact: true, name: "Home" }).click();
  await menu.getByRole("link", { name: /^Jobs/ }).click();
  await expect(page).toHaveURL(/#\/jobs$/);
});

/** Pages with a search. Some others have one once a server has answered. */
const SEARCHED = [
  "servers",
  "servers.cards",
  "servers.tags",
  "network.tunnels",
  "network.results",
  "network",
  "network.forwarding",
  "network.adapters",
  "monitoring",
  "monitoring.tunnels",
  "monitoring.ping",
  "monitoring.shared",
  "alerts",
  "alerts.history",
  "alerts.rules",
  "alerts.notifications",
  "alerts.manual",
  "alerts.log",
  "remote",
  "remote.processes",
  "remote.transfers",
  "run.saved",
  "jobs",
  "jobs.approvals",
  "jobs.artifacts",
  "automation",
  "automation.os",
  "automation.agent",
  "automation.builds",
  "backups",
  "backups.plans",
  "backups.history",
  "backups.restore",
  "backups.restores",
  "backups.prepared",
  "config",
  "config.presets",
  "config.traffic",
  "config.change",
  "activity",
  "activity.sessions",
  "settings.team",
  "settings.sessions",
  "settings.keys",
  "settings.connections",
  "settings.control",
];

test("every list keeps its search in its area, and its own entry shows everything", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "the phone goes the same way through its tabs");
  test.setTimeout(240_000);
  await page.goto("/#/remote/services/agent-sfo-01");
  await waitForConsoleShell(page);
  const search = searchOf(page);
  const searched: string[] = [];
  for (const section of SECTIONS) {
    const listed = section.pages.filter((candidate) => !candidate.linkOnly);
    if (listed.length === 1) continue;
    await goTo(page, routeHash(routeForPage(listed[0])));
    const found: ConsolePage[] = [];
    for (const target of listed) {
      await entry(page, target).click();
      await expect(entry(page, target)).toHaveAttribute("aria-current", "page");
      if (!(await appears(search))) continue;
      await search.fill("zz");
      found.push(target);
    }
    for (const target of found) {
      await entry(page, target).click();
      await expect(search, target.id).toHaveValue("zz");
      await entry(page, target).click();
      await expect(search, target.id).toHaveValue("");
      await page.goBack();
      await expect(search, target.id).toHaveValue("zz");
    }
    searched.push(...found.map(({ id }) => id));
  }
  expect(searched).toEqual(SEARCHED);
});

/** The page may have to load first, or have no search at all. */
async function appears(search: ReturnType<typeof searchOf>): Promise<boolean> {
  return search
    .waitFor({ state: "visible", timeout: 1_500 })
    .then(() => true)
    .catch(() => false);
}

test("another account finds a new tab, the same one goes on where it was", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "the rules do not depend on the width");
  test.setTimeout(90_000);
  await page.goto("/#/run");
  await waitForConsoleShell(page);
  const command = page.getByRole("textbox", { name: "Command" });
  await command.fill("cat /etc/one-secret");
  await openConsoleSubpage(page, "Network", "tunnel_plans");
  const tunnels = page.getByPlaceholder(/^Filter by tunnel/);
  await tunnels.fill("sfo");
  await openConsoleSubpage(page, "Fleet", "instances");
  const servers = page.getByPlaceholder(/^Name, ID, IP/);
  await servers.fill("sfo");
  await rowBox(page, "agent-sfo-01").check();
  const chosen = page.getByRole("toolbar", { name: "Selection" });
  await expect(chosen).toContainText("1 selected");

  const signInAs = async (username: string) => {
    await page.getByRole("button", { name: /^Account/ }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await page.getByLabel("Username").fill(username);
    await page.getByLabel("Password").fill("local-super-password");
    await page.getByRole("button", { exact: true, name: "Sign in" }).click();
    await expect(page.locator(".app")).toBeVisible();
  };
  await signInAs("console-admin");
  await expect(servers).toHaveValue("sfo");
  await expect(chosen).toContainText("1 selected");

  await signInAs("noc-operator");
  await expect(page.locator("[data-row-id]")).toHaveCount(3);
  await expect(servers).toHaveValue("");
  await expect(chosen).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/#\/network\/tunnels$/);
  await expect(tunnels).toHaveValue("");
  await page.goBack();
  await expect(page).toHaveURL(/#\/run$/);
  await expect(command).toHaveValue("");
});

test("ticked rows stay as well, and “show everything” leaves them", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "the rules do not depend on the width");
  test.setTimeout(120_000);
  await page.goto("/#/settings");
  await waitForConsoleShell(page);
  const chosen = page.getByRole("toolbar", { name: "Selection" });
  const pages = ["settings.team", "settings.sessions", "settings.retention"];
  for (const target of pages.map(pageOf)) {
    await entry(page, target).click();
    // The rows of the page before stay until this one has been fetched.
    const boxes = page.locator("[data-row-id] input[type=checkbox]");
    await expect(boxes.and(page.locator(":checked"))).toHaveCount(0);
    await boxes.last().check();
    await expect(chosen).toContainText("1 selected");
  }
  // Another part of the console builds this page, but it is the same area.
  await entry(page, pageOf("settings")).click();
  for (const target of pages.map(pageOf)) {
    await entry(page, target).click();
    await expect(chosen, target.id).toContainText("1 selected");
  }

  // Ticked rows hide nothing, so they stay where everything else is undone.
  await goTo(page, "#/servers");
  await rowBox(page, "agent-sfo-01").check();
  await searchOf(page).fill("zz");
  await expect(page).toHaveURL(/\?q=zz#/);
  await page.goto(page.url().replace("?q=zz", "?q=zz&state=suspended"));
  await expect(page.locator("[data-row-id]")).toHaveCount(0);
  await page.getByRole("button", { name: "Show all servers" }).click();
  await expect(page.locator("[data-row-id]")).toHaveCount(3);
  await expect(searchOf(page)).toHaveValue("");
  await expect(page).toHaveURL(/\/#\/servers$/);
  await page.goBack();
  await expect(page).toHaveURL(/\?q=zz&state=suspended#\/servers$/);
  await expect(searchOf(page)).toHaveValue("zz");
});

/** Lists with a choice above them that their address names. */
const CHOICES: ReadonlyArray<[page: string, choice: RegExp]> = [
  ["network.forwarding", /^Problems/],
  ["automation", /^On/],
  ["automation.os", /^With updates/],
  ["backups", /^Needs attention/],
  ["backups.history", /^Ready/],
];

test("the choice above a list stays while one of its rows is open", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "the rules do not depend on the width");
  test.setTimeout(90_000);
  await page.goto("/#/home");
  await waitForConsoleShell(page);
  const rows = page.locator("main [data-row-id]");
  const names = () =>
    rows.evaluateAll((all) =>
      all.map((row) => row.getAttribute("data-row-id")),
    );
  const sheet = page.getByRole("dialog");
  for (const [id, name] of CHOICES) {
    await goTo(page, routeHash(routeForPage(pageOf(id))));
    const choice = page
      .locator("main [role=group][aria-label=Show] button")
      .filter({ hasText: name });
    await choice.click();
    await expect(choice, id).toHaveAttribute("aria-pressed", "true");
    // Some of these lists ask the control plane again.
    await expect(rows.first(), id).toBeVisible();
    const shown = await names();
    await rows.first().getByRole("link").first().click();
    await expect(sheet, id).toBeVisible();
    await expect(choice, id).toHaveAttribute("aria-pressed", "true");
    // Another area, and back to the open row: the list behind it is the same.
    await goTo(page, "#/home");
    await page.goBack();
    await expect(sheet, id).toBeVisible();
    await expect(choice, id).toHaveAttribute("aria-pressed", "true");
    await sheet.getByRole("button", { exact: true, name: "Close" }).click();
    await expect(sheet, id).toHaveCount(0);
    await expect(choice, id).toHaveAttribute("aria-pressed", "true");
    await expect.poll(names, id).toEqual(shown);
  }
});

test("a link shows all it names, whatever the list was narrowed by", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "the rules do not depend on the width");
  await page.goto("/#/alerts");
  await waitForConsoleShell(page);
  await searchOf(page).fill("zz");
  await page.getByLabel("Severity", { exact: true }).selectOption("critical");
  await entry(page, pageOf("alerts.rules")).click();
  await searchOf(page).fill("edge-resource");
  const rule = page.locator("[data-row-id]").first();
  await rule.getByRole("button", { name: /^Actions for / }).click();
  await page.getByRole("menuitem", { name: "Show its alerts" }).click();
  await expect(page).toHaveURL(/#\/alerts\/rule-/);
  await expect(page.locator("[data-row-id]")).not.toHaveCount(0);
  await expect(searchOf(page)).toHaveValue("");

  // The rules were narrowed by something else, which stays.
  await entry(page, pageOf("alerts.rules")).click();
  await expect(searchOf(page)).toHaveValue("edge-resource");
  await page.goBack();
  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(/#\/alerts$/);
  await expect(searchOf(page)).toHaveValue("zz");
  await expect(page.getByLabel("Severity", { exact: true })).toHaveValue(
    "critical",
  );
});

test("Back shows what was searched, also where only the address changed", async ({
  page,
}) => {
  await page.goto("/#/network/tunnels/results");
  await waitForConsoleShell(page);
  const search = searchOf(page);
  await search.fill("sfo");
  await page.getByRole("button", { name: /^7d/ }).click();
  await expect(page).toHaveURL(/window=7d/);
  await search.fill("fra");
  await goTo(page, "#/home");
  await expect(search).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/window=7d/);
  await expect(search).toHaveValue("fra");
  await page.goBack();
  await expect(page).not.toHaveURL(/window=7d/);
  await expect(search).toHaveValue("sfo");
  await page.goForward();
  await expect(search).toHaveValue("fra");
});

test("staying after Back keeps the part that was open, leaving goes back to the list as it was", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "the rules do not depend on the width");
  await page.goto("/#/servers");
  await waitForConsoleShell(page);
  await searchOf(page).fill("sfo");
  await page
    .getByRole("link", { name: /edge-sfo-01/ })
    .first()
    .click();
  await page.locator('main a[href*="view=traffic"]').first().click();
  const product = page.getByLabel("Product", { exact: true });
  await product.fill("Rented until May");
  const question = page.getByRole("dialog", { name: "Leave without saving?" });
  await page.goBack();
  await question.getByRole("button", { name: "Stay here" }).click();
  await expect(page).toHaveURL(
    /\?view=traffic#\/server\/agent-sfo-01\/config$/,
  );
  await expect(product).toHaveValue("Rented until May");
  await page.goBack();
  await question.getByRole("button", { name: "Leave without saving" }).click();
  await expect(page).toHaveURL(/#\/server\/agent-sfo-01$/);
  await page.goBack();
  await expect(page).toHaveURL(/\?q=sfo#\/servers$/);
  await expect(searchOf(page)).toHaveValue("sfo");
});

test("a double click on an entry is one click, and a plain link brings no filter along", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "a finger does not double click");
  await page.goto("/#/jobs/failed");
  await waitForConsoleShell(page);
  await searchOf(page).fill("zz");
  await entry(page, pageOf("jobs.approvals")).click();
  await entry(page, pageOf("jobs")).dblclick();
  await expect(page).toHaveURL(/#\/jobs\/failed$/);
  await expect(searchOf(page)).toHaveValue("zz");

  await goTo(page, "#/servers");
  await searchOf(page).fill("sfo");
  await expect(page).toHaveURL(/\?q=sfo#\/servers$/);
  await goTo(page, "#/network/tunnels");
  await expect(page).toHaveURL(/\/#\/network\/tunnels$/);
});
