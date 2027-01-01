import { expect, test, type Page } from "@playwright/test";
import {
  GRE,
  SFO,
  WATCHED,
  button,
  choice,
  dialog,
  expectRows,
  openFromSidebar,
  searchBox,
} from "./support/networkHelpers";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import { pageProblems } from "./support/pageChecks";
import { goTo, reload, toast, visit } from "./support/serverHelpers";

/** The map: servers, the tunnels between them, and the list beside it. */

/** The mock knows the live state of one tunnel only. Here both have one. */
async function openMap(page: Page, address: string) {
  await installConsoleApiMock(page, { storedAuthSession: true });
  await page.addInitScript(
    ([known, added]) => {
      const original = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const response = await original(input, init);
        const url = input instanceof Request ? input.url : String(input);
        if (!/topology-graph(\?|$)/.test(url)) return response;
        const graph = (await response.json()) as {
          edges: Array<Record<string, unknown>>;
        };
        const like = graph.edges.find(({ plan_id }) => plan_id === known);
        const edges = [
          ...graph.edges,
          { ...like, health: "healthy", id: added, plan_id: added },
        ];
        return new Response(JSON.stringify({ ...graph, edges }), {
          headers: { "Content-Type": "application/json" },
        });
      };
    },
    [GRE.id, WATCHED.id],
  );
  await visit(page, address);
}

function map(page: Page) {
  return page.getByRole("group", { name: "Map of servers and tunnels" });
}

/**
 * A tunnel or a server on the map, by the start of what is written on it. Count
 * tunnels instead of asking whether they are visible: a single one is a level
 * line, and Playwright calls a box without height hidden.
 */
function drawn(page: Page, name: string) {
  return map(page).getByRole("button", { name: new RegExp(`^${name}`) });
}

function side(page: Page) {
  return page.getByRole("complementary", { name: "Tunnels" });
}

async function placeOf(page: Page, name: string) {
  const box = await drawn(page, name).boundingBox();
  if (!box) throw new Error(`${name} is not on the map`);
  return { x: Math.round(box.x), y: Math.round(box.y) };
}

test.describe("on a desk", () => {
  test.beforeEach(({ isMobile }) => {
    test.skip(isMobile, "a phone starts with the list");
  });

  test("a tunnel is named with its routing cost and opens beside the map", async ({
    page,
  }) => {
    await openMap(page, "#/network/map");
    await expect(drawn(page, "sfo-fra-gre · 14")).toHaveAttribute(
      "data-state",
      "problem",
    );
    await expect(drawn(page, "external-openvpn-observed")).toHaveAttribute(
      "data-state",
      "healthy",
    );
    await drawn(page, "sfo-fra-gre").press("Enter");
    await expect(page).toHaveURL(new RegExp(`tunnel=${GRE.id}`));
    await expect(drawn(page, "sfo-fra-gre")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const panel = side(page);
    await expect(panel).toContainText("Ping fails from core-fra-02");
    await expect(button(panel, "Ping")).toBeVisible();
    expect(await pageProblems(page)).toEqual([]);
    await button(panel, "All tunnels").click();
    await expect(page).not.toHaveURL(/tunnel=/);
    await expect(panel).toContainText("external-openvpn-observed");
  });

  test("what is chosen stays chosen through a reload and the way back", async ({
    page,
  }) => {
    await openMap(page, "#/network/map");
    await side(page)
      .getByRole("button", { name: /external-openvpn/ })
      .click();
    const address = new RegExp(`tunnel=${WATCHED.id}`);
    await expect(page).toHaveURL(address);
    await reload(page);
    await expect(drawn(page, "external-openvpn")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await side(page).getByRole("link", { name: "Open tunnel" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: /external-openvpn/ }),
    ).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(address);
  });

  test("a server that has no tunnel never shows another one in its place", async ({
    page,
  }) => {
    await openMap(page, `?server=agent-without-tunnels#/network/map`);
    await expect(side(page)).toContainText("This server was deleted.");
    await expect(side(page)).toContainText("No tunnel of this server is on");
    await expect(map(page).locator('[aria-pressed="true"]')).toHaveCount(0);

    await drawn(page, "edge-sfo-01").press("Enter");
    await expect(page).toHaveURL(new RegExp(`server=${SFO}`));
    await expect(side(page)).toContainText("sfo-fra-gre");
    expect(await pageProblems(page)).toEqual([]);
    await button(side(page), "New tunnel").click();
    await expect(page).toHaveURL(/#\/network\/tunnels\/new$/);
    await expect(
      page.getByRole("combobox", { exact: true, name: "First server" }),
    ).toHaveValue(/edge-sfo-01/);
  });

  test("the filter and the state narrow the map and the list together", async ({
    page,
  }) => {
    await openMap(page, "#/network/map");
    const words = page.getByRole("combobox", { name: "Filter the map" });
    await words.fill("openvpn");
    await expect(drawn(page, "sfo-fra-gre")).toHaveCount(0);
    await expect(drawn(page, "external-openvpn-observed")).toHaveCount(1);
    await expect(side(page)).not.toContainText("sfo-fra-gre");
    await words.fill("");
    await choice(page, "Show", /^Problems/).click();
    await expect(page).toHaveURL(/#\/network\/map\/problems$/);
    await expect(drawn(page, "external-openvpn-observed")).toHaveCount(0);
    await choice(page, "Show", /^Not confirmed/).click();
    await expect(page.locator(".netMapBody")).toContainText(
      "No tunnel is in this state",
    );
    await button(page, "Show all tunnels").click();
    await expect(drawn(page, "sfo-fra-gre")).toHaveCount(1);

    await drawn(page, "sfo-fra-gre").press("Enter");
    await button(side(page), "Show only this one").click();
    await expect(drawn(page, "external-openvpn-observed")).toHaveCount(0);
    await button(page, "Only sfo-fra-gre").click();
    await expect(drawn(page, "external-openvpn-observed")).toHaveCount(1);
  });

  test("the list and the map ask the same question", async ({ page }) => {
    await openMap(page, "#/network/tunnels");
    await choice(page, "Show", /^Problems/).click();
    await searchBox(page, "Tunnels").fill("sfo");
    await openFromSidebar(page, "Network", "Map");
    await expect(page).toHaveURL(/#\/network\/map\/problems$/);
    const words = page.getByRole("combobox", { name: "Filter the map" });
    await expect(words).toHaveValue("sfo");
    await expect(drawn(page, "sfo-fra-gre")).toHaveCount(1);
    await expect(drawn(page, "external-openvpn-observed")).toHaveCount(0);

    await words.fill("");
    await choice(page, "Show", /^Healthy/).click();
    await openFromSidebar(page, "Network", "Tunnels");
    await expect(page).toHaveURL(/#\/network\/tunnels\/healthy$/);
    await expectRows(page, "Tunnels", [WATCHED.id]);
    // The map has nothing for tunnels that are off. They come back here.
    await choice(page, "Show", /^Off/).click();
    await openFromSidebar(page, "Network", "Map");
    await expect(page).toHaveURL(/#\/network\/map$/);
    await expect(drawn(page, "sfo-fra-gre")).toHaveCount(1);
    await openFromSidebar(page, "Network", "Tunnels");
    await expect(page).toHaveURL(/#\/network\/tunnels\/off$/);

    // Back shows every step as it was.
    await page.goBack();
    await expect(page).toHaveURL(/#\/network\/map$/);
    await page.goBack();
    await page.goBack();
    await expect(page).toHaveURL(/#\/network\/tunnels\/healthy$/);
    await page.goBack();
    await page.goBack();
    await expect(page).toHaveURL(/#\/network\/map\/problems$/);
    await page.goBack();
    await expect(page).toHaveURL(/#\/network\/tunnels\/problems$/);
    await expect(searchBox(page, "Tunnels")).toHaveValue("sfo");
  });

  test("the search understands the same words as the list", async ({
    page,
  }) => {
    await openMap(page, "#/network/map");
    const words = page.getByRole("combobox", { name: "Filter the map" });
    await words.fill("sfo && !openvpn");
    await expect(drawn(page, "sfo-fra-gre")).toHaveCount(1);
    await expect(drawn(page, "external-openvpn-observed")).toHaveCount(0);
    await words.fill("country:de");
    await expect(drawn(page, "sfo-fra-gre")).toHaveCount(1);
    await words.fill("sfo &&");
    await words.blur();
    await expect(page.locator(".netCanvas")).toContainText(
      "Write a condition after && or ||.",
    );
  });

  test("servers can be moved by hand and by key, stay there, and go back", async ({
    page,
  }) => {
    await openMap(page, "#/network/map");
    const before = await placeOf(page, "edge-sfo-01");
    const box = await drawn(page, "edge-sfo-01").boundingBox();
    if (!box) throw new Error("The server is not on the map");
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 60, from.y + 40, { steps: 6 });
    await page.mouse.up();
    const after = await placeOf(page, "edge-sfo-01");
    expect(after).not.toEqual(before);
    // Moving a server is not choosing it.
    await expect(page).not.toHaveURL(/server=/);

    await drawn(page, "edge-sfo-01").press("ArrowLeft");
    // The frame of a focused server is a little wider.
    await drawn(page, "edge-sfo-01").blur();
    const arranged = await placeOf(page, "edge-sfo-01");
    expect(arranged.x).toBeLessThan(after.x);
    // Looking at another part of the map moves no server.
    await button(page, "Zoom in").click();
    await button(page, "Reset the view").click();
    expect(await placeOf(page, "edge-sfo-01")).toEqual(arranged);
    await reload(page);
    await expect(drawn(page, "edge-sfo-01")).toHaveCount(1);
    await expect.poll(() => placeOf(page, "edge-sfo-01")).toEqual(arranged);

    await button(page, "Put them back").click();
    expect(await placeOf(page, "edge-sfo-01")).toEqual(before);
    await toast(page).getByRole("button", { name: "Undo" }).click();
    expect(await placeOf(page, "edge-sfo-01")).toEqual(arranged);
  });

  test("a tunnel that is off leaves the map, not the list of tunnels", async ({
    page,
  }) => {
    await openMap(page, `#/network/tunnel/${WATCHED.id}`);
    await button(page, "Turn off").click();
    await button(dialog(page, /^Turn off external/), "Turn off").click();
    await expect(toast(page)).toContainText("turned off");
    await goTo(page, "#/network/map");
    await expect(drawn(page, "sfo-fra-gre")).toHaveCount(1);
    await expect(drawn(page, "external-openvpn-observed")).toHaveCount(0);
    await expect(page.locator(".pageSummary")).toHaveText(
      "0 of 1 tunnel healthy",
    );
  });
});

test("a phone starts with the list and opens a tunnel over it", async ({
  isMobile,
  page,
}) => {
  test.skip(!isMobile, "only where there is no room for both");
  await openMap(page, "#/network/map");
  await expect(map(page)).toHaveCount(0);
  await page.getByRole("button", { name: /^sfo-fra-gre/ }).click();
  const sheet = dialog(page, "sfo-fra-gre");
  await expect(sheet).toContainText("Ping fails from core-fra-02");
  expect(await pageProblems(page)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await choice(page, "View", "Map").click();
  await drawn(page, "sfo-fra-gre").press("Enter");
  await expect(sheet).toBeVisible();
  await page.keyboard.press("Escape");

  // A server that was moved can be put back here too.
  const putBack = button(page, "Put them back");
  await expect(putBack).toHaveCount(0);
  const before = await placeOf(page, "edge-sfo-01");
  await drawn(page, "edge-sfo-01").press("ArrowDown");
  await drawn(page, "edge-sfo-01").blur();
  expect(await placeOf(page, "edge-sfo-01")).not.toEqual(before);
  expect(await pageProblems(page)).toEqual([]);
  await putBack.click();
  await expect.poll(() => placeOf(page, "edge-sfo-01")).toEqual(before);
});

test("compact maps keep endpoint labels and zoom above navigation in either orientation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openMap(page, "#/network/map");
  const show = page.getByRole("combobox", { name: "Show", exact: true });
  await expect(show.getByRole("option")).toHaveCount(5);
  await show.selectOption("problems");
  await expect(page).toHaveURL(/#\/network\/map\/problems$/);
  await choice(page, "View", "Map").click();
  for (const [width, height] of [
    [320, 568],
    [568, 320],
    [390, 844],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    await expect
      .poll(() =>
        page.evaluate(() => {
          const nav = document
            .querySelector(".mobileTabs")!
            .getBoundingClientRect();
          const bounds = document
            .querySelector(".netCanvas")!
            .getBoundingClientRect();
          const zoom = document
            .querySelector(".netZoom")!
            .getBoundingClientRect();
          const nodes = Array.from(
            document.querySelectorAll(".netNode,.netLabel"),
          ).map((node) => node.getBoundingClientRect());
          return (
            nodes.length >= 3 &&
            nodes.every(
              (rect) =>
                rect.width > 0 &&
                rect.top >= bounds.top &&
                rect.left >= 0 &&
                rect.right <= innerWidth &&
                rect.bottom <= nav.top &&
                (rect.bottom <= zoom.top ||
                  rect.right <= zoom.left ||
                  rect.left >= zoom.right ||
                  rect.top >= zoom.bottom),
            ) &&
            zoom.bottom <= nav.top
          );
        }),
      )
      .toBe(true);
    expect(await pageProblems(page)).toEqual([]);
  }
});
