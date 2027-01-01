import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import { pageProblems } from "./support/pageChecks";
import { gate } from "./support/requestGate";
import type { PublicMonitoringDataView } from "../src/types";
import {
  installPublicPageApiMock,
  publicClientKey,
  publicShareId,
  publicShareSecret,
} from "./support/sharedPageFixtures";

const ADDRESS = `/#/share/${publicShareId}/${publicShareSecret}`;
const DATA = `/api/v1/public/monitoring-shares/${publicShareId}/data`;

test.beforeEach(async ({ page }) => {
  await installConsoleApiMock(page);
});

/* Requests ------------------------------------------------------------------------- */

test("a visitor only asks the public API, with the key of the link", async ({
  page,
}) => {
  const requests: Array<{
    authorization: string | undefined;
    key: string | undefined;
    method: string;
    path: string;
  }> = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (!pathname.startsWith("/api/v1/")) return;
    requests.push({
      authorization: request.headers().authorization,
      key: request.headers()["x-vpsman-share-token"],
      method: request.method(),
      path: pathname,
    });
  });
  await openPage(page);
  await expect(card(page)).toBeVisible();
  expect(requests.length).toBeGreaterThanOrEqual(2);
  for (const request of requests) {
    expect(request).toMatchObject({
      authorization: undefined,
      key: publicShareSecret,
      method: "GET",
    });
    expect(request.path).toMatch(
      new RegExp(
        `^/api/v1/public/monitoring-shares/${publicShareId}/(?:bootstrap|data)$`,
      ),
    );
  }
  expect(await page.title()).toBe("Customer network view");
  const titles = await page
    .locator("[title]")
    .evaluateAll((elements) =>
      elements.map((element) => element.getAttribute("title")),
    );
  expect(titles.join()).not.toContain(publicShareSecret);
  expect(await pageProblems(page)).toEqual([]);
});

test("public card bootstrap and polling share one latest-read owner", async ({
  page,
}) => {
  await page.clock.install({ time: new Date("2026-06-02T10:02:00Z") });
  await installPublicPageApiMock(page);
  let active = 0;
  let mostActive = 0;
  let started = 0;
  const first = gate();
  await page.route(new RegExp(`${DATA}(?:\\?.*)?$`), async (route) => {
    started += 1;
    active += 1;
    mostActive = Math.max(mostActive, active);
    try {
      if (started === 1) await first.released;
      await route.fallback();
    } finally {
      active -= 1;
    }
  });
  await page.goto(ADDRESS);
  await expect.poll(() => started).toBe(1);
  // Three refreshes fall due meanwhile; one of them is worth asking for.
  await page.clock.runFor(45_000);
  expect({ active, mostActive, started }).toEqual({
    active: 1,
    mostActive: 1,
    started: 1,
  });
  first.release();
  await expect.poll(() => started).toBe(2);
  await expect.poll(() => active).toBe(0);
  expect(mostActive).toBe(1);
  await expect(card(page)).toBeVisible();
});

test("history is asked for alone and keeps the list as it was", async ({
  page,
}) => {
  await installPublicPageApiMock(page);
  const queries: URLSearchParams[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === DATA) queries.push(url.searchParams);
  });
  const histories = () => queries.filter((query) => query.has("client_key"));
  await page.goto(ADDRESS);
  await expect(card(page)).toBeVisible();
  expect(Object.fromEntries(queries[0])).toEqual({
    limit: "1000",
    offset: "0",
  });

  await card(page).click();
  const server = serverPage(page);
  await expect(server.getByRole("heading", { name: "Traffic" })).toBeVisible();
  await server.getByRole("button", { name: "Last hour" }).click();
  await expect
    .poll(() =>
      histories().map((query) => ({
        cards: query.get("include_cards"),
        key: query.get("client_key"),
        window: query.get("window"),
      })),
    )
    .toEqual([
      { cards: "false", key: publicClientKey, window: "1d" },
      // Everything there is was measured in the last minutes.
      { cards: "false", key: publicClientKey, window: "15m" },
      { cards: "false", key: publicClientKey, window: "1h" },
    ]);

  await server.getByRole("button", { exact: true, name: "Ping" }).click();
  await expect(
    server.getByRole("checkbox", { name: /Customer gateway/ }),
  ).toBeChecked();
  await server.getByRole("button", { exact: true, name: "Custom" }).click();
  const chooser = page.getByRole("dialog", { name: "Custom time range" });
  await chooser.getByLabel("From").fill("2026-06-23T15:00");
  await chooser.getByLabel("To").fill("2026-06-23T16:00");
  const before = histories().length;
  await chooser.getByRole("button", { name: "Apply range" }).click();
  await expect.poll(() => histories().length).toBe(before + 1);
  const custom = Object.fromEntries(histories().at(-1)!);
  expect(custom).toMatchObject({ include_cards: "false", window: "custom" });
  expect(Number(custom.end_unix) - Number(custom.start_unix)).toBe(3_600);

  await server.getByRole("button", { name: "All servers" }).click();
  await expect(card(page)).toBeVisible();
  expect(queries.filter((query) => !query.has("client_key"))).toHaveLength(1);
});

test("a link that does not work, or not any more, shows nothing", async ({
  page,
}) => {
  let status = 502;
  await page.route("**/api/v1/public/monitoring-shares/**", (route) =>
    route.fulfill({ body: "{}", contentType: "application/json", status }),
  );
  await page.goto(`/#/share/${publicShareId}/wrong-key`);
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("The page could not be loaded");
  await expect(alert).toContainText("cannot answer right now");
  status = 404;
  await alert.getByRole("button", { name: "Try again" }).click();
  await expect(alert).toContainText("This page is not available");
  await expect(alert).toContainText("has expired, or was revoked");
  expect(await pageProblems(page)).toEqual([]);

  await page.clock.install({ time: new Date() });
  await installPublicPageApiMock(page);
  await page.goto("about:blank");
  await page.goto(ADDRESS);
  await expect(card(page)).toBeVisible();
  let ended = false;
  let reads = 0;
  await page.route(new RegExp(`${DATA}(?:\\?.*)?$`), async (route) => {
    reads += 1;
    if (!ended) {
      await route.abort("failed");
      return;
    }
    await route.fulfill({
      body: JSON.stringify({ error: "monitoring_share_unavailable" }),
      contentType: "application/json",
      status: 410,
    });
  });
  // A lost connection keeps what is known, the end of the access does not.
  await page.clock.runFor(16_000);
  await expect(page.getByText(/^Could not refresh. Showing/)).toBeVisible();
  await expect(card(page)).toBeVisible();
  ended = true;
  await page.clock.runFor(16_000);
  await expect(alert).toContainText("This page is not available");
  await expect(card(page)).toHaveCount(0);
  const after = reads;
  await page.clock.runFor(60_000);
  expect(reads).toBe(after);
});

test("a hidden tab does not ask, and catches up when it is looked at", async ({
  page,
}) => {
  await page.clock.install({ time: new Date() });
  await installPublicPageApiMock(page);
  let reads = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === DATA) reads += 1;
  });
  await page.goto(ADDRESS);
  await expect(card(page)).toBeVisible();
  const first = reads;
  await setHidden(page, true);
  await page.clock.runFor(60_000);
  expect(reads).toBe(first);
  await setHidden(page, false);
  await expect.poll(() => reads).toBe(first + 1);
});

test("a page that changes while its list is read starts over by itself", async ({
  page,
}) => {
  await page.clock.install({ time: new Date() });
  await openPage(page, { cardCount: 8 });
  await expect(card(page)).toContainText("KB/s");
  const whole = await page.evaluate(
    async ([path, secret]): Promise<PublicMonitoringDataView> =>
      (
        await fetch(`${path}?limit=1000&offset=0`, {
          headers: { "x-vpsman-share-token": secret },
        })
      ).json(),
    [DATA, publicShareSecret],
  );
  const withoutSpeeds = {
    ...whole.share,
    visibility: { ...whole.share.visibility, network: false },
  };
  // The list comes in two parts, as it does with more than 1,000 servers. The
  // owner hides the speeds after the first part was sent.
  const asked: number[] = [];
  await page.route(new RegExp(`${DATA}\\?`), async (route) => {
    const url = new URL(route.request().url());
    const offset = Number(url.searchParams.get("offset"));
    asked.push(offset);
    await route.fulfill({
      json: {
        ...whole,
        cards: offset === 0 ? whole.cards.slice(0, 5) : whole.cards.slice(5),
        next_offset: offset === 0 ? 5 : null,
        offset,
        share: asked.length === 1 ? whole.share : withoutSpeeds,
      },
    });
  });
  await page.clock.runFor(16_000);
  await expect.poll(() => asked).toEqual([0, 5, 0, 5]);
  await expect(card(page)).toBeVisible();
  await expect(card(page)).not.toContainText("KB/s");
  await expect(page.getByRole("article")).toHaveCount(8);
  await expect(page.getByRole("alert")).toHaveCount(0);
  // It goes on as before.
  await page.clock.runFor(16_000);
  await expect.poll(() => asked).toEqual([0, 5, 0, 5, 0, 5]);
});

/* The list -------------------------------------------------------------------------- */

test("cards lead nowhere when no history is shared", async ({ page }) => {
  await openPage(page, { detailAllowed: false });
  const server = page.getByRole("article", { name: "Shared edge, Online" });
  await expect(server).toContainText("128.0 KB/s");
  await expect(server).toContainText("64.0 KB/s");
  await expect(page.getByRole("link")).toHaveCount(0);
  await server.click();
  await expect(page).toHaveURL(new RegExp(`/${publicShareSecret}$`));
  await page.goto(`${ADDRESS}/vps/${publicClientKey}`);
  await expect(page.getByText("This page shows no history")).toBeVisible();
});

test("the history link leaves readings available independently and covers the card", async ({
  isMobile,
  page,
}) => {
  await openPage(page);
  const link = historyLink(page);
  await expect(link).toHaveText("Shared edge");
  await expect(card(page)).toContainText("Ping");
  // A tap on a value opens the same history as the keyboard link.
  const value = card(page).getByText("Ping", { exact: true });
  await value.scrollIntoViewIfNeeded();
  const point = await value.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  });
  if (isMobile) await page.touchscreen.tap(point.x, point.y);
  else await page.mouse.click(point.x, point.y);
  await expect(serverPage(page)).toBeVisible();
  await page.goBack();
  await expect(link).toBeFocused();
});

test("list and server keep their state through Back and Forward", async ({
  page,
}) => {
  await openPage(page);
  await expect(card(page)).toContainText("Ping");
  // Resources are not shared, so there is no trace of them.
  await expect(card(page)).not.toContainText("CPU");
  await expect(page.getByText(/no metrics/i)).toHaveCount(0);
  await expect(page.getByLabel("Provider")).toHaveCount(0);
  await expect(page.getByLabel("Location")).toHaveCount(0);

  await page.getByRole("button", { name: "Detailed" }).click();
  await expect(card(page)).toContainText("PingCustomer gateway");
  await expect(card(page)).toContainText("2.0 KB in, 1.0 KB out");
  await page.getByLabel("Search servers").fill("edge");
  await card(page).click();
  await expect(page).toHaveURL(new RegExp(`/vps/${publicClientKey}$`));
  const server = serverPage(page);
  await expect(
    server.getByRole("heading", { level: 2, name: "Shared edge" }),
  ).toBeFocused();
  await server.getByRole("button", { exact: true, name: "Ping" }).click();
  const target = server.getByRole("checkbox", { name: /Customer gateway/ });
  await target.uncheck();
  await expect(server.getByText(/Choose a ping target/).first()).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/${publicShareSecret}$`));
  await expect(page.getByLabel("Search servers")).toHaveValue("edge");
  await expect(page.getByRole("button", { name: "Detailed" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(historyLink(page)).toBeFocused();
  await page.goForward();
  await expect(target).not.toBeChecked();

  // Card size is a matter of taste, so this browser remembers it.
  await page.goto("about:blank");
  await page.goto(ADDRESS);
  await expect(page.getByRole("button", { name: "Detailed" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("servers can be found by state, place, provider and value", async ({
  page,
}) => {
  await openPage(page, {
    cardCount: 8,
    edgeCases: true,
    identityContext: true,
  });
  await expect
    .poll(() => names(page))
    .toEqual([
      "Mumbai worker",
      "Sydney backup",
      "Frankfurt build",
      "London cache",
      "New York API",
      "Shared edge",
      "Tokyo relay",
      "Toronto transit",
    ]);
  const sort = page.getByLabel("Sort", { exact: true });
  await expect(sort.locator("option")).toHaveText([
    "Needs attention first",
    "Name",
    "CPU",
    "Load",
    "Load per core",
    "Memory, share",
    "Memory, amount",
    "Disk, share",
    "Disk, amount",
    "Connections",
    "Network speed",
    "Traffic, amount",
    "Traffic, share of the limit",
    "Location",
    "Provider",
  ]);
  await state(page, "1 Needs attention").click();
  await expect.poll(() => names(page)).toEqual(["Sydney backup"]);
  await state(page, "1 Offline").click();
  await expect.poll(() => names(page)).toEqual(["Mumbai worker"]);
  // The same tile again, or the first one, shows all of them.
  await state(page, "1 Offline").click();
  await expect.poll(async () => (await names(page)).length).toBe(8);
  // A server with a problem is online all the same.
  await state(page, "7 Online").click();
  await expect.poll(async () => (await names(page)).length).toBe(7);
  await expect.poll(() => names(page)).toContain("Sydney backup");
  await state(page, "8 Servers").click();
  await expect.poll(async () => (await names(page)).length).toBe(8);

  const search = page.getByLabel("Search servers");
  await search.fill("storage-box");
  await expect.poll(() => names(page)).toEqual(["Shared edge"]);
  await search.fill("");
  await page.getByLabel("Provider").selectOption("Hetzner");
  await expect
    .poll(() => names(page))
    .toEqual(["Frankfurt build", "London cache"]);
  await page.getByLabel("Location").selectOption({ label: "JP" });
  await expect(page.getByText("No server matches")).toBeVisible();
  await page.getByRole("button", { name: "Show all servers" }).click();
  await expect.poll(async () => (await names(page)).length).toBe(8);
  await page.getByLabel("Location").selectOption({ label: "JP" });
  await expect.poll(() => names(page)).toEqual(["Tokyo relay"]);
  await page.getByLabel("Location").selectOption({ label: "All" });
  await sort.selectOption({ label: "CPU" });
  await expect.poll(async () => (await names(page))[0]).toBe("Toronto transit");
  expect(await pageProblems(page)).toEqual([]);
});

test("nothing scrolls sideways, however narrow the screen", async ({
  page,
}) => {
  await page.setViewportSize({ height: 844, width: 320 });
  await openPage(page, {
    cardCount: 3,
    edgeCases: true,
    identityContext: true,
    pingTargetName:
      "ping-target-with-a-very-long-name.internal.region-1.example.net",
  });
  expect(await pageProblems(page)).toEqual([]);
  await page.getByRole("button", { name: "Detailed" }).click();
  expect(await pageProblems(page)).toEqual([]);
  await card(page).click();
  await expect(serverPage(page)).toBeVisible();
  expect(await pageProblems(page)).toEqual([]);
});

/* What the values say ------------------------------------------------------------------- */

test("a speed nobody chose to measure is not a problem", async ({ page }) => {
  await openPage(page, { networkRateExpected: false });
  await expect(card(page)).toBeVisible();
  await expect(card(page)).not.toContainText("KB/s");
  await expect(card(page)).not.toContainText("No network speed yet");
});

test("place, provider and product are shown when they are shared", async ({
  page,
}) => {
  await openPage(page, { identityContext: true });
  await expect(card(page).locator(".countryFlagGlyph")).toHaveText("🇺🇸");
  await expect(card(page)).toContainText("Northwind Storage-Box 4");
  await page.getByRole("button", { name: "Detailed" }).click();
  await expect(card(page)).toContainText("Northwind Storage-Box 4 · Virginia");
  await card(page).click();
  await expect(serverPage(page)).toContainText(
    "Northwind Storage-Box 4, Transit, US, Virginia",
  );
});

test("a server is described by everything that is shared", async ({ page }) => {
  await openPage(page, { edgeCases: true });
  // A paused ping target is the owner's choice and no problem of the server.
  await expect(card(page)).toBeVisible();
  await page.getByRole("button", { name: "Detailed" }).click();
  for (const text of [
    "4 cores",
    "of 4.0 GB",
    "of 50 GB",
    "TCP / UDP37 / 4",
    "35.00 ¥/m, renews",
    "Uptime8d 3h",
    "No limit3.0 KB",
    "Paused",
  ]) {
    await expect(card(page)).toContainText(text);
  }
  await expect(card(page)).not.toContainText("0 B");
  await historyLink(page).press("Enter");
  const server = serverPage(page);
  for (const text of [
    "Debian GNU/Linux 13",
    "AMD EPYC 7B13",
    "6.12.38-amd64",
    "x86_64, KVM",
  ]) {
    await expect(server.getByText(text)).toBeVisible();
  }
  await expect(
    server.getByRole("heading", { name: "Connections" }),
  ).toBeVisible();
  await expect(server.getByRole("heading", { name: "Memory" })).toBeVisible();
  expect(await pageProblems(page)).toEqual([]);

  // Fifteen groups of equal weight: 18.9 ms on average; two of them lost 3 %.
  await server.getByRole("button", { exact: true, name: "Ping" }).click();
  const target = server
    .getByRole("group", { name: "Ping targets" })
    .locator("label")
    .filter({ hasText: "Customer gateway" });
  await expect(target).toContainText(/19 ms|18\.9 ms/);
  await expect(target).toContainText("0.4%");
});

test("a disk without a sample is not an empty disk", async ({ page }) => {
  await openPage(page, { diskUnavailable: true, edgeCases: true });
  await page.getByRole("button", { name: "Detailed" }).click();
  await expect(
    card(page).locator(".vitalsMeasure", { hasText: "Disk" }),
  ).toHaveText(/^Disk–\s*$/);
  await card(page).click();
  await expect(serverPage(page)).not.toContainText("of 50 GB");
});

test("metrics that wait to be shown are called delayed", async ({ page }) => {
  await openPage(page, {
    projectionDelayMs: 10_001,
    projectionDelayTrafficOnly: true,
  });
  await expect(card(page, "Online, Metrics are delayed")).toBeVisible();
  await expect(state(page, "1 Needs attention")).toBeVisible();
});

test("traffic that is not counted is not set up, and no problem", async ({
  page,
}) => {
  await openPage(page, { trafficConfigured: false });
  await expect(card(page)).toContainText("TrafficNot set up");
  await expect(page.getByText("Traffic used")).toHaveCount(0);
  await card(page).click();
  const server = serverPage(page);
  await expect(server.getByRole("heading", { name: "Network" })).toBeVisible();
  await expect(server.getByRole("heading", { name: /^Traffic/ })).toHaveCount(
    0,
  );
});

test("traffic counted before it was turned off is said to be old", async ({
  page,
}) => {
  await openPage(page, {
    retainTrafficHistory: true,
    trafficConfigured: false,
  });
  await card(page).click();
  await expect(
    serverPage(page).getByRole("heading", {
      name: /^Earlier traffic per/,
    }),
  ).toBeVisible();
});

test("the limit that is closest counts, in its direction", async ({ page }) => {
  await openPage(page, { mixedTrafficQuotas: true });
  const over = card(page, "Online, Over the traffic limit");
  await expect(over).toContainText("1.0 KB of 800 B out");
  await expect(over.getByRole("meter", { name: "Traffic used" })).toBeVisible();
});

test("traffic without a limit or a reset says so", async ({ page }) => {
  await openPage(page, { directionalUnlimited: true });
  await expect(card(page)).toContainText("resets in");
  await expect(card(page)).toContainText("No limit1.0 KB out");
  await expect(card(page).getByRole("meter")).toHaveCount(0);
  await page.getByRole("button", { name: "Detailed" }).click();
  await expect(card(page)).toContainText("(2.0 KB in, 1.0 KB out)");

  await page.goto("about:blank");
  await openPage(page, { noResetTraffic: true });
  await expect(card(page)).toContainText("3.0 of 12 KB");
  await expect(card(page)).toContainText("(2.0 KB in, 1.0 KB out)");
  await expect(card(page)).not.toContainText("resets");
});

test("a yearly plan renews on its day", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-06-05T10:00:00Z"));
  await openPage(page, { annualBilling: true, supplementalVisibility: true });
  await page.getByRole("button", { name: "Detailed" }).click();
  await expect(card(page)).toContainText("120.00 USD/y, renews in 10 days");
});

test("what is shared but not known has a dash on the server's page", async ({
  page,
}) => {
  await openPage(page, { supplementalVisibility: true });
  await page.getByRole("button", { name: "Detailed" }).click();
  // A card has no room for what it cannot tell.
  await expect(card(page)).toContainText("Ping");
  await expect(card(page)).not.toContainText(/Uptime|Price/);
  await card(page).click();
  const about = serverPage(page).getByText("About this server").locator("..");
  await expect(about).toContainText("System–");
  await expect(about).toContainText("Kernel–");
});

test("a coarser history names its step", async ({ page }) => {
  await openPage(page, { tieredHistory: true });
  await card(page).click();
  await expect(
    serverPage(page).getByText(/^5 min averages, the finest kept/),
  ).toBeVisible();
});

test("a page about traffic alone does not speak of averages", async ({
  page,
}) => {
  await openPage(page, { trafficOnlyOldCustom: true });
  await card(page).click();
  const server = serverPage(page);
  await expect(
    server.getByRole("heading", { name: "Traffic per 30 minutes" }),
  ).toBeVisible();
  await expect(server.getByText(/averages/)).toHaveCount(0);
  await expect(server.getByRole("figure")).toHaveCount(1);
  await expect(server.getByRole("button", { name: "Ping" })).toHaveCount(0);
});

/* Finding things ----------------------------------------------------------------------- */

async function openPage(
  page: Page,
  options?: Parameters<typeof installPublicPageApiMock>[1],
) {
  await installPublicPageApiMock(page, options);
  await page.goto(ADDRESS);
  await expect(
    page.getByRole("heading", { level: 1, name: "Customer network view" }),
  ).toBeVisible();
}

function card(page: Page, state = "Online"): Locator {
  return page.getByRole("article", {
    name: `Shared edge, ${state}`,
    exact: true,
  });
}

/** The tile of a state, by its number and name. */
function state(page: Page, name: string): Locator {
  return page
    .getByRole("group", { name: "Show servers" })
    .getByRole("button", { exact: true, name });
}

function historyLink(page: Page): Locator {
  return card(page).getByRole("link", {
    name: "Shared edge, Online. Show history",
    exact: true,
  });
}

/** Names in the order they are shown in, without the flags. */
async function names(page: Page): Promise<string[]> {
  const cards = page.getByRole("list", { name: "Servers" });
  return (await cards.locator(".vitalsName").allInnerTexts()).map((name) =>
    name.replace(/^[^\p{L}]+/u, ""),
  );
}

function serverPage(page: Page): Locator {
  return page.getByRole("region", { name: "History of Shared edge" });
}

async function setHidden(page: Page, hidden: boolean) {
  await page.evaluate((value) => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => value,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
}

test("comparison exports all filtered rows, keeps column choices through history and omits private fields", async ({
  page,
}) => {
  await openPage(page, {
    cardCount: 8,
    identityContext: true,
    edgeCases: true,
  });
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  const table = page.getByRole("table", { name: "Shared server comparison" });
  await expect(table.getByRole("row")).toHaveCount(9);
  await page.getByLabel("Provider", { exact: true }).selectOption("Hetzner");
  await expect(table.getByRole("row")).toHaveCount(3);
  await expect(page.getByText("Showing 2 of 8 servers")).toBeVisible();
  await page.getByText("Columns", { exact: false }).first().click();
  await page.getByRole("checkbox", { name: "CPU", exact: true }).uncheck();
  await page.getByRole("checkbox", { name: "Measured out" }).check();
  await expect(
    table.getByRole("columnheader", { name: "CPU", exact: true }),
  ).toHaveCount(0);
  const event = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download JSON (2)" }).click();
  const text = await readFile(await (await event).path(), "utf8");
  const { servers } = JSON.parse(text);
  expect(servers.map((server: { name: string }) => server.name)).toEqual([
    "Frankfurt build",
    "London cache",
  ]);
  expect(servers[0]).toHaveProperty("sent_bytes");
  expect(text).not.toContain(publicShareId);
  expect(text).not.toContain(publicShareSecret);
  expect(text).not.toContain(publicClientKey);
  expect(text).not.toMatch(
    /visitor_id|client_key|cpu_ratio|sample_count|os_name|system_information|price|primary_ping_history/,
  );
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(table.getByRole("row")).toHaveCount(9);
  // Column choices can push the list below the first screen on a phone.
  // Inspect the table at its scroll position, then the whole page at the top.
  await table.getByRole("columnheader",{name:"Measured out"}).scrollIntoViewIfNeeded();
  await expect(table.getByRole("rowheader").first()).toBeInViewport();
  await page.getByRole("heading",{level:1}).scrollIntoViewIfNeeded();
  expect(await pageProblems(page)).toEqual([]);
  await table.getByRole("link", { name: "Shared edge", exact: true }).click();
  await expect(serverPage(page)).toBeVisible();
  await page.goBack();
  await expect(
    table.getByRole("columnheader", { name: "Measured out" }),
  ).toBeVisible();
  await expect(
    table.getByRole("columnheader", { name: "CPU", exact: true }),
  ).toHaveCount(0);
});

test("the last speeds of an offline server say how old they are, also in the download", async ({
  page,
}) => {
  await openPage(page, { cardCount: 8 });
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  const table = page.getByRole("table", { name: "Shared server comparison" });
  const speeds = (name: string) =>
    table
      .getByRole("row")
      .filter({ has: page.getByRole("rowheader", { name }) })
      .getByRole("cell")
      .filter({ hasText: "KB/s" });
  await expect(speeds("Mumbai worker")).toHaveCount(2);
  await expect(speeds("Mumbai worker").locator("time")).toHaveCount(2);
  await expect(speeds("Shared edge")).toHaveCount(2);
  await expect(speeds("Shared edge").locator("time")).toHaveCount(0);
  const event = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download JSON (8)" }).click();
  const { servers } = JSON.parse(
    await readFile(await (await event).path(), "utf8"),
  ) as { servers: Array<{ name: string; status: string; updated_at: string }> };
  const offline = servers.find((server) => server.name === "Mumbai worker");
  expect(offline?.status).toBe("Offline");
  expect(Date.parse(offline?.updated_at ?? "")).toBeGreaterThan(0);
});

test("a visitor can compare without any private identity, detail or account controls", async ({
  page,
}) => {
  await openPage(page, { cardCount: 8, detailAllowed: false });
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  const table = page.getByRole("table");
  await expect(table.getByRole("link")).toHaveCount(0);
  await expect(table.getByRole("row")).toHaveCount(9);
  await page.getByText("Columns", { exact: false }).first().click();
  await expect(
    page.getByRole("checkbox", { name: /CPU|Operating system|Provider|Price/ }),
  ).toHaveCount(0);
  const frame = page.getByRole("region", { name: "Comparison columns" });
  await frame.evaluate((element) => (element.scrollLeft = element.scrollWidth));
  const name = table.getByRole("rowheader").first();
  await expect(name).toBeInViewport();
  expect(await pageProblems(page)).toEqual([]);
});
