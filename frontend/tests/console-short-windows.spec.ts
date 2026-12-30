import { expect, test, type Locator, type Page } from "@playwright/test";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import {
  fillUnlockDialog,
  unlockPrivilegeFromTop,
  waitForConsoleShell,
  waitForPageReady,
} from "./support/consoleNavigation";
import { installRemoteServers } from "./support/remoteServerMock";
import { openAt } from "./support/runHelpers";
import { manyServers } from "./support/serverFixtures";
import { selectServers } from "./support/serverHelpers";

// Intersection with the viewport alone misses sticky controls in front of a field.
async function reachable(target: Locator) {
  await expect(target).toBeInViewport({ ratio: 0.99 });
  await expect
    .poll(() =>
      target.evaluate((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return element.contains(
          document.elementFromPoint(x + width / 2, y + height / 2),
        );
      }),
    )
    .toBe(true);
}

test("keyboard focus follows every server link past the overflow menu in both directions", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openAt(page, "#/server/agent-sfo-01");
  const links = page.locator(".pageObjectTabs").getByRole("link");
  await expect(links.last()).toHaveText("Activity");
  const tabs = await links.all();
  await tabs[0].focus();
  for (const tab of tabs.slice(1)) {
    await page.keyboard.press("Tab");
    await expect(tab).toBeFocused();
    await reachable(tab);
  }
  for (const tab of tabs.slice(0, -1).reverse()) {
    await page.keyboard.press("Shift+Tab");
    await expect(tab).toBeFocused();
    await reachable(tab);
  }
});

test("traffic choices stay above Review while tabbing and open their value in place", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openAt(page, "#/config/change/traffic");
  const field = (name: string) => page.getByLabel(name, { exact: true });
  await reachable(field("Port speed"));
  await field("Product").focus();
  for (const name of ["Price", "Renews on", "Port speed", "Traffic quota"]) {
    await page.keyboard.press("Tab");
    await expect(field("About " + name)).toBeFocused();
    await reachable(field("About " + name));
    await page.keyboard.press("Tab");
    await expect(field(name)).toBeFocused();
    await reachable(field(name));
  }
  await field("Traffic quota").selectOption("set");
  const amount = field("Traffic quota, new value");
  await expect(amount).toBeFocused();
  await reachable(amount);
  await amount.fill("7");
  await expect(field("Port speed")).toHaveValue("keep");
});

function shortWindow(page: Page, isMobile: boolean) {
  return page.setViewportSize(
    isMobile ? { width: 568, height: 320 } : { width: 960, height: 480 },
  );
}

test("the file browser can unlock, open a folder and edit below a tall server header", async ({
  isMobile,
  page,
}) => {
  await shortWindow(page, isMobile);
  await installConsoleApiMock(page, { storedAuthSession: true });
  await installRemoteServers(page);
  await page.goto("/?path=/srv/app#/server/agent-sfo-01/files");
  await waitForConsoleShell(page);
  await waitForPageReady(page);
  const unlock = page
    .locator(".pageBody")
    .getByRole("button", { name: "Unlock", exact: true });
  await unlock.scrollIntoViewIfNeeded();
  await reachable(unlock);
  await unlock.click();
  await fillUnlockDialog(page);
  const file = page.locator('[data-row-id$="/app.py"]');
  await file.scrollIntoViewIfNeeded();
  await reachable(file);
  await file.click();
  const text = page.locator(".cm-content");
  await expect(text).toContainText("import http.server");
  await text.scrollIntoViewIfNeeded();
  await text.click();
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("# a draft");
  await expect(text).toContainText("# a draft");
  const close = page.getByRole("button", { name: "Close the file" });
  await close.scrollIntoViewIfNeeded();
  await reachable(close);
});

test("the prompt and terminal controls are usable after rotation with or without full window", async ({
  isMobile,
  page,
}) => {
  await openAt(page, "#/server/agent-sfo-01/terminal");
  const screen = page.locator(".xterm-screen");
  await expect(screen).toContainText("ready");
  await shortWindow(page, isMobile);
  const full = page.getByRole("button", { name: "Full window", exact: true });
  await page
    .getByRole("main")
    .evaluate((el) => (el.scrollTop = el.scrollHeight));
  await reachable(full);
  await expect(screen).toBeInViewport({ ratio: 0.99 });
  // At least the prompt and several previous lines should fit at the default font.
  await expect
    .poll(() => screen.locator(".xterm-rows > div").count())
    .toBeGreaterThanOrEqual(5);
  if (isMobile)
    await reachable(page.getByRole("button", { name: "Ctrl", exact: true }));
  await full.click();
  await expect(screen).toBeInViewport({ ratio: 0.99 });
  await page.getByRole("button", { name: "Leave full window" }).click();
  await expect(screen).toContainText("ready");
});

test("the operator can inspect individual hosts before continuing a paused job", async ({
  isMobile,
  page,
}) => {
  await shortWindow(page, isMobile);
  await openAt(page, "#/job/55555555-aaaa-4bbb-8ccc-dddddddddddd");
  await expect(
    page.getByRole("button", { name: "Continue", exact: true }),
  ).toBeVisible();
  const find = page.getByLabel("Find a server or output");
  await find.focus();
  await reachable(find);
  await find.fill("edge-sfo");
  const target = page.locator("[data-server='agent-sfo-01']");
  await expect(target).toHaveCount(1);
  await target.focus();
  await reachable(target);
  await target.press("Enter");
  await expect(page.getByRole("dialog")).toContainText("edge-sfo-01");
});

test("a multiline configuration patch keeps its next lines above Review", async ({
  page,
}) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await openAt(page, "#/config/change/text");
  const field = page.getByLabel("Changes as text", { exact: true });
  await field.focus();
  // Native scrolling can show just the first line and put the rest behind Review.
  await expect(field).toBeInViewport({ ratio: 0.75 });
  await expect
    .poll(() =>
      field.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const fourLines = parseFloat(getComputedStyle(element).lineHeight) * 4;
        return (
          document.elementFromPoint(
            rect.x + rect.width / 2,
            rect.top + fourLines,
          ) === element
        );
      }),
    )
    .toBe(true);
  await page.keyboard.type(
    "# local change\n# test on this server\n# keep the default\n# last line",
  );
  await expect(field).toHaveValue(/# last line$/);
});

test("tabbing into a scheduled command reveals more than the first line", async ({
  page,
}) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await openAt(page, "#/automation/schedules/new");
  const editor = page.getByRole("dialog");
  await editor
    .getByRole("button", { name: "Saved command", exact: true })
    .focus();
  await page.keyboard.press("Tab");
  const command = editor.getByLabel("Command", { exact: true });
  await expect(command).toBeFocused();
  await reachable(command);
});

test("the selected list keeps its search, actions and focused rows reachable after scrolling", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openAt(page, "#/servers", {
    agentListOverride: manyServers(25) as never,
  });
  const main = page.getByRole("main");
  const rows = main.locator(".gridBody [data-row-id]");
  await rows.first().getByRole("checkbox").check();
  await rows.nth(1).getByRole("checkbox").check();
  const search = main.getByRole("combobox", { name: "Search servers" });
  const update = main
    .getByRole("toolbar", { name: "Selection" })
    .getByRole("button", { name: "Update agents…" });
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [568, 320],
  ]) {
    await page.setViewportSize({ width, height });
    await main.evaluate(
      (element) => (element.scrollTop = element.scrollHeight),
    );
    await reachable(update);
    await reachable(search);
    const position = await main.evaluate((element) => element.scrollTop);
    expect(position).toBeGreaterThan(0);
    await search.focus();
    await expect(search).toBeFocused();
    await reachable(search);
    expect(await main.evaluate((element) => element.scrollTop)).toBe(position);
    // Walk back through multiple cards, including links, actions and checkboxes.
    await rows.last().getByRole("checkbox").focus();
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Shift+Tab");
      await reachable(main.locator(".gridBody :focus"));
    }
  }
});

test("Set up stages opens on the delivery order with the first server in reach", async ({
  page,
  isMobile,
}) => {
  await shortWindow(page, isMobile);
  await openAt(page, "#/servers");
  await unlockPrivilegeFromTop(page);
  await selectServers(page, ["agent-sfo-01", "agent-fra-02"]);
  await page
    .getByRole("toolbar", { name: "Selection" })
    .getByRole("button", { name: "Update agents…" })
    .click();
  await page.getByRole("button", { name: "Set up stages" }).click();
  const stages = page.getByRole("button", { name: "In stages", exact: true });
  const first = page.getByLabel("First server", { exact: true });
  await expect(first.locator("option")).toHaveCount(2);
  await reachable(stages);
  await reachable(first);
  await reachable(page.getByLabel("Then at a time", { exact: true }));
  await reachable(page.getByLabel("Wait in between", { exact: true }));
  await expect(stages).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(first).toBeFocused();
  await reachable(first);
  await first.selectOption("agent-sfo-01");
  await page.keyboard.press("Tab");
  await reachable(page.getByRole("checkbox", { name: /Wait for me after/ }));
});
