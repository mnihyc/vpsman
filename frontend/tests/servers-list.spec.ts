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

async function chooseView(
  page: Page,
  choose: (view: Page) => Promise<unknown>,
) {
  await page.getByRole("button", { exact: true, name: "View" }).click();
  await choose(page);
  await page.keyboard.press("Escape");
}

/** Column headings are named after sorting too, hence the exact label. */
function sortBy(page: Page) {
  return page.getByLabel("Sort", { exact: true });
}

function filter(page: Page, name: string) {
  return serverGrid(page).getByRole("button", { name: new RegExp(`^${name}`) });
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
  await expect(filter(page, "All")).toContainText("6");
  await expect(filter(page, "Offline")).toContainText("1");
  await expect(filter(page, "Suspended")).toContainText("1");
  await filter(page, "Offline").click();
  await expect(page).toHaveURL(/\?state=offline#\/servers$/);
  expect(await shownServers(page)).toEqual(["fixture-agent-001"]);

  await serverRow(page, "fixture-agent-001").getByRole("link").first().click();
  await expect(page).toHaveURL(/#\/server\/fixture-agent-001$/);
  await page.goBack();
  await expect(filter(page, "Offline")).toHaveAttribute("aria-pressed", "true");
  expect(await shownServers(page)).toEqual(["fixture-agent-001"]);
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
  await expect(filter(page, "Needs attention")).toHaveText("Needs attention");
  await expect(page.locator(".pageSummary")).toHaveText("2 servers");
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
  await expect(upkeep).not.toContainText("Backup:");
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
    await chooseView(page, (view) =>
      view.getByLabel("Group", { exact: true }).selectOption("state"),
    );
    const grid = serverGrid(page);
    const offline = grid.getByRole("button", { name: /^Offline/, expanded: true });
    await expect(offline).toBeVisible();
    // The group on top is the one whose hidden row used to be counted.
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
    await chooseView(page, (view) =>
      sortBy(view).selectOption({ label: "Name" }),
    );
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
    await page.getByRole("button", { exact: true, name: "View" }).click();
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

  test("table and cards are two looks of one list, remembered with its size", async ({
    page,
  }) => {
    test.slow(); // Loads the console twice.
    await openConsole(page, "#/servers");
    await chooseView(page, async (view) => {
      await view.getByRole("button", { exact: true, name: "Cards" }).click();
      await view.getByRole("button", { name: "Detailed" }).click();
      await sortBy(view).selectOption({ label: "Traffic, amount" });
    });
    await expect(page).toHaveURL(/#\/servers\/cards$/);
    const card = serverRow(page, SFO);
    await expect(card).toContainText("Traffic");
    await expect(card).toContainText("Uptime");
    await expect(card).toContainText("29.90 ¥/m");
    expect((await shownServers(page))[0]).toBe(SFO);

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
      await expect(page.locator(".pageSummary")).toContainText(
        count === 1 ? "1 server" : `${count} servers`,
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
    const speed = page.locator(".pageSummary");
    await sendEvent(page, { type: "fleet_telemetry_invalidated" });
    await expect
      .poll(async () =>
        (await sent<{ mode: string }>(page, "fleetSnapshotReads")).filter(
          ({ mode }) => mode === "live",
        ),
      )
      .not.toHaveLength(0);
    // The summary leaves the speed out while a source is missing.
    await expect(speed).toContainText("3 servers");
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
      "Agent version": "0.5.44",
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
      Location: expect.stringMatching(/US$/),
      Memory: "38%",
      "Memory used": "3.0 GB",
      Plan: "LN.V2.HKGv3",
      "Port speed": "1.5 Gbps",
      Price: "29.90 ¥/m",
      Provider: "alpha",
      Quota: "3.0 TB",
      Server: "edge-sfo-01 (fo01)",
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
      ["Traffic and billing…", /#\/config\/traffic\/agent-nyc-03$/],
    ] as const) {
      await chooseForServer(page, NYC, action);
      await expect(page).toHaveURL(address);
      await goTo(page, "#/servers");
    }
    await chooseForServer(page, NYC, "Run command");
    await expect(page).toHaveURL(/#\/run/);
    await expect(page.locator("main")).toContainText("backup-nyc-03");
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
    const inSight = ["Run command", "Files", "Edit tags…", "Configure"];

    await selectServers(page, [FRA]);
    for (const name of inSight) {
      await expect(
        bar.getByRole("button", { exact: true, name }),
      ).toBeVisible();
    }
    const one = await offered();
    await expect(
      bar.getByRole("button", { name: "Update agent…" }),
    ).toBeVisible();
    expect(one).not.toContain("Update agent…");
    expect(one).toContain("Terminal");
    expect(one).toContain("Rename…");
    expect(one).not.toContain("Compare");
    expect(one.slice(-4)).toEqual([
      "Suspend…",
      "Restart agent…",
      "Stop agent…",
      "Delete…",
    ]);

    await selectServers(page, [SFO]);
    for (const name of inSight) {
      await expect(
        bar.getByRole("button", { exact: true, name }),
      ).toBeVisible();
    }
    const several = await offered();
    await expect(
      bar.getByRole("button", { name: "Update agents…" }),
    ).toBeVisible();
    expect(several).not.toContain("Update agents…");
    expect(several).toContain("Compare");
    expect(several).not.toContain("Terminal");
    expect(several.slice(-4)).toEqual([
      "Suspend servers…",
      "Restart agents…",
      "Stop agents…",
      "Delete servers…",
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
      .getByRole("button", { name: "Update agent…" })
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
    await chooseForSelection(page, "Back up now…");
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
    await chooseForSelection(page, "Share…");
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
    await filter(page, "Online").click();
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
