import { expect, test, type Page } from "@playwright/test";
import { parseServerChoice } from "../src/serverChoice";
import { DEFAULT_UPDATE_VERSION_URL } from "../src/jobDispatchPreset";
import type { AgentView, MonitoringCardView } from "../src/types";
import { problemsAtRest } from "./support/accessHelpers";
import { fillUnlockDialog } from "./support/consoleNavigation";
import { manyServers, measuredCard } from "./support/serverFixtures";
import {
  chooseForSelection,
  chooseForServer,
  goTo,
  openConsole,
  openSelectionMenu,
  readsOf,
  reload,
  selectServers,
  sendEvent,
  sent,
  serverGrid,
  serverRow,
  shownServers,
  stateTile,
} from "./support/serverHelpers";

/** The list of all servers. What every table can do is tested on its own. */

const OPTIONAL_COLUMNS = [
  "alerts",
  "arch",
  "build",
  "connections",
  "contact",
  "counted",
  "counters",
  "disk_used",
  "first_ip",
  "id",
  "load",
  "load_core",
  "memory_used",
  "os",
  "ping",
  "port",
  "price",
  "product",
  "provider",
  "quota",
  "renews",
  "resets",
  "rights",
  "traffic_used",
  "uptime",
];
const SFO = "agent-sfo-01";
const FRA = "agent-fra-02";
const NYC = "agent-nyc-03";

/** Column headings are named after sorting too, hence the exact label. */
function sortBy(page: Page) {
  return page.getByLabel("Sort", { exact: true });
}

function online(count: number): AgentView[] {
  return manyServers(count).map((agent) => ({
    ...agent,
    last_seen_at: new Date().toISOString(),
    status: "online",
  })) as unknown as AgentView[];
}

test("the filters count, are part of the address, and come back with Back", async ({
  page,
}) => {
  await openConsole(page, "#/servers", {
    agentListOverride: online(6).map((agent, index) => ({
      ...agent,
      status: ["offline", "suspended", "online"][index] ?? "online",
    })) as never,
  });
  await expect(stateTile(page, "Servers")).toContainText("6");
  await expect(stateTile(page, "Offline")).toContainText("1");
  await expect(stateTile(page, "Suspended")).toContainText("1");
  await stateTile(page, "Offline").click();
  await expect(page).toHaveURL(/\?state=offline#\/servers$/);
  expect(await shownServers(page)).toEqual(["fixture-agent-001"]);

  await serverRow(page, "fixture-agent-001").getByRole("link").first().click();
  await expect(page).toHaveURL(/#\/server\/fixture-agent-001$/);
  await page.goBack();
  await expect(stateTile(page, "Offline")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(await shownServers(page)).toEqual(["fixture-agent-001"]);

  // The number that is chosen gives the others back.
  await stateTile(page, "Offline").click();
  await expect.poll(() => shownServers(page)).toHaveLength(6);
  await expect(page).toHaveURL(/\/#\/servers$/);
});

test("the list and the cards show the same servers, whatever was chosen", async ({
  isMobile,
  page,
}) => {
  const agents = online(12).map((agent, index) => ({
    ...agent,
    status: index % 3 === 0 ? "offline" : "online",
    tags: [
      `country:${index < 8 ? "DE" : "SG"}`,
      `provider:${index % 2 === 0 ? "alpha" : "beta"}`,
      index < 10 ? "role:web" : "role:db",
    ],
  }));
  await openConsole(page, "#/servers", { agentListOverride: agents as never });
  const pages = isMobile
    ? page.getByRole("navigation", { name: "Shortcuts" })
    : page.getByRole("list", { exact: true, name: "Servers" });
  await page.getByLabel("Country", { exact: true }).selectOption("DE");
  await page.getByLabel("Tag", { exact: true }).selectOption("role:web");
  await page.getByLabel("Provider", { exact: true }).selectOption("beta");
  // The numbers are about what the other filters leave: 2, 4, 6 and 8.
  await expect(stateTile(page, "Servers")).toContainText("4");
  await stateTile(page, "Online").click();
  await sortBy(page).selectOption({ label: "Name" });
  await page.getByRole("combobox", { name: "Search servers" }).fill("fixture");
  await page.keyboard.press("Escape");
  const chosen = await shownServers(page);
  expect(chosen.length).toBeGreaterThan(1);
  await selectServers(page, [chosen[1]]);

  for (const [name, address] of [
    ["Cards", "servers/cards"],
    ["List", "servers"],
  ]) {
    await pages.getByRole("link", { exact: true, name }).click();
    await expect(page).toHaveURL(new RegExp(`#/${address}$`));
    await expect.poll(() => shownServers(page)).toEqual(chosen);
    await expect(stateTile(page, "Online")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByLabel("Country", { exact: true })).toHaveValue("DE");
    await expect(page.getByLabel("Provider", { exact: true })).toHaveValue(
      "beta",
    );
    await expect(page.getByLabel("Tag", { exact: true })).toHaveValue(
      "role:web",
    );
    await expect(sortBy(page)).toHaveValue("name");
    await expect(
      page.getByRole("combobox", { name: "Search servers" }),
    ).toHaveValue("fixture");
    await expect(
      serverRow(page, chosen[1]).getByRole("checkbox").first(),
    ).toBeChecked();
  }

  // A look at one of them, or at the tags, is no reason to start over.
  const list = pages.getByRole("link", { exact: true, name: "List" });
  await serverRow(page, chosen[0]).getByRole("link").first().click();
  await expect(page).toHaveURL(/#\/server\/[^/]+$/);
  await list.click();
  await expect.poll(() => shownServers(page)).toEqual(chosen);
  await expect(
    serverRow(page, chosen[1]).getByRole("checkbox").first(),
  ).toBeChecked();
  await goTo(page, "#/servers/tags");
  await list.click();
  await expect.poll(() => shownServers(page)).toEqual(chosen);

  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect.poll(() => shownServers(page)).toHaveLength(12);
  // Coming from another area, it starts afresh.
  await stateTile(page, "Offline").click();
  await expect.poll(() => shownServers(page)).toHaveLength(4);
  await goTo(page, "#/home");
  await list.click();
  await expect.poll(() => shownServers(page)).toHaveLength(12);
});

test("the numbers are about what the search finds", async ({ page }) => {
  const agents = online(8).map((agent, index) => ({
    ...agent,
    display_name: `${index < 5 ? "ams" : "fra"}-${index}`,
    status: index % 4 === 0 ? "offline" : "online",
    tags: [`provider:${index % 2 === 0 ? "alpha" : "beta"}`],
  }));
  await openConsole(page, "#/servers", { agentListOverride: agents as never });
  await expect(stateTile(page, "Servers")).toContainText("8");
  await page.getByRole("combobox", { name: "Search servers" }).fill("ams");
  await expect(stateTile(page, "Servers")).toContainText("5");
  await expect(stateTile(page, "Online")).toContainText("3");
  await expect(stateTile(page, "Offline")).toContainText("2");
  await stateTile(page, "Offline").click();
  await expect.poll(() => shownServers(page)).toHaveLength(2);
  await stateTile(page, "Offline").click();

  // The groups count the same servers: 0, 2 and 4 are with alpha.
  await page
    .getByLabel("Group", { exact: true })
    .selectOption({ label: "By provider" });
  const alpha = serverGrid(page)
    .locator(".gridGroupRow")
    .filter({ hasText: "alpha" });
  await expect(alpha).toContainText("alpha3");
  await expect(alpha).toContainText("3 need attention");
});

test("the search knows the same expressions as the filter of the fleet", async ({
  page,
}) => {
  const day = 86_400_000;
  const agents = online(6).map((agent, index) => ({
    ...agent,
    display_name: ["ams-web", "ams-db"][index] ?? `fra-${index}`,
    last_seen_at: new Date(Date.now() - (index < 2 ? 2 * day : 0)).toISOString(),
    // One lost its connection, the other has been silent for a while.
    status: ["disconnected", "offline"][index] ?? "online",
    tags: index === 5 ? [] : [`provider:${index % 2 ? "beta" : "alpha"}`],
  }));
  await openConsole(page, "#/servers", {
    agentListOverride: agents as never,
    vpsRuleValuesAdditional: [
      {
        client_id: agents[3].id,
        key: "traffic.quota.total",
        parsed_display: "3000000000000 bytes",
        source_id: null,
        source_kind: "operator",
        state: "ok",
        updated_at: "2026-06-02T10:00:00Z",
        updated_by: "fixture-admin",
        validation_errors: [],
        value_json: 3_000_000_000_000,
        value_raw: "3TB",
      },
    ],
  });
  const search = page.getByRole("combobox", { name: "Search servers" });
  const yesterday = new Date(Date.now() - day).toISOString().slice(0, 10);
  const online4 = [2, 3, 4, 5];
  for (const [expression, found] of [
    ["status:offline", [0, 1]],
    ["vps.status = disconnected", [0, 1]],
    ["status != offline", online4],
    ["!(status:offline)", online4],
    ["name:ams*", [0, 1]],
    ["name:fra* && provider:alpha", [2, 4]],
    ["untagged", [5]],
    [`last_seen < "${yesterday}"`, [0, 1]],
    ["vps.rules:traffic.quota.total >= 1TB", [3]],
    ["ams-web", [0]],
  ] as const) {
    await search.fill(expression);
    await expect
      .poll(async () => (await shownServers(page)).sort(), expression)
      .toEqual(found.map((index) => agents[index].id));
  }
});

test("a search by billing values says so when they cannot be read", async ({
  page,
}) => {
  await openConsole(page, "#/servers", {
    operatorScopesOverride: ["fleet:read", "jobs:read", "backups:read"],
  });
  await expect.poll(() => shownServers(page)).toHaveLength(3);
  const search = page.getByRole("combobox", { name: "Search servers" });
  await search.fill("!(vps.rules:traffic.quota.total)");
  await expect(serverGrid(page)).toContainText(
    "Traffic & billing values are not loaded",
  );
  expect(await shownServers(page)).toEqual([]);
});

test("a server leads back to the form of the list it was opened from", async ({
  isMobile,
  page,
}) => {
  await openConsole(page, "#/servers/cards", {
    agentListOverride: online(3) as never,
  });
  await expect(page.locator("[data-row-id]")).toHaveCount(3);
  const [first] = await shownServers(page);
  const card = serverRow(page, first);
  // Its name may be longer than the card is wide.
  const name = await card.getByRole("link").first().textContent();
  await expect(card.getByTitle(name!, { exact: true })).toBeVisible();
  await card.getByRole("link").first().click();
  await expect(page).toHaveURL(new RegExp(`#/server/${first}$`));
  if (isMobile) {
    await expect(
      page
        .getByRole("navigation", { name: "Shortcuts" })
        .getByRole("link", { name: "Cards" }),
    ).toHaveAttribute("aria-current", "page");
  }
  await page
    .getByRole("heading", { level: 1 })
    .getByRole("link", { name: "Servers" })
    .click();
  await expect(page).toHaveURL(/#\/servers\/cards$/);
});

test("while values arrive, nothing is a problem and nothing is called fine", async ({
  page,
}) => {
  await openConsole(page, "#/servers", {
    agentListOverride: online(2) as never,
    // Longer than this test: the cards are on their way all the time.
    monitoringCardsDelayMs: 60_000,
  });
  await expect(serverRow(page, "fixture-agent-001")).toContainText("Online");
  await expect(stateTile(page, "Need attention")).toContainText("–");
  await expect(stateTile(page, "Servers")).toContainText("2");
});

test("no servers at all lead to adding one", async ({ page }) => {
  await openConsole(page, "#/servers", { agentListOverride: [] });
  await expect(page.getByText("No servers yet")).toBeVisible();
  await page.getByRole("button", { name: "Add your first server" }).click();
  await expect(page.getByRole("dialog", { name: "Add server" })).toBeVisible();
});

test("an account that may only see servers is not told that something failed", async ({
  page,
}) => {
  await openConsole(page, "#/servers", {
    operatorRoleOverride: "viewer",
    operatorScopesOverride: ["fleet:read"],
  });
  await expect(serverRow(page, SFO)).toContainText("Online");
  await expect(page.locator(".pageNotice")).toHaveCount(0);
  await goTo(page, `#/server/${SFO}`);
  const upkeep = page.getByRole("region", { name: "Backups and updates" });
  await expect(upkeep).toContainText("Agent");
  await expect(upkeep.getByText("Backup", { exact: true })).toHaveCount(0);
  await expect(upkeep).not.toContainText("OS updates");
  await expect(page.locator(".pageNotice")).toHaveCount(0);
  await expect(page.locator(".main")).not.toContainText(
    /could not be (loaded|refreshed)|operator_scope|forbidden/i,
  );
  // Nothing is asked that the control plane would only refuse.
  expect(await readsOf(page, `/api/v1/os-updates/${SFO}`)).toEqual([]);
  expect(
    await page.evaluate(() =>
      (
        window as unknown as { __vpsmanFetchRequests: Array<{ url: string }> }
      ).__vpsmanFetchRequests.filter(({ url }) =>
        url.includes("/backups/coverage"),
      ).length,
    ),
  ).toBe(0);
});

test.describe("on a wide screen", () => {
  test.beforeEach(({ isMobile }) => {
    test.skip(isMobile, "the behavior does not depend on the width");
  });

  test("a collapsed group is left out of Select all and does not hold the keyboard", async ({
    page,
  }) => {
    await openConsole(page, "#/servers", {
      agentListOverride: online(6).map((agent, index) => ({
        ...agent,
        status: index < 2 ? "offline" : "online",
      })) as never,
    });
    await page.getByLabel("Group", { exact: true }).selectOption("state");
    const grid = serverGrid(page);
    const offline = grid.getByRole("button", { name: /^Offline/, expanded: true });
    await expect(offline).toBeVisible();
    // The group on top is folded, so its hidden rows come before the shown ones.
    const first = grid.locator(".gridGroupRow").first();
    await expect(first).toContainText("Offline");
    await first.getByRole("button", { expanded: true }).click();
    await expect.poll(() => shownServers(page)).toHaveLength(4);
    await expect(
      first.getByRole("checkbox", { name: "Select group Offline" }),
    ).toBeVisible();

    await grid.getByRole("checkbox", { name: "Select all Servers" }).check();
    await expect(
      grid.getByRole("toolbar", { name: "Selection" }),
    ).toContainText("4 selected");

    // One row can be reached with Tab, and the arrows stay on visible rows.
    const stops = grid.locator('[data-row-id][tabindex="0"]');
    await expect(stops).toHaveCount(1);
    await stops.focus();
    await page.keyboard.press("ArrowDown");
    await expect(grid.locator("[data-row-id]").nth(1)).toBeFocused();
    await page.keyboard.press("Home");
    await expect(grid.locator("[data-row-id]").first()).toBeFocused();
  });

  test("problems come first, then names; equal names by ID", async ({
    page,
  }) => {
    const names = ["Zulu offline", "Alpha", "Alpha", "Beta"];
    const ids = ["sort-offline", "sort-b", "sort-a", "sort-beta"];
    await openConsole(page, "#/servers", {
      agentListOverride: online(4).map((agent, index) => ({
        ...agent,
        display_name: names[index],
        id: ids[index],
        status: index === 0 ? "offline" : "online",
      })) as never,
    });
    await expect
      .poll(() => shownServers(page))
      .toEqual(["sort-offline", "sort-a", "sort-b", "sort-beta"]);
    await sortBy(page).selectOption({ label: "Name" });
    await expect
      .poll(() => shownServers(page))
      .toEqual(["sort-a", "sort-b", "sort-beta", "sort-offline"]);
  });

  test("a problem that arrives late still comes out on top", async ({
    page,
  }) => {
    const agents = online(3);
    const now = new Date().toISOString();
    const cards = agents.map((agent, index) => ({
      ...measuredCard(agent, now),
      primary_ping:
        index === 2
          ? {
              checked_at: now,
              enabled: true,
              generation: 1,
              latency_avg_ms: null,
              loss_ratio: 1,
              reason: "timeout",
              state: "down",
              status: null,
              target_id: "ping-1",
              target_name: "hkg-1",
            }
          : null,
    }));
    await openConsole(page, "#/servers", {
      agentListOverride: agents as never,
      monitoringCardsDelayMs: 1_500,
      monitoringCardsOverride: cards,
    });
    // Somebody is looking around already, which otherwise keeps rows in place.
    await serverRow(page, "fixture-agent-001").hover();
    await serverRow(page, "fixture-agent-002").hover();
    await expect(serverRow(page, "fixture-agent-003")).toContainText(
      "Ping fails",
    );
    await expect
      .poll(() => shownServers(page))
      .toEqual(["fixture-agent-003", "fixture-agent-001", "fixture-agent-002"]);
  });

  test("a metric sorts by its value alone, and what was not measured is last", async ({
    page,
  }) => {
    const now = new Date().toISOString();
    const agents = online(4).map((agent, index) => ({
      ...agent,
      display_name: ["A no traffic", "B unlimited", "C ratio", "D amount"][
        index
      ],
      id: ["a", "b", "c", "d"][index],
    }));
    const base = { trafficConfigured: true, unlimitedTraffic: false };
    const cards: MonitoringCardView[] = [
      {
        connections: 0,
        cores: 1,
        cpu: 0,
        diskRatio: 0,
        diskTotal: 100,
        load: 0,
        memoryRatio: 0,
        memoryTotal: 100,
        network: 0,
        trafficRatio: null,
        trafficRaw: 0,
        ...base,
        trafficConfigured: false,
      },
      {
        connections: 2,
        cores: 2,
        cpu: 0.1,
        diskRatio: 0.05,
        diskTotal: 200,
        load: 0.1,
        memoryRatio: 0.05,
        memoryTotal: 200,
        network: 10,
        trafficRatio: null,
        trafficRaw: 900,
        ...base,
        unlimitedTraffic: true,
      },
      {
        connections: 10,
        cores: 4,
        cpu: 0.9,
        diskRatio: 0.2,
        diskTotal: 10_000,
        load: 2,
        memoryRatio: 0.4,
        memoryTotal: 1_000,
        network: 100,
        trafficRatio: 90,
        trafficRaw: 100,
        ...base,
      },
      {
        connections: 50,
        cores: 1,
        cpu: 0.5,
        diskRatio: 0.8,
        diskTotal: 1_000,
        load: 1.5,
        memoryRatio: 0.1,
        memoryTotal: 10_000,
        network: 500,
        trafficRatio: 50,
        trafficRaw: 500,
        ...base,
      },
    ].map((values, index) => measuredCard(agents[index], now, values));
    await openConsole(page, "#/servers/cards", {
      agentListOverride: agents as never,
      monitoringCardsOverride: cards,
    });
    const sort = sortBy(page);
    const orders: Record<string, string[]> = {
      Connections: ["d", "c", "b", "a"],
      CPU: ["c", "d", "b", "a"],
      "Disk, amount": ["c", "d", "b", "a"],
      "Disk, share": ["d", "c", "b", "a"],
      Load: ["c", "d", "b", "a"],
      "Load per core": ["d", "c", "b", "a"],
      "Memory, amount": ["d", "c", "b", "a"],
      "Memory, share": ["c", "d", "b", "a"],
      "Network speed": ["d", "c", "b", "a"],
      "Traffic, amount": ["b", "d", "c", "a"],
      "Traffic, share of the quota": ["c", "d", "a", "b"],
    };
    for (const [label, expected] of Object.entries(orders)) {
      await sort.selectOption({ label });
      await expect.poll(() => shownServers(page), label).toEqual(expected);
    }
  });

  test("the size and the order of the cards are remembered", async ({
    page,
  }) => {
    test.slow(); // Loads the console twice.
    await openConsole(page, "#/servers/cards");
    const card = serverRow(page, SFO);
    // Daily values are on the small card already.
    for (const text of ["CPU", "RAM", "Disk", "Load", "Traffic", "29.90 ¥/m"]) {
      await expect(card).toContainText(text);
    }
    await page.getByRole("button", { name: "Detailed" }).click();
    await sortBy(page).selectOption({ label: "Traffic, amount" });
    await expect(card).toContainText("Uptime");
    await expect(card).toContainText(/Load.*5m \d+\.\d\d · 15m \d/);
    await expect.poll(async () => (await shownServers(page))[0]).toBe(SFO);

    // The card opens its server, and Back finds the list as it was.
    await card.getByRole("link").first().click();
    await expect(page).toHaveURL(/#\/server\/agent-sfo-01$/);
    await page.goBack();
    await expect(card).toContainText("Uptime");
    await reload(page);
    await expect(card).toContainText("Uptime");
    expect((await shownServers(page))[0]).toBe(SFO);
  });

  test("a card far down is still in sight after going Back", async ({
    page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1024 });
    await openConsole(page, "#/servers/cards", {
      agentListOverride: online(60) as never,
    });
    const far = serverRow(page, "fixture-agent-055");
    await far.scrollIntoViewIfNeeded();
    await far.getByRole("link").first().click();
    await expect(page).toHaveURL(/#\/server\/fixture-agent-055$/);
    await page.goBack();
    await expect(far).toBeInViewport();
  });

  for (const count of [1, 1_000]) {
    test(`${count} servers fit as table and as cards`, async ({ page }) => {
      test.setTimeout(90_000);
      await openConsole(page, "#/servers", {
        agentListOverride: manyServers(count) as never,
      });
      await expect(stateTile(page, "Servers")).toContainText(
        count.toLocaleString("en-US"),
      );
      expect(await problemsAtRest(page)).toEqual([]);
      await goTo(page, "#/servers/cards");
      await expect(serverRow(page, "fixture-agent-001")).toBeVisible();
      expect(await problemsAtRest(page)).toEqual([]);
    });
  }

  test("the last good uptime stays while its source fails, and goes with an empty answer", async ({
    page,
  }) => {
    await page.addInitScript(() =>
      localStorage.setItem(
        "vpsman.servers:v2",
        JSON.stringify({ columnVisibility: { uptime: true } }),
      ),
    );
    await openConsole(page, "#/servers");
    const uptime = serverRow(page, FRA).getByText("3h 2m");
    await expect(uptime).toBeVisible();

    await replaceUptimes(page, {
      data: null,
      error: "uptime is down for a test",
    });
    await expect(
      page.getByText("Could not refresh. You see the last known state."),
    ).toBeVisible();
    await expect(page.getByText("uptime is down for a test")).toBeVisible();
    await expect(uptime).toBeVisible();

    await replaceUptimes(page, { data: [], error: null });
    await expect(uptime).toHaveCount(0);
    await expect(page.getByText("Could not refresh.")).toHaveCount(0);
  });

  test("one failing source does not hold back the others", async ({ page }) => {
    await openConsole(page, "#/servers", {
      telemetryFailurePath: "tunnels",
      telemetryNetworkRateScales: [1, 2, 4, 8, 16, 32, 64],
      vpsRuleValuesAdditional: [
        {
          client_id: SFO,
          key: "network.rate.interfaces",
          parsed_display: "all eligible interfaces",
          source_id: null,
          source_kind: "operator",
          state: "ok",
          updated_at: "2026-06-02T10:00:00Z",
          updated_by: "fixture-admin",
          validation_errors: [],
          value_json: { mode: "all" },
          value_raw: "*",
        },
      ],
    });
    await expect(
      page.getByText("Could not refresh. You see the last known state."),
    ).toBeVisible();
    await sendEvent(page, { type: "fleet_telemetry_invalidated" });
    await expect
      .poll(async () =>
        (await sent<{ mode: string }>(page, "fleetSnapshotReads")).filter(
          ({ mode }) => mode === "live",
        ),
      )
      .not.toHaveLength(0);
    const overview = page.getByRole("region", { name: "Overview" });
    await expect(overview).toContainText("3Servers");
    await expect(overview).toContainText("Speed now");
  });

  test("the speed of now is no old one, while it cannot be read", async ({
    page,
  }) => {
    await openConsole(page, "#/servers");
    const speed = page
      .getByRole("region", { name: "Overview" })
      .locator("div")
      .filter({ has: page.getByText("Speed now", { exact: true }) })
      .last();
    await expect(speed).toContainText("MB/s");
    const failing = async (on: boolean) => {
      await page.evaluate((next) => {
        const own = window as typeof window & { __ratesFail?: boolean };
        if (own.__ratesFail === undefined) {
          const read = window.fetch.bind(window);
          window.fetch = async (input, init) => {
            const answer = await read(input, init);
            const url = input instanceof Request ? input.url : String(input);
            if (!own.__ratesFail || !/\/fleet\/snapshot\?/.test(url)) {
              return answer;
            }
            const body = (await answer.json()) as Record<string, unknown>;
            body.telemetry_network_rates = {
              data: null,
              error: "speeds are down for a test",
            };
            return new Response(JSON.stringify(body), {
              headers: { "Content-Type": "application/json" },
            });
          };
        }
        own.__ratesFail = next;
      }, on);
      await sendEvent(page, {
        client_id: FRA,
        gateway_id: "gateway-test",
        type: "agent_updated",
      });
    };
    await failing(true);
    await expect(speed).not.toContainText("MB/s");
    await expect(speed).toContainText("–");
    await failing(false);
    await expect(speed).toContainText("MB/s");
  });

  test("older remembered columns keep their choice and get new defaults", async ({
    page,
  }) => {
    await page.addInitScript(() =>
      localStorage.setItem(
        "vpsman.servers:v2",
        JSON.stringify({ columnVisibility: { provider: true }, pageSize: 50 }),
      ),
    );
    await openConsole(page, "#/servers");
    const columns = serverGrid(page).getByRole("columnheader");
    await expect(columns.filter({ hasText: "Provider" })).toHaveCount(1);
    await expect(columns.filter({ hasText: "Uptime" })).toHaveCount(0);
    await expect(columns.filter({ hasText: "CPU" })).toHaveCount(1);
  });

  test("the reasons for a problem keep their room, whatever else fits", async ({
    page,
  }) => {
    await openConsole(page, "#/servers", {
      agentListOverride: online(6).map((agent, index) => ({
        ...agent,
        display_name: `ams-premium-line-edge-${index}`,
        last_seen_at: new Date(Date.now() - 90 * 60_000).toISOString(),
        status: index < 3 ? "offline" : "online",
      })) as never,
    });
    const status = serverGrid(page)
      .locator(".gridCell[data-column=status]")
      .first();
    const table = serverGrid(page).locator(".gridTable");
    for (const width of [1280, 1440, 1680, 1920, 2560]) {
      await page.setViewportSize({ height: 900, width });
      await expect
        .poll(() => status.evaluate((cell) => cell.clientWidth))
        .toBeGreaterThanOrEqual(180);
      expect(
        await table.evaluate((grid) => grid.scrollWidth - grid.clientWidth),
        `${width} px`,
      ).toBeLessThanOrEqual(1);
    }
  });

  test("every column can be shown, and has its value", async ({ page }) => {
    await page.setViewportSize({ height: 900, width: 3_600 });
    await page.addInitScript(
      (ids) =>
        localStorage.setItem(
          "vpsman.servers:v2",
          JSON.stringify({
            columnVisibility: Object.fromEntries(ids.map((id) => [id, true])),
          }),
        ),
      OPTIONAL_COLUMNS,
    );
    await openConsole(page, "#/servers");
    const row = serverRow(page, SFO);
    // The price comes with the cards, the last of the values to arrive.
    await expect(row).toContainText("29.90");
    const headers = await serverGrid(page)
      .getByRole("columnheader")
      .allInnerTexts();
    const values = await row.getByRole("gridcell").allInnerTexts();
    const shown = Object.fromEntries(
      headers.map((header, index) => [
        header.trim(),
        values[index]?.replace(/\s+/g, " ").trim(),
      ]),
    );
    // The label is relative. Check the actual contact time of this server.
    const contact = row.getByRole("gridcell").nth(headers.findIndex((header) => header.trim() === "Last contact"));
    await expect(contact.locator("time")).toHaveAttribute("datetime", "2026-06-05T20:35:00Z");
    // What depends on the day is left out: "Renews", "Resets" and "Ping".
    expect(shown).toMatchObject({
      Agent: "0.5.44",
      "Agent rights": "Root",
      Alerts: "1 warning",
      Connections: "41",
      "Counted interfaces": "eth0+tx, ens3",
      CPU: "24%",
      Disk: "60%",
      "Disk used": "60 GB",
      "First IP address": "198.51.100.9",
      ID: "agent-sfo-01",
      "IP address": "198.51.100.10",
      Load: "0.71",
      Location: "US",
      Memory: "38%",
      "Memory used": "3.0 GB",
      Plan: "LN.V2.HKGv3",
      "Port speed": "1.5 Gbps",
      Price: "29.90 ¥/m",
      Provider: "alpha",
      Quota: "3.0 TB",
      Server: "🇺🇸edge-sfo-01 (fo01)",
      Tags: "role:edge",
      Traffic: "80.3%",
      "Traffic used": "2.4 of 3.0 TB",
      Uptime: "8d 3h",
    });
  });
});

test.describe("what can be done from the list", () => {
  test.beforeEach(({ isMobile }) => {
    test.skip(isMobile, "the same menus on every width");
  });

  test("a row leads to every tool of exactly that server", async ({ page }) => {
    await openConsole(page, "#/servers");
    for (const [action, address] of [
      ["Open", /#\/server\/agent-nyc-03$/],
      ["Terminal", /#\/server\/agent-nyc-03\/terminal$/],
      ["Files", /#\/server\/agent-nyc-03\/files$/],
      ["Processes", /#\/server\/agent-nyc-03\/processes$/],
      ["Traffic & billing", /#\/config\/traffic\/agent-nyc-03$/],
    ] as const) {
      await chooseForServer(page, NYC, action);
      await expect(page).toHaveURL(address);
      await goTo(page, "#/servers");
    }
    await chooseForServer(page, NYC, "Run command");
    await expect(page).toHaveURL(/#\/run/);
    await expect(page.locator("main")).toContainText("backup-nyc-03");
  });

  test("a server's terminal, files and command are one click away", async ({
    page,
  }) => {
    await openConsole(page, "#/servers");
    const button = (action: string) =>
      serverRow(page, NYC).getByRole("button", {
        name: new RegExp(`^${action}: `),
      });
    for (const [action, address] of [
      ["Terminal", /#\/server\/agent-nyc-03\/terminal$/],
      ["Files", /#\/server\/agent-nyc-03\/files$/],
      ["Run command", /#\/run$/],
    ] as const) {
      await button(action).click();
      await expect(page).toHaveURL(address);
      await goTo(page, "#/servers");
    }

    // A card with little room keeps the terminal; its menu has the rest.
    await goTo(page, "#/servers/cards");
    await expect(button("Files")).toBeHidden();
    await button("Terminal").click();
    await expect(page).toHaveURL(/#\/server\/agent-nyc-03\/terminal$/);
  });

  test("one selected server leads to its own files", async ({ page }) => {
    await openConsole(page, "#/servers");
    await selectServers(page, [FRA]);
    await page
      .getByRole("toolbar", { name: "Selection" })
      .getByRole("button", { exact: true, name: "Files" })
      .click();
    await expect(page).toHaveURL(/#\/server\/agent-fra-02\/files$/);
  });

  test("the bar offers each action once, for one server and for several", async ({
    page,
  }) => {
    await openConsole(page, "#/servers");
    const bar = page.getByRole("toolbar", { name: "Selection" });
    const offered = async () => {
      const menu = await openSelectionMenu(page);
      const labels = await menu
        .getByRole("menuitem")
        .evaluateAll((items) =>
          items.map(
            (item) =>
              item.querySelector(".menuItemText > span")?.textContent ?? "",
          ),
        );
      await page.keyboard.press("Escape");
      expect(new Set(labels).size).toBe(labels.length);
      return labels;
    };
    const inSight = ["Run command", "Files", "Edit tags", "Configure"];

    await selectServers(page, [FRA]);
    for (const name of inSight) {
      await expect(
        bar.getByRole("button", { exact: true, name }),
      ).toBeVisible();
    }
    const one = await offered();
    await expect(
      bar.getByRole("button", { name: "Update agent" }),
    ).toBeVisible();
    expect(one).not.toContain("Update agent");
    expect(one).toContain("Terminal");
    expect(one).toContain("Rename");
    expect(one).not.toContain("Compare");
    expect(one.slice(-4)).toEqual([
      "Suspend",
      "Restart agent",
      "Stop agent",
      "Delete",
    ]);

    await selectServers(page, [SFO]);
    for (const name of inSight) {
      await expect(
        bar.getByRole("button", { exact: true, name }),
      ).toBeVisible();
    }
    const several = await offered();
    await expect(
      bar.getByRole("button", { name: "Update agents" }),
    ).toBeVisible();
    expect(several).not.toContain("Update agents");
    expect(several).toContain("Compare");
    expect(several).not.toContain("Terminal");
    expect(several.slice(-4)).toEqual([
      "Suspend servers",
      "Restart agents",
      "Stop agents",
      "Delete servers",
    ]);

    await bar.getByRole("button", { name: "Run command" }).click();
    await expect(page).toHaveURL(/#\/run/);
    await expect(page.locator("main")).toContainText("core-fra-02");
    await expect(page.locator("main")).toContainText("edge-sfo-01");
  });

  test("updating a server asks here and canceling leaves the selection alone", async ({
    page,
  }) => {
    await openConsole(page, "#/servers");
    await selectServers(page, [FRA]);
    await page
      .getByRole("toolbar", { name: "Selection" })
      .getByRole("button", { name: "Update agent" })
      .click();
    await fillUnlockDialog(page);
    const dialog = page.getByRole("dialog", {
      name: "Update the agent on 1 server?",
    });
    await expect(dialog).toContainText("core-fra-02");
    await expect(dialog).toContainText(DEFAULT_UPDATE_VERSION_URL);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page).toHaveURL(/#\/servers$/);
    await expect(serverRow(page, FRA).getByRole("checkbox").first()).toBeChecked();
    expect(await sent(page, "jobs")).toHaveLength(0);
  });

  test("a backup starts right here, for the selected servers", async ({
    page,
  }) => {
    await openConsole(page, "#/servers");
    await selectServers(page, [FRA]);
    await chooseForSelection(page, "Back up now");
    const form = page.getByRole("dialog", { name: /back up/i });
    await expect(form).toContainText("core-fra-02");
    await expect(page).toHaveURL(/#\/servers$/);
  });

  test("servers are compared side by side, by any value", async ({ page }) => {
    await openConsole(page, "#/servers");
    await selectServers(page, [SFO, FRA]);
    await chooseForSelection(page, "Compare");
    const sheet = page.getByRole("dialog", { name: /compare/i });
    await expect(sheet).toContainText("edge-sfo-01");
    await expect(sheet).toContainText("core-fra-02");
    await expect(sheet).not.toContainText("backup-nyc-03");
  });

  test("IDs, addresses and the filter are copied with an answer", async ({
    context,
    page,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await openConsole(page, "#/servers");
    await selectServers(page, [SFO, FRA]);
    const copied = () => page.evaluate(() => navigator.clipboard.readText());
    await chooseForSelection(page, "Copy IDs");
    await expect(page.getByText("2 IDs copied")).toBeVisible();
    expect((await copied()).split("\n").sort()).toEqual([FRA, SFO]);
    await chooseForSelection(page, "Copy as filter");
    await expect(page.getByText("Filter copied")).toBeVisible();
    expect(parseServerChoice(await copied())?.servers.sort()).toEqual([FRA, SFO]);
    await chooseForSelection(page, "Copy tag query");
    await expect(page.getByText("Tag query copied")).toBeVisible();
    const tags = (await copied()).split(" || ");
    expect(tags).toEqual(expect.arrayContaining(["tag:country:US", "tag:country:DE"]));
    expect(tags.filter(tag => tag === "tag:provider:alpha")).toHaveLength(1);
    await chooseForSelection(page, "Copy IP addresses");
    await expect(page.getByText("2 IP addresses copied")).toBeVisible();
    expect((await copied()).split("\n").sort()).toEqual([
      "198.51.100.10",
      "203.0.113.20",
    ]);
  });

  test("the chosen servers become a new shared page", async ({ page }) => {
    await openConsole(page, "#/servers");
    await selectServers(page, [SFO, FRA]);
    await chooseForSelection(page, "Share");
    await expect(page).toHaveURL(/#\/monitoring\/shared\/new$/);
    const form = page.getByRole("dialog");
    await expect(form).toContainText("edge-sfo-01");
    await expect(form).toContainText("core-fra-02");
  });

  test("the whole list is shared as all servers, a part of it by name", async ({
    page,
  }) => {
    const share = page.getByRole("button", {
      name: "Share these servers on a page for others",
    });
    const form = page.getByRole("dialog");
    await openConsole(page, "#/servers");
    await share.click();
    await expect(form).toContainText("All servers");
    await page.goBack();
    await expect(form).toBeHidden();
    await stateTile(page, "Online").click();
    await expect.poll(() => shownServers(page)).toHaveLength(2);
    await share.click();
    await expect(form).toContainText("edge-sfo-01");
    await expect(form).toContainText("core-fra-02");
    await expect(form).not.toContainText("All servers");
  });
});

async function replaceUptimes(
  page: Page,
  source: { data: unknown[] | null; error: string | null },
) {
  await page.evaluate((next) => {
    (
      window as typeof window & {
        __vpsmanTestTelemetryUptimesSource: typeof next;
      }
    ).__vpsmanTestTelemetryUptimesSource = next;
  }, source);
  await sendEvent(page, {
    client_id: FRA,
    gateway_id: "gateway-test",
    type: "agent_updated",
  });
}
