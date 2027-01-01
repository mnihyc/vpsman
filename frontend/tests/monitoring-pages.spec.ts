import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import {
  chooseMetric,
  controlHistories,
  MONITORED,
  openMonitoring,
} from "./support/monitoringHistoryMock";
import { openFromSidebar } from "./support/networkHelpers";
import { pageProblems } from "./support/pageChecks";
import {
  goTo,
  openConsole,
  readsOf,
  sent,
  toast,
} from "./support/serverHelpers";

const OVERVIEW = "/api/v1/dashboard/overview";
const TUNNEL = "dddddddd-eeee-4fff-8000-111111111111";

// The preferences of the mock add the end of the id to every name.
const TOKYO = "Tokyo edge (0001)";
const BERLIN = "Berlin DB (0002)";
const PARIS = "Paris web (0003)";
const OSLO = "Oslo cache (0004)";
const LIMA = "Lima spare (0005)";

/* Servers -------------------------------------------------------------------------- */

test("the busiest servers come first, each with its curve", async ({
  isMobile,
  page,
}) => {
  await openMonitoring(page, "#/monitoring");
  await expect(
    page.getByRole("heading", { level: 1 }),
  ).toContainText("Servers");
  await expect(names(page)).toHaveText([TOKYO, BERLIN, PARIS, OSLO, LIMA]);
  await expect(row(page, TOKYO)).toContainText("91%");
  // It does not report, so its last value would be a lie.
  await expect(row(page, LIMA)).toContainText("Offline");
  await expect(chart(page, "CPU by server")).toHaveAccessibleName(
    reads([TOKYO, "91%"], [BERLIN, "55%"], [PARIS, "20%"], [OSLO, "5%"]),
  );
  expect(await readsOf(page, OVERVIEW)).toEqual([]);
  expect(await readsOf(page, history("lima-0005"))).toEqual([]);
  const [asked, ...more] = await readsOf(page, history("tokyo-0001"));
  expect(more).toEqual([]);
  expect(Object.fromEntries(new URLSearchParams(asked))).toEqual({
    points: "145",
    projection: "resources",
    window: "1d",
  });
  expect(await pageProblems(page)).toEqual([]);

  if (isMobile) {
    // At the phone fold, comparing and opening a server are separate taps.
    const third = row(page, PARIS);
    const pick = third.locator("label");
    const link = third.getByRole("link");
    const control = await page.getByLabel("Order").boundingBox();
    for (const target of [pick, link]) {
      await expect(target).toBeInViewport({ ratio: 1 });
      expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(
        control!.height,
      );
    }
    await pick.tap();
    await expect(tick(page, PARIS)).toBeChecked();
    await expect(chart(page, "CPU by server")).toHaveAccessibleName(
      only([PARIS, "20%"]),
    );
    await link.tap();
    await expect(page).toHaveURL(/#\/server\/paris-0003\/metrics$/);
    return;
  }

  await row(page, BERLIN).getByRole("link").click();
  await expect(page).toHaveURL(/#\/server\/berlin-0002\/metrics$/);
});

test("metric, range and order are part of the address", async ({ page }) => {
  test.slow(); // Loads the console twice.
  await openMonitoring(page, "#/monitoring");
  await expect(chart(page, "CPU by server")).toHaveAccessibleName(
    reads([TOKYO, "91%"]),
  );
  await chooseMetric(page, "Memory");
  await expect(page).toHaveURL(/\?metric=memory&window=1d#\/monitoring$/);
  await expect(names(page).first()).toHaveText(BERLIN);
  await range(page, "Last 7 days");
  await expect
    .poll(async () => (await windowsOf(page, "berlin-0002")).at(-1))
    .toBe("7d");
  await expect(chart(page, "Memory by server")).toHaveAccessibleName(
    reads([BERLIN, "88%"]),
  );
  await page.getByLabel("Order").selectOption({ label: "Name" });
  await expect(names(page)).toHaveText([BERLIN, LIMA, OSLO, PARIS, TOKYO]);

  await page.reload();
  await expect(names(page).nth(1)).toHaveText(LIMA);
  await expectRange(page, "Last 7 days");

  // Every step back shows what was there, without what was chosen later.
  await page.goBack();
  await expect(names(page).nth(1)).toHaveText(PARIS);
  await expectRange(page, "Last 7 days");
  await page.goBack();
  await expectRange(page, "Last day");
  await expect(chart(page, "Memory by server")).toBeVisible();
  await expect(names(page).nth(1)).toHaveText(PARIS);
  await page.goBack();
  await expect(chart(page, "CPU by server")).toBeVisible();
  await expect(names(page).first()).toHaveText(TOKYO);
  await expectRange(page, "Last day");
});

test("speed and traffic add up, or get one line for each server", async ({
  page,
}) => {
  await openMonitoring(page, "#/monitoring");
  await chooseMetric(page, "Network");
  // 104.8 Mbit/s in both directions together.
  await expect(chart(page, "Network of all servers")).toHaveAccessibleName(
    /Received 6\.[56] MB\/s, Sent 6\.[56] MB\/s/,
  );
  expect(await readsOf(page, OVERVIEW)).toHaveLength(1);
  await expect(row(page, TOKYO)).toContainText("10.0 MB/s");
  await page.getByLabel("Direction").selectOption({ label: "Sent" });
  await expect(row(page, TOKYO)).toContainText("5.0 MB/s");
  await expect(chart(page, "Network of all servers")).not.toHaveAccessibleName(
    /Received/,
  );

  await page.getByRole("button", { name: "By server" }).click();
  await expect(chart(page, "Network by server")).toHaveAccessibleName(
    reads([TOKYO, "5.0 MB/s"], [PARIS, "1.0 MB/s"]),
  );
  await chooseMetric(page, "Traffic");
  await expect(names(page).first()).toHaveText(PARIS);
  await expect(row(page, PARIS)).toContainText("120%");
  // Written like everywhere else, so 100.3% is not taken for 100%.
  await expect(row(page, TOKYO)).toContainText("90.0%");
  await page.getByRole("button", { name: "All together" }).click();
  await expect(chart(page, "Traffic of all servers")).toBeVisible();
  expect(await pageProblems(page)).toEqual([]);
});

test("ticks, the sum of all and the direction survive every switch of metric and order", async ({
  page,
}) => {
  await openMonitoring(page, "#/monitoring");
  await chooseMetric(page, "Network");
  await page.getByLabel("Direction").selectOption({ label: "Sent" });
  await expect(chart(page, "Network of all servers")).toBeVisible();

  // A tick asks for that server, and the sum gives it back afterwards.
  await tick(page, TOKYO).check();
  await tick(page, PARIS).check();
  const lines = chart(page, "Network by server");
  await expect(lines).toHaveAccessibleName(
    only([TOKYO, "5.0 MB/s"], [PARIS, "1.0 MB/s"]),
  );
  await page.getByRole("button", { name: "All together" }).click();
  await expect(chart(page, "Network of all servers")).toBeVisible();
  await expect(tick(page, TOKYO)).toBeChecked();
  await expect(page).toHaveURL(/lines=total/);
  await page.getByRole("button", { name: "Show the 2 ticked servers" }).click();
  await expect(lines).toHaveAccessibleName(
    only([TOKYO, "5.0 MB/s"], [PARIS, "1.0 MB/s"]),
  );

  // Ordering by the traffic of the range leaves the chart as it is.
  await page.getByRole("button", { name: "All together" }).click();
  await chooseMetric(page, "Traffic");
  await page.getByLabel("Order").selectOption({ label: "Most in this range" });
  await expect(chart(page, "Traffic of all servers")).toBeVisible();
  await chooseMetric(page, "Memory");
  await expect(chart(page, "Memory by server")).toHaveAccessibleName(
    only([TOKYO, "35%"], [PARIS, "40%"]),
  );
  await chooseMetric(page, "Traffic");
  await expect(chart(page, "Traffic of all servers")).toBeVisible();
  await expect(page.getByLabel("Order")).toHaveValue("range");
  await expect(page.getByLabel("Direction")).toHaveValue("sent");
});

test("how many servers are charted, and how finely, is chosen on the page", async ({
  page,
}) => {
  await openMonitoring(page, "#/monitoring");
  const curves = chart(page, "CPU by server");
  await expect(curves).toHaveAccessibleName(
    only([TOKYO, "91%"], [BERLIN, "55%"], [PARIS, "20%"], [OSLO, "5%"]),
  );
  await page.getByLabel("Servers in the chart").selectOption("3");
  await expect(curves).toHaveAccessibleName(
    only([TOKYO, "91%"], [BERLIN, "55%"], [PARIS, "20%"]),
  );
  const saved = await sent(page, "operatorPreferences");
  expect(saved.at(-1)).toMatchObject({ dashboard_resource_top_limit: 3 });

  await page.getByLabel("Detail").selectOption({ label: "High" });
  await expect
    .poll(async () =>
      (await readsOf(page, history("tokyo-0001"))).map((search) =>
        Number(new URLSearchParams(search).get("points")),
      ),
    )
    .toEqual([145, expect.any(Number)]);
  const [normal, high] = (await readsOf(page, history("tokyo-0001"))).map(
    (search) => Number(new URLSearchParams(search).get("points")),
  );
  expect(high).toBeGreaterThan(normal);
});

test("servers and tunnels show the same time, and each page comes back as it was", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the pages are tabs on a phone");
  test.slow(); // Visits both pages twice.
  await openMonitoring(page, "#/monitoring");
  await chooseMetric(page, "Memory");
  await page.getByLabel("Order").selectOption({ label: "Name" });
  await range(page, "Last 7 days");
  await tick(page, OSLO).check();
  await page.getByLabel("Find servers").fill("o");

  await openFromSidebar(page, "Monitoring", "Tunnels");
  await expectRange(page, "Last 7 days");
  // The same words find a tunnel by its servers.
  await expect(page.getByLabel("Find tunnels")).toHaveValue("o");
  await page.getByRole("button", { name: "Order by packet loss" }).click();
  await range(page, "Last 30 days");

  await openFromSidebar(page, "Monitoring", "Servers");
  await expectRange(page, "Last 30 days");
  await expect(chart(page, "Memory by server")).toHaveAccessibleName(
    only([OSLO, "10%"]),
  );
  await expect(page.getByLabel("Order")).toHaveValue("name");
  await expect(page.getByLabel("Find servers")).toHaveValue("o");

  await openFromSidebar(page, "Monitoring", "Tunnels");
  await expect(
    page.getByRole("button", { name: "Order by packet loss" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expectRange(page, "Last 30 days");
});

test("ticked servers are compared, and one can be left out for good", async ({
  page,
}) => {
  await openMonitoring(page, "#/monitoring");
  await tick(page, OSLO).check();
  await tick(page, PARIS).check();
  await expect(page).toHaveURL(/servers=oslo-0004%2Cparis-0003/);
  const curves = chart(page, "CPU by server");
  await expect(curves).toHaveAccessibleName(only([OSLO, "5%"], [PARIS, "20%"]));
  await page.getByRole("button", { name: "Show the top servers" }).click();
  await expect(tick(page, OSLO)).not.toBeChecked();
  await expect(curves).toHaveAccessibleName(reads([TOKYO, "91%"]));

  await row(page, TOKYO)
    .getByRole("button", { name: `Options for ${TOKYO}` })
    .click();
  await page.getByRole("menuitem", { name: /^Leave out of charts/ }).click();
  await expect(toast(page)).toContainText("Left out of charts");
  await expect(row(page, TOKYO)).toContainText("Left out of charts");
  await expect(curves).not.toHaveAccessibleName(reads([TOKYO]));
  const saved = await sent(page, "operatorPreferences");
  expect(saved.at(-1)).toMatchObject({
    dashboard_curve_exclusions: ["exact:tokyo-0001"],
  });
  // A tick is a choice of its own.
  await tick(page, TOKYO).check();
  await expect(curves).toHaveAccessibleName(only([TOKYO, "91%"]));
});

test("servers are left out of charts by what they have in common", async ({
  page,
}) => {
  await openMonitoring(page, "#/monitoring");
  const curves = chart(page, "CPU by server");
  await expect(curves).toHaveAccessibleName(reads([BERLIN, "55%"]));
  await page
    .getByRole("button", { name: "Leave servers out of charts" })
    .click();
  const settings = page.getByRole("dialog", { name: "Left out of charts" });
  const add = settings.getByRole("button", { name: "Leave out" });
  await settings.getByLabel("With the tag").fill("provider:beta");
  await expect(settings).toContainText("3 of 5 servers match");
  await add.click();
  await expect(settings).toContainText("Tag provider:beta");
  await settings
    .getByLabel("Leave out servers by")
    .selectOption({ label: "Name contains" });
  const text = settings.getByRole("textbox", { name: "Name contains" });
  await text.fill("oslo");
  await expect(settings).toContainText("1 of 5 servers match");
  await text.press("Enter");
  await expect(settings).toContainText("Name contains oslo");
  await expect(text).toHaveValue("");
  await expect(curves).toHaveAccessibleName(only([TOKYO, "91%"]));
  // The page says so even when the rules are out of sight.
  await expect(page.getByText("4 left out", { exact: true })).toBeVisible();
  const saved = await sent(page, "operatorPreferences");
  expect(saved.at(-1)).toMatchObject({
    dashboard_curve_exclusions: ["tag:provider:beta", "name:oslo"],
  });
  expect(await pageProblems(page)).toEqual([]);
  await settings
    .getByRole("button", { name: "Remove rule Tag provider:beta" })
    .click();
  await expect(curves).toHaveAccessibleName(
    only([TOKYO, "91%"], [BERLIN, "55%"], [PARIS, "20%"]),
  );
});

test("from the ninth line on, colors return as dashed lines in the chart and the list", async ({
  page,
}) => {
  const servers = Array.from({ length: 11 }, (_, index) => ({
    ...MONITORED[0],
    cpu: (90 - index * 5) / 100,
    id: `node-${index + 1}`,
    name: `Node ${index + 1}`,
  }));
  await page.addInitScript(recordStrokes);
  const ids = servers.slice(0, 10).map((server) => server.id);
  await openMonitoring(page, `?servers=${ids.join()}#/monitoring`, { servers });
  const looks = () =>
    page.locator(".monSwatch").evaluateAll((all) =>
      all.flatMap((swatch) => {
        const { background } = (swatch as HTMLElement).style;
        const color = /var\((--c\d)\)/.exec(background)?.[1];
        const line = background.includes("gradient") ? "dashed" : "solid";
        return color ? [`${color} ${line}`] : [];
      }),
    );
  const eight = [1, 2, 3, 4, 5, 6, 7, 8].map((color) => `--c${color} solid`);
  await expect
    .poll(looks)
    .toEqual([...eight, "--c1 dashed", "--c2 dashed"]);
  await expect.poll(() => dashedTwins(page)).toBe(2);

  // The newcomer gets the free look, wherever its line is in the order.
  const box = (number: number) =>
    page.getByRole("checkbox", { name: `Show Node ${number} (` });
  await box(1).uncheck();
  await box(11).check();
  await expect
    .poll(looks)
    .toEqual([...eight.slice(1), "--c1 dashed", "--c2 dashed", "--c1 solid"]);
  await page.evaluate(() =>
    (window as unknown as { __strokes: Set<string> }).__strokes.clear(),
  );
  // Pointing at a line draws all of them anew.
  await box(9).hover();
  await expect.poll(() => dashedTwins(page)).toBe(2);
});

test("groups add speeds up and average the rest", async ({ page }) => {
  await openMonitoring(page, "#/monitoring");
  await page.getByLabel("Group").selectOption({ label: "By provider" });
  const beta = page.getByRole("region", { name: "beta" });
  await expect(beta).toContainText("3 servers, 1 not reporting");
  await expect(beta).toContainText("37.5%");
  await expect(beta).toContainText(`highest 55%, ${BERLIN}`);
  await expect(beta.getByRole("listitem")).toHaveCount(3);
  await chooseMetric(page, "Network");
  await expect(beta).toContainText("3.0 MB/s");

  // A folded group stays folded, also after another grouping.
  await beta.getByRole("button", { expanded: true }).first().click();
  await expect(beta.getByRole("listitem")).toHaveCount(0);
  await page.getByLabel("Group").selectOption({ label: "By country" });
  await expect(page.locator(".monRow")).toHaveCount(5);
  await page.getByLabel("Group").selectOption({ label: "By provider" });
  await expect(beta.getByRole("listitem")).toHaveCount(0);
  await page.getByRole("button", { name: "Fold all groups" }).click();
  await expect(page.locator(".monRow")).toHaveCount(0);
  await page.getByRole("button", { name: "Open all groups" }).click();
  await expect(beta.getByRole("listitem")).toHaveCount(3);
  await page.getByLabel("Find servers").fill("role:db");
  await expect(page.locator(".monRow")).toHaveCount(1);
  await expect(row(page, BERLIN)).toBeVisible();
  expect(await pageProblems(page)).toEqual([]);
});

test("a young fleet begins with the range that holds its history", async ({
  page,
}) => {
  test.slow(); // Visits two pages.
  await openMonitoring(page, "#/monitoring", {
    servers: MONITORED.map((server) => ({ ...server, sinceMinutes: 40 })),
  });
  await expectRange(page, "Last hour");
  await expect(chart(page, "CPU by server")).toHaveAccessibleName(
    reads([TOKYO, "91%"]),
  );
  expect(await windowsOf(page, "tokyo-0001")).toEqual(["1d", "1h"]);

  // One server decides for itself, until somebody chooses a range.
  await goTo(page, "#/server/tokyo-0001/metrics");
  await expectRange(page, "Last hour");
  await range(page, "Last 8 hours");
  await goTo(page, "#/monitoring");
  await expectRange(page, "Last 8 hours");
  await expect(chart(page, "CPU by server")).toHaveAccessibleName(
    reads([TOKYO, "91%"]),
  );
  expect((await windowsOf(page, "tokyo-0001")).at(-1)).toBe("8h");
});

test("a failed refresh keeps the curves and says from when they are", async ({
  page,
}) => {
  await openMonitoring(page, "#/monitoring");
  const curves = chart(page, "CPU by server");
  await expect(curves).toHaveAccessibleName(reads([TOKYO, "91%"]));
  await controlHistories(page, { fail: "/monitoring?" });
  await page.getByRole("button", { exact: true, name: "Refresh" }).click();
  const old = page.getByText(/^Could not refresh\. Showing/);
  await expect(old).toBeVisible();
  await expect(curves).toHaveAccessibleName(reads([TOKYO, "91%"]));
  expect(await pageProblems(page)).toEqual([]);
  await controlHistories(page, { fail: "" });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(old).toHaveCount(0);

  await controlHistories(page, { fail: "tokyo-0001/monitoring" });
  await range(page, "Last 7 days");
  await expect(
    page.getByText("The history of 1 of 4 servers could not be loaded"),
  ).toBeVisible();
  await expect(curves).toHaveAccessibleName(reads([BERLIN, "55%"]));
});

test("a view is saved, found again and sent as a link", async ({
  context,
  page,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openMonitoring(page, "#/monitoring");
  await chooseMetric(page, "Memory");
  await range(page, "Last 7 days");
  await page.getByLabel("Group").selectOption({ label: "By provider" });
  const views = page.getByRole("dialog", { name: "Saved views" });
  const open = page.getByRole("button", { exact: true, name: "Save view" });
  await open.click();
  await views.getByLabel("Save what you see as").fill("Memory of a week");
  expect(await pageProblems(page)).toEqual([]);
  await views.getByRole("button", { exact: true, name: "Save" }).click();
  await expect(toast(page)).toContainText('View "Memory of a week" saved');
  const view = page.getByLabel("View", { exact: true });
  await expect(view).toHaveValue("Memory of a week");

  await chooseMetric(page, "CPU");
  await range(page, "Last day");
  await page.getByLabel("Group").selectOption({ label: "No groups" });
  // One choice on the page brings all of it back.
  await expect(view).toHaveValue("");
  await view.selectOption("Memory of a week");
  await expect(page).toHaveURL(/metric=memory/);
  await expect(page.getByLabel("Group")).toHaveValue("provider");
  await expectRange(page, "Last 7 days");

  await open.click();
  await views.getByRole("button", { name: "Copy link" }).click();
  await expect(
    views.getByRole("button", { name: "Link copied" }),
  ).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(Object.fromEntries(new URL(link).searchParams)).toMatchObject({
    group: "provider",
    metric: "memory",
    window: "7d",
  });
  await views
    .getByRole("button", { name: "Delete view Memory of a week" })
    .click();
  await expect(views.getByText("Memory of a week")).toHaveCount(0);
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expect(views.getByText("Memory of a week")).toBeVisible();
});

test("the values of a chart can be read as a table and exported", async ({
  page,
}) => {
  await openMonitoring(page, "#/monitoring");
  await expect(chart(page, "CPU by server")).toHaveAccessibleName(
    reads([TOKYO, "91%"]),
  );
  const options = page.getByRole("button", { name: "CPU by server options" });
  await options.click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Export CSV" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("servers-cpu-1d.csv");
  const [head, first] = (await readFile(await file.path(), "utf8")).split("\n");
  expect(head).toContain([TOKYO, BERLIN, PARIS, OSLO].join());
  expect(first).toContain("0.91,0.55,0.2,0.05");
  await options.click();
  await page.getByRole("menuitem", { name: "Show as table" }).click();
  const table = page.getByRole("table");
  await expect(table.getByRole("columnheader")).toHaveText([
    /Time/,
    TOKYO,
    BERLIN,
    PARIS,
    OSLO,
  ]);
  await expect(table.getByRole("row").nth(1)).toContainText("91%");

  // The page shows tables until somebody asks for a chart again.
  await chooseMetric(page, "Memory");
  await expect(table.getByRole("row").nth(1)).toContainText("88%");
  await goTo(page, "#/server/tokyo-0001");
  await goTo(page, "#/monitoring");
  await expect(table.getByRole("row").nth(1)).toBeVisible();
});

test("links of the former dashboards open the same view", async ({ page }) => {
  test.slow(); // Loads the console four times.
  await openMonitoring(
    page,
    "?dashboard=resource_capacity&resource_metric=memory_used&group_by=providers#/observability/dashboards",
  );
  await expect(page).toHaveURL(/metric=memory/);
  await expect(page).toHaveURL(/#\/monitoring$/);
  await expect(page.getByLabel("Group")).toHaveValue("provider");
  await expect(chart(page, "Memory by server")).toBeVisible();

  await page.goto(
    "/?dashboard=network_traffic&network_view=traffic&window=7d#/observability/dashboards",
  );
  await expect(chart(page, "Traffic of all servers")).toBeVisible();
  await expectRange(page, "Last 7 days");

  await page.goto(
    "/?resource_metric=disk_free&scope_kind=provider&scope_value=beta#/observability/fleet-metrics",
  );
  await expect(names(page)).toHaveText([BERLIN, PARIS, LIMA]);
  await expect(chart(page, "Disk by server")).toBeVisible();

  await page.goto("/?dashboard=fleet_operations#/observability/dashboards");
  await expect(page).toHaveURL(/#\/home$/);
});

/* Tunnels -------------------------------------------------------------------------- */

test("three charts keep their height in a low window", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "a phone scrolls the whole page");
  await openConsole(page, "#/monitoring/tunnels");
  await expect(chart(page, "Speed by tunnel")).toBeVisible();
  for (const [width, height] of [
    [1440, 789],
    [1366, 650],
    [1920, 1080],
  ]) {
    await page.setViewportSize({ height, width });
    const cards = await page.locator(".monChart > .chartCard").evaluateAll((all) =>
      all.map((card) => {
        const { bottom, top } = card.getBoundingClientRect();
        return { bottom, drawnTo: top + card.scrollHeight, top };
      }),
    );
    expect(cards).toHaveLength(3);
    for (const [index, card] of cards.entries()) {
      expect(card.drawnTo, `${width}x${height}`).toBeLessThanOrEqual(
        card.bottom + 1,
      );
      if (index > 0) {
        expect(card.top).toBeGreaterThanOrEqual(cards[index - 1].bottom);
      }
    }
  }
});

test("tunnels are compared by latency, loss and speed at once", async ({
  isMobile,
  page,
}) => {
  await openConsole(page, "#/monitoring/tunnels");
  const tunnel = page.locator(".monRow").filter({ hasText: "sfo-fra-gre" });
  // Every value stands in the list, whatever it is ordered by.
  for (const value of ["12.4 ms", "100%", "10.1 Mbps", "of 100 Mbps"]) {
    await expect(tunnel).toContainText(value);
  }
  if (!isMobile) {
    await expect(
      tunnel.getByRole("meter", { name: "Share of the set bandwidth" }),
    ).toHaveAttribute("aria-valuenow", /^10/);
  }
  const charts = page.getByRole("group", { exact: true, name: "Charts" });
  if (isMobile) {
    // A phone begins with one, so that the list is not out of sight.
    await expect(chart(page, "Packet loss by tunnel")).toHaveCount(0);
    await charts.getByRole("button", { exact: true, name: "All" }).tap();
  }
  for (const label of ["Latency", "Packet loss", "Speed"]) {
    await expect(chart(page, `${label} by tunnel`)).toBeVisible();
  }
  await expect(chart(page, "Speed by tunnel")).toHaveAccessibleName(
    /10\.1 Mbps/,
  );
  expect(await pageProblems(page)).toEqual([]);

  // One alone shows both of its ends.
  await tunnel.getByRole("checkbox").check();
  await expect(page).toHaveURL(new RegExp(`tunnels=${TUNNEL}`));
  await expect(
    page.getByRole("heading", { name: "Latency, sfo-fra-gre" }),
  ).toBeVisible();
  await expect(chart(page, "Latency by tunnel")).toHaveAccessibleName(
    /From edge-sfo-01/,
  );

  // A large chart of one of them, and all three again.
  await charts.getByRole("button", { exact: true, name: "Speed" }).click();
  await expect(chart(page, "Latency by tunnel")).toHaveCount(0);
  await expect(chart(page, "Speed by tunnel")).toHaveAccessibleName(
    /10\.1 Mbps/,
  );
  await expect(tunnel.getByRole("checkbox")).toBeChecked();
  await charts.getByRole("button", { exact: true, name: "All" }).click();
  await expect(chart(page, "Latency by tunnel")).toBeVisible();
  expect(await pageProblems(page)).toEqual([]);

  await tunnel.getByRole("link", { name: "sfo-fra-gre" }).click();
  await expect(page).toHaveURL(new RegExp(`#/network/tunnel/${TUNNEL}`));
});

test("a link to the former network metrics opens the same metric", async ({
  page,
}) => {
  await openConsole(
    page,
    "?network_metric=throughput#/observability/network-metrics",
  );
  await expect(page).toHaveURL(/\?metric=speed#\/monitoring\/tunnels$/);
  await expect(chart(page, "Speed by tunnel")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Order by speed" }),
  ).toHaveAttribute("aria-pressed", "true");
  // Tests belong to the page of a tunnel; here nothing can be started.
  await expect(
    page.getByRole("main").getByRole("button", { name: /Run|Apply|Delete|Create/ }),
  ).toHaveCount(0);
});

/* Finding things ------------------------------------------------------------------- */

/** Notes the color of every line on a canvas and whether it is dashed. */
function recordStrokes() {
  const strokes = new Set<string>();
  Object.assign(window, { __strokes: strokes });
  const context = CanvasRenderingContext2D.prototype;
  const stroke = context.stroke;
  context.stroke = function (this: CanvasRenderingContext2D, path?: Path2D) {
    const dashed = this.getLineDash().length > 0;
    strokes.add(`${dashed ? "dashed" : "solid"} ${this.strokeStyle}`);
    if (path) stroke.call(this, path);
    else stroke.call(this);
  };
}

/** Dashed lines in the color of a solid one. -1 if one has a color of its own. */
function dashedTwins(page: Page): Promise<number> {
  return page.evaluate(() => {
    const all = [...(window as unknown as { __strokes: Set<string> }).__strokes];
    const dashed = all.filter((stroke) => stroke.startsWith("dashed "));
    return dashed.every((stroke) =>
      all.includes(stroke.replace("dashed", "solid")),
    )
      ? dashed.length
      : -1;
  });
}

type Value = [name: string, value?: string];

/** Latest values, as a chart reads them out. */
function reads(...values: Value[]): RegExp {
  const text = values.map((value) => value.join(" ")).join(", ");
  return new RegExp(text.replace(/[.()/]/g, "\\$&"));
}

/** The same, and no other line. */
function only(...values: Value[]): RegExp {
  return new RegExp(`values: ${reads(...values).source}\\.$`);
}

function names(page: Page): Locator {
  return page.locator(".monRow .monRowName a");
}

function row(page: Page, name: string): Locator {
  return page.locator(".monRow").filter({ hasText: name });
}

function tick(page: Page, name: string): Locator {
  return page.getByRole("checkbox", { name: `Show ${name} in the chart` });
}

function chart(page: Page, label: string): Locator {
  return page.getByRole("figure", { name: new RegExp(`^${label}`) });
}

function rangeButton(page: Page, name: string): Locator {
  return page
    .getByRole("group", { name: "Time range" })
    .getByRole("button", { name });
}

async function range(page: Page, name: string) {
  await rangeButton(page, name).click();
}

async function expectRange(page: Page, name: string) {
  await expect(rangeButton(page, name)).toHaveAttribute("aria-pressed", "true");
}

function history(id: string): string {
  return `/api/v1/clients/${id}/monitoring`;
}

async function windowsOf(page: Page, id: string): Promise<string[]> {
  return (await readsOf(page, history(id))).map(
    (search) => new URLSearchParams(search).get("window") ?? "",
  );
}

test("on touch screens a comparison bar and the row's actions stay visible together", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "touch layout");
  await openMonitoring(page, "#/monitoring");
  const server = row(page, TOKYO);
  const meter = server.getByRole("meter");
  const actions = server.getByRole("button", { name: /^Options for/ });
  await expect(meter).toBeVisible();
  await expect(actions).toBeVisible();
  await actions.tap();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(meter).toBeVisible();
  expect(await pageProblems(page)).toEqual([]);
});

test("a short screen pairs the CPU metric and period and keeps the full date picker", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openConsole(page, "?window=1d#/monitoring");
  const period = page.getByRole("group", { name: "Time range", exact: true });
  await expect(period.getByRole("button", { name: /Last day/ })).toBeVisible();
  for (const name of ["Order", "Group"]) {
    const input = page.getByRole("combobox", { name, exact: true });
    await expect(input).toBeVisible();
    await expect
      .poll(() =>
        input.evaluate(
          (control) =>
            control.getBoundingClientRect().bottom <=
            document.querySelector(".mobileTabs")!.getBoundingClientRect().top,
        ),
      )
      .toBe(true);
  }
  await period.getByRole("button", { name: /Last day/ }).click();
  await expect(
    page.getByRole("button", { name: "Last hour", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Last hour", exact: true }).click();
  await expect(period.getByRole("button", { name: /Last hour/ })).toBeVisible();
  await expect(page).toHaveURL(/window=1h/);
});
