import { expect, test, type Locator, type Page } from "@playwright/test";
import { agents, installConsoleApiMock } from "./support/consoleLayoutFixtures";
import { waitForConsoleShell } from "./support/consoleNavigation";
import { fleetOf, jobStories } from "./support/jobFixtures";
import { pageProblems } from "./support/pageChecks";
import { manyServers } from "./support/serverFixtures";
import { openAt } from "./support/runHelpers";

/** The table every list uses, tried out on the list of servers. */

const SERVERS = 60;

async function openServers(
  page: Page,
  servers: unknown = manyServers(SERVERS),
): Promise<Locator> {
  await installConsoleApiMock(page, {
    agentListOverride: servers as never,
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
    await sidebar.getByRole("link", { exact: true, name: "List" }).click();
    await expect(search(page)).toHaveValue("");
    await expect(rows(grid)).toHaveCount(SERVERS);
  });

  test("suggestions come for a named field and leave the results in sight", async ({
    page,
  }) => {
    const grid = await openServers(page);
    const list = page.getByRole("listbox", { name: /suggestions$/ });
    // The rows below are the answer to a plain word.
    await search(page).fill("fleet-007");
    await expect(rows(grid)).toHaveCount(1);
    await expect(list).toHaveCount(0);
    await search(page).fill("country:S");
    await expect(list).toBeVisible();
    await search(page).fill("country:SG");
    // Typed in full: the list would only cover the servers it found.
    await expect(list).toHaveCount(0);
    await page.getByRole("checkbox", { name: "Select all Servers" }).check();
    await expect(page.getByText("12 selected")).toBeVisible();
  });

  test("Enter completes what finds nothing yet, and keeps what finds something", async ({
    page,
  }) => {
    const grid = await openServers(page);
    const box = search(page);
    await box.fill("country:S");
    await expect(page.getByRole("option", { name: /^country:SG/ })).toBeVisible();
    await box.press("Enter");
    await expect(box).toHaveValue("country:SG");
    await expect(rows(grid)).toHaveCount(12);
    await box.fill("fleet-00");
    await expect(rows(grid)).toHaveCount(9);
    await box.press("Enter");
    await expect(box).toHaveValue("fleet-00");
    await expect(rows(grid)).toHaveCount(9);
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

  test("Shift selects a range, and the filters stay within reach", async ({
    page,
  }) => {
    const grid = await openServers(page);
    const boxes = rows(grid).getByRole("checkbox");
    const filters = grid.getByLabel("Country", { exact: true });
    await expect(filters).toBeVisible();
    await boxes.nth(1).click();
    await boxes.nth(4).click({ modifiers: ["Shift"] });
    const selection = grid.getByRole("toolbar", { name: "Selection" });
    await expect(selection).toContainText("4 selected");
    await expect(filters).toBeVisible();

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

  test("the least important columns step aside where the names are long", async ({
    page,
  }) => {
    const grid = await openServers(
      page,
      manyServers(SERVERS).map((server, index) => ({
        ...server,
        display_name: `a-rather-long-name-for-one-server-${index}`,
      })),
    );
    const table = grid.locator(".gridTable");
    const headers = grid.getByRole("columnheader");
    const beside = () =>
      table.evaluate((element) => element.scrollWidth - element.clientWidth);
    for (const width of [1024, 1180, 1300, 1440, 1700]) {
      await page.setViewportSize({ height: 900, width });
      await expect.poll(beside, { message: `${width} px` }).toBeLessThan(2);
      await expect(headers.filter({ hasText: "Server" })).toHaveCount(1);
      await expect(headers.filter({ hasText: "Status" })).toHaveCount(1);
    }
    await page.setViewportSize({ height: 900, width: 2_200 });
    await expect(headers.filter({ hasText: "Traffic" })).toHaveCount(1);

    // A column somebody asks for stays, also where it does not fit.
    await page.setViewportSize({ height: 900, width: 1180 });
    await expect(headers.filter({ hasText: "Uptime" })).toHaveCount(0);
    await grid.getByRole("button", { exact: true, name: "Columns" }).click();
    await page
      .getByRole("dialog", { name: "Servers: columns" })
      .getByRole("checkbox", { name: "Uptime" })
      .click();
    await page.keyboard.press("Escape");
    await expect(headers.filter({ hasText: "Uptime" })).toHaveCount(1);
  });

  test("all columns are back once the window is as wide as before", async ({
    page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    const grid = await openServers(page);
    const headers = grid.getByRole("columnheader");
    const shown = await headers.allTextContents();
    // Zooming in by 10 % and by 25 %, and a narrow sidebar.
    for (const width of [1309, 1152]) {
      await page.setViewportSize({ height: 900, width });
      await expect
        .poll(() => headers.allTextContents(), { message: `${width} px` })
        .not.toEqual(shown);
      await page.setViewportSize({ height: 900, width: 1440 });
      await expect
        .poll(() => headers.allTextContents(), { message: `after ${width} px` })
        .toEqual(shown);
    }
    await page.getByRole("button", { name: "Narrow the sidebar" }).click();
    await page.getByRole("button", { name: "Widen the sidebar" }).click();
    await expect.poll(() => headers.allTextContents()).toEqual(shown);
  });

  test("long texts are cut where nothing more can step aside", async ({
    page,
  }) => {
    await installConsoleApiMock(page, {
      agentListOverride: agents.map((server) => ({
        ...server,
        display_name: `${server.display_name}-with-a-name-that-goes-on-and-on`,
      })) as never,
      storedAuthSession: true,
    });
    await page.goto("/#/remote/transfers");
    await waitForConsoleShell(page);
    const grid = page.getByRole("group", { name: "Transfers data grid" });
    const table = grid.locator(".gridTable");
    await expect(rows(grid).first()).toBeVisible();
    for (const width of [880, 960, 1060]) {
      await page.setViewportSize({ height: 900, width });
      await expect
        .poll(
          () => table.evaluate((grid) => grid.scrollWidth - grid.clientWidth),
          { message: `${width} px` },
        )
        .toBeLessThan(2);
      for (const name of ["File", "Server", "State", "Time"]) {
        await expect(
          grid.getByRole("columnheader", { exact: true, name }),
        ).toBeVisible();
      }
      // Nothing is cut beside room that stays empty.
      const unused = await table.evaluate((grid) => {
        const cells = grid.querySelector("[data-row-id]")!.children;
        return (
          grid.getBoundingClientRect().right -
          cells[cells.length - 1].getBoundingClientRect().right
        );
      });
      expect(unused, `${width} px`).toBeLessThan(26);
    }
  });

  test("what stepped aside is in the details of its row", async ({ page }) => {
    await installConsoleApiMock(page, { storedAuthSession: true });
    await page.goto("/#/home");
    await waitForConsoleShell(page);
    for (const [address, column] of [
      ["alerts/all", "Kind"],
      ["config/presets", "Changed"],
      ["config/traffic", "Changed"],
    ]) {
      await page.setViewportSize({ height: 900, width: 2_300 });
      await page.goto(`/#/${address}`);
      const header = page.getByRole("columnheader", {
        exact: true,
        name: column,
      });
      await expect(header, address).toBeVisible();
      const row = rows(page.locator(".consoleDataGrid")).first();
      const place = await header.evaluate((cell) =>
        [...cell.parentElement!.children].indexOf(cell),
      );
      const value = await row.locator(":scope > *").nth(place).innerText();
      expect(value.trim(), address).not.toMatch(/^–?$/);
      await page.setViewportSize({ height: 900, width: 1_024 });
      await expect(header, address).toHaveCount(0);
      await row.locator(".gridPrimary").click({ position: { x: 4, y: 12 } });
      await expect(page.getByRole("dialog"), address).toContainText(value);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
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
    // Back from one of them leads to this page again.
    await rows(grid).nth(2).getByRole("link").first().click();
    await expect(page).toHaveURL(/#\/server\//);
    await page.goBack();
    await expect(grid).toContainText("26–50 of 60");
    // A search starts at its first result, not on page two.
    await search(page).fill("role:edge");
    await expect(grid).toContainText("1–25 of 30");
    await page.reload();
    await waitForConsoleShell(page);
    await expect(rows(grid)).toHaveCount(25);
  });

  test("another page, search or order starts at the first row", async ({
    page,
  }) => {
    const grid = await openServers(page);
    const scrolled = () =>
      grid.locator(".gridTable").evaluate((table) => table.scrollTop);
    const scrollDown = async () => {
      await grid
        .locator(".gridTable")
        .evaluate((table) => table.scrollTo({ top: 400 }));
      expect(await scrolled()).toBeGreaterThan(0);
    };
    await grid.getByLabel(/rows per page/i).selectOption("25");
    await expect(rows(grid)).toHaveCount(25);
    await scrollDown();
    await grid.getByRole("button", { name: /next page/i }).click();
    await expect(grid).toContainText("26–50 of 60");
    expect(await scrolled()).toBe(0);
    await scrollDown();
    await search(page).fill("role:edge");
    await expect(grid).toContainText("1–25 of 30");
    expect(await scrolled()).toBe(0);
    await scrollDown();
    await grid
      .getByRole("columnheader", { name: /^Server/ })
      .getByRole("button")
      .first()
      .click();
    await expect.poll(scrolled).toBe(0);
  });

  test("only Back leads to the page somebody was on", async ({ page }) => {
    const grid = await openServers(page);
    await grid.getByLabel(/rows per page/i).selectOption("25");
    await grid.getByRole("button", { name: /next page/i }).click();
    await expect(grid).toContainText("26–50 of 60");
    await rows(grid).nth(2).getByRole("link").first().click();
    await expect(page).toHaveURL(/#\/server\//);
    await page.goBack();
    await expect(grid).toContainText("26–50 of 60");
    // The newest or the worst come first, so without the search they do again.
    await search(page).fill("role:edge");
    await expect(grid).toContainText("1–25 of 30");
    await search(page).fill("");
    await expect(grid).toContainText("1–25 of 60");
  });

  test("the name of a button takes no click away from what it covers", async ({
    page,
  }) => {
    const grid = await openServers(page);
    const terminal = (index: number) =>
      rows(grid).nth(index).getByRole("button", { name: /^Terminal: / });
    await terminal(3).hover();
    const name = page.locator(".tooltip");
    await expect(name).toBeVisible();
    const above = (await terminal(2).boundingBox())!;
    const box = (await name.boundingBox())!;
    const point = {
      x: above.x + above.width / 2,
      y: above.y + above.height / 2,
    };
    // It does lie on the same button of the row above.
    expect(box.x).toBeLessThan(point.x);
    expect(box.x + box.width).toBeGreaterThan(point.x);
    expect(box.y).toBeLessThan(above.y + above.height);
    const id = await rows(grid).nth(2).getAttribute("data-row-id");
    await page.mouse.click(point.x, point.y);
    await expect(page).toHaveURL(new RegExp(`#/server/${id}/terminal$`));
  });

  test("the controls of a row are called after what it is about", async ({
    page,
  }) => {
    const controls = (within: Locator) =>
      within
        .locator("input[type=checkbox], .gridRowActions button")
        .evaluateAll((all) =>
          all.map((control) => control.getAttribute("aria-label")),
        );
    const grid = await openServers(page);
    const server = rows(grid).first();
    const [name] = /fleet-\S+ \(\S+\)/.exec(await server.innerText())!;
    const named = await controls(server);
    expect(named.length).toBeGreaterThan(2);
    for (const label of named) expect(label).toContain(name);

    // A job says what it is and which one, never what it runs.
    await page.goto("/#/jobs");
    const job = page.locator("[data-row-id]").first();
    await expect(job).toBeVisible();
    expect(await controls(job)).toContain("Select Command 55555555");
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

test.describe("with a touch screen", () => {
  test.use({ hasTouch: true, viewport: { height: 820, width: 1180 } });

  test("the larger buttons of a row cover nothing, and all of them show", async ({
    isMobile,
    page,
  }) => {
    test.skip(isMobile, "phones show cards instead of a table");
    const grid = await openServers(page);
    const row = rows(grid).first();
    const buttons = (await row.locator(".gridRowActions").boundingBox())!;
    const cells = await row
      .locator(".gridCell:not(.gridRowMenu)")
      .evaluateAll((all) =>
        all.map((cell) => cell.getBoundingClientRect().right),
      );
    expect(buttons.x).toBeGreaterThanOrEqual(Math.max(...cells) - 1);
    const table = (await grid.locator(".gridTable").boundingBox())!;
    expect(buttons.x + buttons.width).toBeLessThanOrEqual(
      table.x + table.width,
    );
    const button = row.getByRole("button").first();
    expect((await button.boundingBox())!.width).toBeGreaterThanOrEqual(36);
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
