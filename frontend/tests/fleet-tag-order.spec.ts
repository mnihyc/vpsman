import { expect, test, type Locator, type Page } from "@playwright/test";
import type { TagOrderState } from "../src/types";
import { problemsAtRest } from "./support/accessHelpers";
import { unlockPrivilegeFromTop } from "./support/consoleNavigation";
import {
  forgetRequests,
  openConsole,
  sent,
  toast,
  visit,
  type MockOptions,
} from "./support/serverHelpers";

/** The order tags are shown in: moved here, saved once, for everybody. */

const names = [
  "provider:Zeta",
  "provider:A10",
  "provider:A2",
  "maintenance",
  "country:US",
  "country:DE",
  "provider:Beta",
  "provider:Alpha",
  "backup",
];
const ORDER = "/api/v1/tags/order";

function savedOrder(ordered: string[]): TagOrderState {
  return {
    namespace_natural_sort_enabled: false,
    tags: ordered.map((name, displayOrder) => ({
      clients: [],
      display_order: displayOrder,
      name,
    })),
  };
}

async function openTags(page: Page, options: MockOptions = {}) {
  await openConsole(page, "#/servers/tags", {
    tagOrderStateOverride: savedOrder(names),
    ...options,
  });
  await expect(handle(page, "maintenance")).toBeVisible();
}

const handle = (page: Page, name: string) =>
  page.getByRole("button", { exact: true, name: `Move ${name}` });
/** Tags with the same word before the colon can form more than one group. */
const groupHandle = (page: Page, word: string) =>
  page.getByRole("button", { exact: true, name: `Move the group ${word}` });
const sortByName = (page: Page) =>
  page.getByRole("switch", { name: "Sort by name inside each group" });
const unsaved = (page: Page) =>
  page.getByRole("region", { name: "Unsaved changes" });
const saves = (page: Page) => sent(page, "tagOrderUpdates");

/** The tags in the order they are on the page; groups are left out. */
async function shownTags(page: Page): Promise<string[]> {
  const labels = await page
    .getByRole("list", { exact: true, name: "Tags" })
    .getByRole("button", { name: /^Move (?!the group )/ })
    .evaluateAll((handles) =>
      handles.map((own) => own.getAttribute("aria-label") ?? ""),
    );
  return labels.map((label) => label.replace(/^Move /, ""));
}

async function center(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("There is nothing to move here");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function dragWithMouse(page: Page, from: Locator, to: Locator) {
  const [start, end] = [await center(from), await center(to)];
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 12 });
  await page.mouse.up();
}

/** What somebody else has saved meanwhile; the next read brings it. */
async function saveElsewhere(page: Page, ordered: string[]) {
  await page.evaluate(
    (state) =>
      (
        window as unknown as {
          __vpsmanSetTagOrderState: (next: TagOrderState) => void;
        }
      ).__vpsmanSetTagOrderState(state),
    savedOrder(ordered),
  );
}

/** Reads the tags again, as every new tag does. */
async function createTag(page: Page, name: string) {
  await page.getByRole("button", { name: "Create tag" }).click();
  const dialog = page.getByRole("dialog", { name: "Create tag" });
  await dialog.getByLabel("Name").fill(name);
  await dialog.getByRole("button", { name: "Create tag" }).click();
}

test("sorting by name is a draft until it is saved, with exactly one request", async ({
  page,
}) => {
  await openTags(page);
  await forgetRequests(page);
  await expect(unsaved(page)).toHaveCount(0);

  await sortByName(page).click();
  await expect(unsaved(page)).toBeVisible();
  // The groups stay where they are; only their tags are sorted.
  const sorted = [
    "provider:A2",
    "provider:A10",
    "provider:Zeta",
    "maintenance",
    "country:DE",
    "country:US",
    "provider:Alpha",
    "provider:Beta",
    "backup",
  ];
  expect(await shownTags(page)).toEqual(sorted);
  expect(await saves(page)).toHaveLength(0);

  await unsaved(page).getByRole("button", { name: "Save order" }).click();
  await expect(toast(page)).toContainText("Order saved");
  await expect(unsaved(page)).toHaveCount(0);
  await expect(sortByName(page)).toBeChecked();
  expect(await saves(page)).toEqual([
    { namespace_natural_sort_enabled: true, ordered_tags: sorted },
  ]);
  // The answer is the new order; it is not read a second time.
  expect(await orderRequests(page)).toEqual(["PUT"]);
});

test("a finger moves a tag instead of scrolling the page", async ({
  isMobile,
  page,
}) => {
  test.skip(!isMobile, "needs a touch screen");
  await openTags(page);
  expect(await problemsAtRest(page)).toEqual([]);
  const start = await center(handle(page, "maintenance"));
  const end = await center(handle(page, "provider:Zeta"));
  const touch = await page.context().newCDPSession(page);
  const send = (type: string, y?: number) =>
    touch.send("Input.dispatchTouchEvent", {
      touchPoints: y === undefined ? [] : [{ x: start.x, y }],
      type,
    } as never);
  await send("touchStart", start.y);
  for (let step = 1; step <= 10; step += 1) {
    await send("touchMove", start.y + ((end.y - start.y) * step) / 10);
  }
  await send("touchEnd");
  await expect(unsaved(page)).toBeVisible();
  expect((await shownTags(page)).indexOf("maintenance")).toBeLessThan(3);
  expect(await saves(page)).toHaveLength(0);
});

test.describe("on a wide screen", () => {
  test.beforeEach(({ isMobile }) => {
    test.skip(isMobile, "the same order and requests on every width");
  });

  test("closed groups stay closed, and new ones are open", async ({ page }) => {
    test.slow(); // Loads the console twice.
    await openTags(page);
    const providers = page.getByRole("button", { name: /^provider/ });
    await expect(providers).toHaveCount(2);
    await providers.first().click();
    await expect(handle(page, "provider:Zeta")).toHaveCount(0);
    await expect(handle(page, "country:US")).toBeVisible();

    await visit(page, "#/home");
    await visit(page, "#/servers/tags");
    await expect(providers.first()).toHaveAttribute("aria-expanded", "false");
    await expect(handle(page, "provider:Zeta")).toHaveCount(0);
    await expect(handle(page, "country:US")).toBeVisible();

    await page.getByRole("button", { name: "Close all groups" }).click();
    await expect(handle(page, "country:US")).toHaveCount(0);
    await page.getByRole("button", { name: "Open all groups" }).click();
    await expect(handle(page, "provider:Zeta")).toBeVisible();

    await unlockPrivilegeFromTop(page);
    await saveElsewhere(page, [...names, "region:apac", "region:emea"]);
    await createTag(page, "region:emea");
    await expect(handle(page, "region:apac")).toBeVisible();
  });

  test("Discard goes back to the saved order without a request", async ({
    page,
  }) => {
    await openTags(page);
    await page
      .getByRole("button", { name: "Actions for the group provider" })
      .first()
      .click();
    await page.getByRole("menuitem", { name: "Sort by name" }).click();
    expect((await shownTags(page)).slice(0, 4)).toEqual([
      "provider:A2",
      "provider:A10",
      "provider:Zeta",
      "maintenance",
    ]);
    // Only that one group.
    expect((await shownTags(page)).slice(6, 8)).toEqual([
      "provider:Beta",
      "provider:Alpha",
    ]);
    await sortByName(page).click();
    await unsaved(page).getByRole("button", { name: "Discard" }).click();
    await expect(unsaved(page)).toHaveCount(0);
    await expect(sortByName(page)).not.toBeChecked();
    expect(await shownTags(page)).toEqual(names);
    expect(await saves(page)).toHaveLength(0);
  });

  test("a failed save keeps the draft and can be repeated", async ({
    page,
  }) => {
    await openTags(page, { tagOrderUpdateFailure: true });
    await sortByName(page).click();
    const save = unsaved(page).getByRole("button", { name: "Save order" });
    await save.click();
    await expect(unsaved(page).getByRole("alert")).toContainText(
      "The order was not saved.",
    );
    await expect(sortByName(page)).toBeChecked();
    await save.click();
    await expect.poll(async () => (await saves(page)).length).toBe(2);
    expect((await saves(page))[1]).toEqual((await saves(page))[0]);
  });

  test("nothing moves while the order is being saved", async ({ page }) => {
    await openTags(page, { tagOrderUpdateDelayMs: 1_500 });
    await sortByName(page).click();
    await unsaved(page).getByRole("button", { name: "Save order" }).click();
    await expect(sortByName(page)).toBeDisabled();
    await expect(
      unsaved(page).getByRole("button", { name: "Discard" }),
    ).toBeDisabled();
    await expect(handle(page, "maintenance")).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await expect(toast(page)).toContainText("Order saved");
    await expect(sortByName(page)).toBeEnabled();
    expect(await saves(page)).toHaveLength(1);
  });

  test("an older answer that arrives after saving does not undo it", async ({
    page,
  }) => {
    await openTags(page, { tagOrderUpdateDelayMs: 2_500 });
    await unlockPrivilegeFromTop(page);
    await forgetRequests(page);
    await sortByName(page).click();
    await unsaved(page).getByRole("button", { name: "Save order" }).click();
    await page.evaluate(() =>
      (
        window as unknown as { __vpsmanGateNextTagOrderGet: () => void }
      ).__vpsmanGateNextTagOrderGet(),
    );
    // Reads the order while the new one is on its way.
    await createTag(page, "region:apac");
    await expect.poll(() => orderRequests(page)).toEqual(["PUT", "GET"]);
    await expect(toast(page)).toContainText("Order saved");
    await page.evaluate(() =>
      (
        window as unknown as { __vpsmanReleaseTagOrderGet: () => void }
      ).__vpsmanReleaseTagOrderGet(),
    );
    await expect
      .poll(async () => (await sent(page, "tagOrderReads")).length)
      .toBeGreaterThan(1);
    await expect(toast(page)).toContainText("region:apac created");
    await expect(sortByName(page)).toBeChecked();
    await expect(unsaved(page)).toHaveCount(0);
    expect((await shownTags(page)).slice(0, 2)).toEqual([
      "provider:A2",
      "provider:A10",
    ]);
  });

  test("the arrow keys move a tag, and the draft waits to be saved", async ({
    page,
  }) => {
    await openTags(page);
    await handle(page, "provider:Zeta").focus();
    await page.keyboard.press("Space");
    // The library measures the rows once it has picked one up.
    await expect(
      page.getByRole("status").filter({ hasText: "Picked up provider:Zeta." }),
    ).toHaveCount(1);
    await page.waitForTimeout(100);
    await page.keyboard.press("ArrowDown");
    await expect(
      page.getByRole("status").filter({
        hasText: "Drop to move provider:Zeta to the place of provider:A10.",
      }),
    ).toHaveCount(1);
    await page.keyboard.press("Space");
    await expect(unsaved(page)).toBeVisible();
    expect((await shownTags(page)).slice(0, 3)).toEqual([
      "provider:A10",
      "provider:Zeta",
      "provider:A2",
    ]);
    expect(await saves(page)).toHaveLength(0);
  });

  test("the menu moves a tag by one place, and says where the end is", async ({
    page,
  }) => {
    await openTags(page);
    const menu = async (item: string) => {
      await page
        .getByRole("button", { exact: true, name: "Actions for backup" })
        .click();
      return page.getByRole("menuitem", { name: item });
    };
    await expect(await menu("Move down")).toContainText(
      "It is already the last",
    );
    await page.keyboard.press("Escape");
    await (await menu("Move up")).click();
    expect(await shownTags(page)).toEqual([
      ...names.slice(0, 6),
      "backup",
      "provider:Beta",
      "provider:Alpha",
    ]);

    await page.getByRole("searchbox", { name: "Search tags" }).fill("back");
    await expect(handle(page, "backup")).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await expect(await menu("Move up")).toContainText(
      "Clear the search to move tags",
    );
  });

  test("a group is dragged as a whole", async ({ page }) => {
    await openTags(page);
    await page.getByRole("button", { name: "Close all groups" }).click();
    await dragWithMouse(
      page,
      groupHandle(page, "country"),
      groupHandle(page, "provider").first(),
    );
    await expect(unsaved(page)).toBeVisible();
    expect(await saves(page)).toHaveLength(0);
    await page.getByRole("button", { name: "Open all groups" }).click();
    expect((await shownTags(page)).slice(0, 5)).toEqual([
      "country:US",
      "country:DE",
      "provider:Zeta",
      "provider:A10",
      "provider:A2",
    ]);
  });

  test("a draft takes over new tags and keeps what was moved", async ({
    page,
  }) => {
    await openTags(page);
    await unlockPrivilegeFromTop(page);
    await page.getByRole("button", { name: "Close all groups" }).click();
    await dragWithMouse(
      page,
      handle(page, "maintenance"),
      groupHandle(page, "country"),
    );
    await expect(unsaved(page)).toBeVisible();

    await saveElsewhere(page, [...names, "provider:C"]);
    await createTag(page, "provider:C");
    await page.getByRole("button", { name: "Open all groups" }).click();
    await expect(handle(page, "provider:C")).toBeVisible();
    const merged = [
      "provider:Zeta",
      "provider:A10",
      "provider:A2",
      "country:US",
      "country:DE",
      "maintenance",
      "provider:Beta",
      "provider:Alpha",
      "provider:C",
      "backup",
    ];
    expect(await shownTags(page)).toEqual(merged);
    expect(await saves(page)).toHaveLength(0);

    await unsaved(page).getByRole("button", { name: "Save order" }).click();
    await expect(unsaved(page)).toHaveCount(0);
    expect(await saves(page)).toEqual([
      { namespace_natural_sort_enabled: false, ordered_tags: merged },
    ]);
  });
});

/** Methods of all requests about the order since they were last forgotten. */
function orderRequests(page: Page): Promise<string[]> {
  return page.evaluate(
    (path) =>
      (
        (
          window as typeof window & {
            __vpsmanFetchRequests?: Array<{ method: string; url: string }>;
          }
        ).__vpsmanFetchRequests ?? []
      ).flatMap(({ method, url }) =>
        new URL(url, window.location.href).pathname === path ? [method] : [],
      ),
    ORDER,
  );
}
