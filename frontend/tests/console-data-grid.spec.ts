import { expect, test, type Locator, type Page } from "@playwright/test";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import { waitForConsoleShell } from "./support/consoleNavigation";
import { fleetOf, jobStories } from "./support/jobFixtures";
import { pageProblems } from "./support/pageChecks";
import { manyServers } from "./support/serverFixtures";
import { openAt } from "./support/runHelpers";

/** The table every list uses, tried out on the list of servers. */

const SERVERS = 60;

async function openServers(page: Page): Promise<Locator> {
  await installConsoleApiMock(page, {
    agentListOverride: manyServers(SERVERS) as never,
    storedAuthSession: true,
  });
  await page.goto("/#/servers");
  await waitForConsoleShell(page);
  const grid = page.getByRole("group", { name: "Servers data grid" });
  await expect(rows(grid).first()).toBeVisible({ timeout: 15_000 });
  return grid;
}

function rows(grid: Locator): Locator {
  return grid.locator(".gridBody [data-row-id]");
}

function search(page: Page): Locator {
  return page.getByRole("combobox", { name: "Search servers" });
}

test.describe("on a wide screen", () => {
  test.beforeEach(({ isMobile }) => {
    test.skip(isMobile, "phones show cards instead of a table");
  });

  test("a search says what it hides and is still there after going Back", async ({
    page,
  }) => {
    const grid = await openServers(page);
    await expect(rows(grid)).toHaveCount(SERVERS);
    await search(page).fill("country:SG");
    await expect(rows(grid)).toHaveCount(12);
    await expect(grid.locator(".gridCount")).toHaveText("12 of 60 servers");

    await rows(grid).first().getByRole("link").first().click();
    await expect(page).toHaveURL(/#\/server\//);
    await page.goBack();
    await expect(search(page)).toHaveValue("country:SG");
    await expect(rows(grid)).toHaveCount(12);

    const sidebar = page.getByRole("navigation", { name: "Main" });
    await sidebar.getByRole("link", { name: /^Alerts/ }).click();
    await sidebar.getByRole("link", { name: /^Servers/ }).click();
    await expect(search(page)).toHaveValue("");
    await expect(rows(grid)).toHaveCount(SERVERS);
  });

  test("suggestions leave once there is nothing left to choose", async ({
    page,
  }) => {
    await openServers(page);
    const list = page.getByRole("listbox", { name: /suggestions$/ });
    await search(page).fill("country:S");
    await expect(list).toBeVisible();
    await search(page).fill("country:SG");
    // Typed in full: the list would only cover the servers it found.
    await expect(list).toHaveCount(0);
    await page.getByRole("checkbox", { name: "Select all Servers" }).check();
    await expect(page.getByText("12 selected")).toBeVisible();
  });

  test("a search never finds what nobody can see", async ({ page }) => {
    const servers = fleetOf(6);
    await openAt(page, "#/config/presets", {
      agentListOverride: servers as never,
    });
    const presets = page.getByRole("group", { name: /data grid$/ }).first();
    await expect(rows(presets).first()).toBeVisible();
    // Part of every time a preset was changed at, but on screen nowhere.
    await page.getByRole("combobox", { name: /^Search/ }).fill("00Z");
    await expect(rows(presets)).toHaveCount(0);
  });

  test("nothing found explains itself and offers the way back", async ({
    page,
  }) => {
    const grid = await openServers(page);
    await search(page).fill("no-such-server");
    await expect(grid).toContainText("No matching servers");
    await grid.getByRole("button", { name: "Clear search" }).click();
    await expect(rows(grid)).toHaveCount(SERVERS);
  });

  test("Shift selects a range, and the filters return after Esc", async ({
    page,
  }) => {
    const grid = await openServers(page);
    const boxes = rows(grid).getByRole("checkbox");
    const filters = grid.getByRole("button", { name: /^Needs attention/ });
    await expect(filters).toBeVisible();
    await boxes.nth(1).click();
    await boxes.nth(4).click({ modifiers: ["Shift"] });
    const selection = grid.getByRole("toolbar", { name: "Selection" });
    await expect(selection).toContainText("4 selected");
    await expect(filters).toHaveCount(0);

    await search(page).fill("country:SG");
    await expect(rows(grid)).toHaveCount(12);
    const overlap = await rows(grid)
      .getByRole("checkbox", { checked: true })
      .count();
    await selection
      .getByRole("button", { name: `Add ${12 - overlap} matches` })
      .click();
    await search(page).fill("");
    await expect(selection).toContainText(`${16 - overlap} selected`);

    await rows(grid).first().focus();
    await page.keyboard.press("Escape");
    await expect(selection).toHaveCount(0);
    await expect(filters).toBeVisible();
  });

  test("the arrow keys, Space and Enter work on rows", async ({ page }) => {
    const grid = await openServers(page);
    await rows(grid).first().focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(rows(grid).nth(2)).toBeFocused();
    await page.keyboard.press("Space");
    await expect(rows(grid).nth(2).getByRole("checkbox")).toBeChecked();
    await page.keyboard.press("End");
    await expect(rows(grid).last()).toBeFocused();
    await page.keyboard.press("Home");
    await expect(rows(grid).first()).toBeFocused();
    const id = await rows(grid).first().getAttribute("data-row-id");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`#/server/${id}`));
  });

  test("columns can be hidden, moved, widened and put back", async ({
    page,
  }) => {
    const grid = await openServers(page);
    const headers = () =>
      grid
        .getByRole("columnheader")
        .allInnerTexts()
        .then((texts) => texts.map((text) => text.trim()).filter(Boolean));
    const before = await headers();
    expect(before.indexOf("CPU")).toBeLessThan(before.indexOf("Memory"));

    await grid.getByRole("button", { exact: true, name: "Columns" }).click();
    const chooser = page.getByRole("dialog", { name: "Servers: columns" });
    await chooser.getByRole("checkbox", { name: "Location" }).uncheck();
    await chooser.getByRole("button", { name: "Move Memory earlier" }).click();
    await page.keyboard.press("Escape");
    await expect.poll(headers).not.toContain("Location");
    const after = await headers();
    expect(after.indexOf("Memory")).toBeLessThan(after.indexOf("CPU"));

    const name = grid.getByRole("columnheader", { exact: true, name: "Server" });
    const width = async () => (await name.boundingBox())!.width;
    const old = await width();
    const handle = (await name.locator(".gridResizeHandle").boundingBox())!;
    await page.mouse.move(handle.x + 4, handle.y + 10);
    await page.mouse.down();
    await page.mouse.move(handle.x + 94, handle.y + 10, { steps: 4 });
    await page.mouse.up();
    await expect.poll(width).toBeGreaterThan(old + 60);

    await page.reload();
    await waitForConsoleShell(page);
    await expect(rows(grid).first()).toBeVisible();
    expect(await headers()).toEqual(after);
    expect(await width()).toBeGreaterThan(old + 60);

    await grid.getByRole("button", { exact: true, name: "Columns" }).click();
    await chooser.getByRole("button", { name: "Reset to default" }).click();
    await page.keyboard.press("Escape");
    await expect.poll(headers).toEqual(before);
  });

  test("a header sorts, and the next visit keeps the order", async ({
    page,
  }) => {
    const grid = await openServers(page);
    const server = grid.getByRole("columnheader", {
      exact: true,
      name: "Server",
    });
    await server.getByRole("button", { name: "Server" }).click();
    await expect(server).toHaveAttribute("aria-sort", "ascending");
    await expect(rows(grid).first()).toContainText("fleet-001");
    await server.getByRole("button", { name: "Server" }).click();
    await expect(rows(grid).first()).toContainText("fleet-060");
    await page.reload();
    await waitForConsoleShell(page);
    await expect(rows(grid).first()).toContainText("fleet-060");
  });

  test("long lists have pages, and the page size is remembered", async ({
    page,
  }) => {
    const grid = await openServers(page);
    await grid.getByLabel(/rows per page/i).selectOption("25");
    await expect(rows(grid)).toHaveCount(25);
    await expect(grid).toContainText("1–25 of 60");
    await grid.getByRole("button", { name: /next page/i }).click();
    await expect(grid).toContainText("26–50 of 60");
    // A search starts at its first result, not on page two.
    await search(page).fill("role:edge");
    await expect(grid).toContainText("1–25 of 30");
    await page.reload();
    await waitForConsoleShell(page);
    await expect(rows(grid)).toHaveCount(25);
  });

  test("a row is a real link and has its actions on the right button", async ({
    context,
    page,
  }) => {
    const grid = await openServers(page);
    const link = rows(grid).first().getByRole("link").first();
    await expect(link).toHaveAttribute("href", /^#\/server\//);
    const opened = context.waitForEvent("page");
    await link.click({ modifiers: ["ControlOrMeta"] });
    await (await opened).close();
    await expect(page).toHaveURL(/#\/servers$/);

    await rows(grid).first().click({ button: "right" });
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
  });

  test("cells stay in place while the columns of a page change", async ({
    page,
  }) => {
    const servers = fleetOf(6);
    await openAt(page, "#/jobs", {
      agentListOverride: servers as never,
      ...jobStories(servers.map(({ id }) => id)),
    });
    const jobs = page.getByRole("group", { name: "Jobs data grid" });
    const status = jobs.locator(".gridBody .status").first();
    const before = await status.elementHandle();
    await page.getByRole("switch", { name: "Show commands" }).click();
    await expect(jobs.locator(".jobCommand").first()).toBeVisible();
    // A cell that is drawn anew swallows the click on a button inside it.
    expect(await before!.evaluate((element) => element.isConnected)).toBe(true);
  });

  test("cut text can be read by pointing at it, and nothing else is added", async ({
    page,
  }) => {
    await installConsoleApiMock(page, { storedAuthSession: true });
    await page.goto("/#/alerts/history");
    await waitForConsoleShell(page);
    const cell = page.locator(".gridBody [data-truncate]").first();
    await cell.hover();
    await expect(cell).not.toHaveAttribute("title", /./);
    await cell.evaluate((element) => {
      element.style.width = "40px";
    });
    await page.mouse.move(0, 0);
    await cell.hover();
    await expect(cell).toHaveAttribute(
      "title",
      (await cell.textContent())!.trim(),
    );
  });
});

test("combine equal-sized searches and keep only the chosen matches", async ({
  page,
}) => {
  const grid = await openServers(page);
  const toolbar = grid.getByRole("toolbar", { name: "Selection" });
  const checked = () => rows(grid).getByRole("checkbox", { checked: true });

  await search(page).fill("country:SG");
  await expect(rows(grid)).toHaveCount(12);
  await rows(grid).first().getByRole("checkbox").check();
  await toolbar.getByRole("button", { name: "Select all 12" }).click();
  await search(page).fill("country:JP");
  await expect(checked()).toHaveCount(0);
  await expect(toolbar).toContainText("12 outside this search");
  await toolbar.getByRole("button", { name: "Add 12 matches" }).click();
  await expect(toolbar).toContainText("24 selected");
  await expect(checked()).toHaveCount(12);
  await expect(
    toolbar.getByRole("button", { name: /^Add .*match/ }),
  ).toHaveCount(0);
  await toolbar
    .getByRole("button", { name: "Deselect 12 outside this search" })
    .click();
  await expect(toolbar).toContainText("12 selected");
  await expect(checked()).toHaveCount(12);
  await search(page).fill("country:SG");
  await expect(checked()).toHaveCount(0);
  await search(page).fill("no-such-server");
  await expect(toolbar).toContainText("12 outside this search");
  await expect(
    toolbar.getByRole("button", { name: /^Add .*match/ }),
  ).toHaveCount(0);
  await search(page).clear();
  await expect(checked()).toHaveCount(12);
});

test("on a phone every row is a card that can be read and tapped", async ({
  isMobile,
  page,
}) => {
  test.skip(!isMobile, "wide screens show the table");
  const grid = await openServers(page);
  const first = rows(grid).first();
  await expect(first.locator("dt").first()).toBeVisible();
  expect(await pageProblems(page)).toEqual([]);
  // The box is small, the area that takes the tap is not.
  const area = (await first.locator(".gridCardSelect").boundingBox())!;
  expect(Math.min(area.width, area.height)).toBeGreaterThanOrEqual(40);
  await page.mouse.click(area.x + 6, area.y + 6);
  await expect(first.getByRole("checkbox")).toBeChecked();
  await expect(page).toHaveURL(/#\/servers$/);
  await first.getByRole("button", { name: /^Actions for/ }).click();
  await expect(page.getByRole("menu")).toBeVisible();
});

test("phone operators can choose columns and compare rows in a scrollable table", async ({isMobile,page})=>{
  test.skip(!isMobile,"phone layout preference");
  const grid=await openServers(page);
  const columns = grid.getByRole("button",{name:"Columns",exact:true});
  await columns.click();
  const chooser=page.getByRole("dialog",{name:"Servers: columns"});
  await chooser.getByRole("button",{name:"Table",exact:true}).click();
  await chooser.getByRole("checkbox",{name:"Location"}).uncheck();
  await page.keyboard.press("Escape");
  const table=grid.getByRole("grid",{name:"Servers"});
  await expect(table).toBeVisible();
  await expect(table.getByRole("columnheader",{name:"Location"})).toHaveCount(0);
  await table.getByRole("columnheader",{name:"Server",exact:true}).click();
  await table.evaluate(e=>{e.scrollLeft=e.scrollWidth;});
  await expect(rows(grid).first().locator(".gridPrimary")).toBeInViewport();
  expect(await pageProblems(page)).toEqual([]);
  await page.reload();
  await expect(table).toBeVisible();
  await columns.click();
  await chooser.getByRole("button",{name:"Reset to default"}).click();
  await page.keyboard.press("Escape");
  await expect(rows(grid).first().locator("dt").first()).toBeVisible();
});
