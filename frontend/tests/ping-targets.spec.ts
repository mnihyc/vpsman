import {
  expect,
  test,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test";
import type {
  AgentView,
  MonitoringShareView,
  PingTargetAssignmentView,
  PingTargetDetailView,
  PingTargetMutationRequest,
  PingTargetView,
  RuntimeConfigDispatchRecord,
} from "../src/types";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import {
  closeSheet,
  openConsoleSubpage,
  rowBox,
  waitForConsoleShell,
} from "./support/consoleNavigation";
import { openFromSidebar } from "./support/networkHelpers";
import { expectClosed, pageProblems } from "./support/pageChecks";
import { gate, nextFrames } from "./support/requestGate";

const driftedTargetId = "11111111-aaaa-4111-8111-111111111111";
const stableTargetId = "22222222-bbbb-4222-8222-222222222222";
const createdTargetId = "33333333-cccc-4333-8333-333333333333";
const MAINTENANCE_TEST =
  "maintenance leaves ping targets and shared pages alone while nobody can tell who matches";

test.beforeEach(async ({ page }, testInfo) => {
  await installConsoleApiMock(page, {
    operatorScopesOverride: testInfo.title.includes("may only look")
      ? ["fleet:read", "network:read"]
      : undefined,
    schedulesOverride: testInfo.title === MAINTENANCE_TEST ? [] : undefined,
  });
});

test("the list says what each ping target does and who checks it", async ({
  page,
}) => {
  const api = await installPingTargetApiMock(page);
  await openPingTargets(page);
  const drifted = rowOf(page, "Frankfurt gateway");
  await expect(drifted).toContainText("fra.example.net");
  await expect(drifted).toContainText("Active");
  await expect(drifted).toContainText("others match now");
  const stable = rowOf(page, "Status endpoint");
  await expect(stable).toContainText("status.example.net:443");
  await expect(stable).toContainText("Not on all servers yet");
  await expect(stable).not.toContainText("others match now");

  // Servers that cannot be worked out are not offered as an update.
  await selectRow(page, stableTargetId);
  const update = selectionButton(page, "Update servers");
  await expect(update).toHaveAttribute("aria-disabled", "true");
  await selectRow(page, stableTargetId, false);
  await selectRow(page, driftedTargetId);
  await expect(update).not.toHaveAttribute("aria-disabled", "true");
  expect(await pageProblems(page)).toEqual([]);
  expect(api.requests).toEqual([]);
});

test("a ping target is put on the cards of chosen servers", async ({
  page,
}) => {
  const api = await installPingTargetApiMock(page);
  await openPingTargets(page);
  await rowOf(page, "Frankfurt gateway").click();
  const sheet = page.getByRole("dialog", { name: "Frankfurt gateway" });
  await expect(page).toHaveURL(new RegExp(`/ping/${driftedTargetId}$`));
  await expect(sheet).toContainText("ICMP fra.example.net");
  const servers = sheet.getByLabel(/data grid$/);
  await expect(servers.getByText("Shown", { exact: true })).toHaveCount(1);
  expect(await pageProblems(page)).toEqual([]);

  await rowBox(servers, "agent-fra-02").check();
  await selectionButton(page, "Show on cards").click();
  await expect(
    page.getByText(/^Frankfurt gateway is on the card of core-fra-02/),
  ).toBeVisible();
  await expect(servers.getByText("Shown", { exact: true })).toHaveCount(2);
  expect(api.requests).toEqual([
    {
      body: { client_ids: ["agent-fra-02"] },
      method: "POST",
      path: `/api/v1/ping-targets/${driftedTargetId}/primary`,
    },
  ]);
  // It stays known that other servers match the saved choice.
  await expect(sheet.getByText("Other servers match now")).toBeVisible();

  // From here, a server opens with its ping charts.
  await servers.getByRole("link", { name: /core-fra-02/ }).click();
  await expect(page).toHaveURL(/\?show=ping#\/server\/agent-fra-02\/metrics$/);
  await expect(
    page.getByRole("button", { exact: true, name: "Ping" }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("search and ticks stay while a target is open and another page is visited", async ({
  isMobile,
  page,
}) => {
  await installPingTargetApiMock(page);
  await openPingTargets(page);
  const search = page.getByRole("combobox", { name: /^Search / });
  await search.fill("example.net");
  await search.blur();
  await selectRow(page, driftedTargetId);
  await rowOf(page, "Status endpoint").click();
  await closeSheet(page, "Status endpoint");
  await expect(search).toHaveValue("example.net");
  await expect(selectionButton(page, "Pause")).toBeVisible();
  if (isMobile) return;

  await openFromSidebar(page, "Monitoring", "Shared pages");
  await expect(page).toHaveURL(/#\/monitoring\/shared$/);
  await openFromSidebar(page, "Monitoring", "Ping targets");
  await expect(search).toHaveValue("example.net");
  await expect(selectionButton(page, "Pause")).toBeVisible();
});

test("a target is edited, paused and put on a card from its row", async ({
  page,
}) => {
  await installPingTargetApiMock(page);
  await openPingTargets(page);
  const drifted = rowOf(page, "Frankfurt gateway");
  await drifted.getByRole("button", { name: /^Pause: / }).click();
  await page
    .getByRole("dialog", { name: "Pause Frankfurt gateway?" })
    .getByRole("button", { name: "Pause" })
    .click();
  await expect(drifted).toContainText("Paused");
  await drifted.getByRole("button", { name: /^Resume: / }).click();
  await page
    .getByRole("dialog", { name: "Resume Frankfurt gateway?" })
    .getByRole("button", { name: "Resume" })
    .click();
  await expect(drifted).toContainText("Active");

  await drifted.getByRole("button", { name: /^Edit: / }).click();
  const form = page.getByRole("dialog", { name: "Edit Frankfurt gateway" });
  // The port comes back with the kind of check it belongs to.
  await form.getByRole("radio", { name: /^TCP port/ }).check();
  await form.getByRole("textbox", { name: "Port" }).fill("8443");
  await form.getByRole("radio", { name: /^Ping/ }).check();
  await expect(form.getByRole("textbox", { name: "Port" })).toHaveCount(0);
  await expect(
    form.getByRole("button", { name: "Save changes" }),
  ).toHaveAttribute("aria-disabled", "true");
  await form.getByRole("radio", { name: /^TCP port/ }).check();
  await expect(form.getByRole("textbox", { name: "Port" })).toHaveValue("8443");
});

test("a new ping target is checked, reviewed and sent as it was reviewed", async ({
  page,
}) => {
  test.slow();
  const api = await installPingTargetApiMock(page);
  await openPingTargets(page);
  await page.getByRole("button", { name: "New ping target" }).first().click();
  const form = page.getByRole("dialog", { name: "New ping target" });
  const create = form.getByRole("button", { name: "Create ping target" });
  await create.click();
  await expect(
    form.getByText("Enter a host name or an IP address."),
  ).toBeVisible();
  await expect(form.getByLabel("Host or IP address")).toBeFocused();
  await form.getByLabel("Host or IP address").fill("created.example.net:443");
  await create.click();
  await expect(form.getByText(/Choose TCP to check a port/)).toBeVisible();

  await form.getByLabel("Host or IP address").fill("created.example.net");
  // The name follows the address until somebody types one.
  await expect(form.getByLabel("Name")).toHaveValue("created.example.net");
  await form.getByLabel("Name").fill("Created status check");
  await form.getByText("TCP port").click();
  await form.getByRole("textbox", { name: "Port" }).fill("443");
  expect(await pageProblems(page)).toEqual([]);
  await create.click();
  const question = page.getByRole("dialog", {
    name: "Create Created status check?",
  });
  await expect(question).toContainText("TCP created.example.net:443");
  await expect(question).toContainText("edge-sfo-01");
  expect(await pageProblems(page)).toEqual([]);
  expect(api.requests).toEqual([]);
  await question.getByRole("button", { name: "Create ping target" }).click();

  const created = rowOf(page, "Created status check");
  await expect(created).toBeVisible();
  await expect(form).toBeHidden();
  // The answer does not know the servers; the save itself worked them out.
  await expect(created).not.toContainText("others match now");
  expect(api.requests).toHaveLength(1);
  expect(api.requests[0]).toEqual({
    body: {
      confirmed: true,
      enabled: true,
      host: "created.example.net",
      name: "Created status check",
      port: 443,
      probe_kind: "tcp",
      selector_expression: "*",
      target_client_ids: ["agent-fra-02", "agent-nyc-03", "agent-sfo-01"],
    },
    method: "POST",
    path: "/api/v1/ping-targets",
  });
});

test("a change works out the servers again only when their choice changed", async ({
  page,
}) => {
  const api = await installPingTargetApiMock(page);
  const resolves = countRequests(page, "/api/v1/bulk/resolve");
  await openPingTargets(page);
  await rowAction(page, "Frankfurt gateway", "Edit");
  const form = page.getByRole("dialog", { name: "Edit Frankfurt gateway" });
  await expect(
    form.getByRole("button", { name: "Save changes" }),
  ).toBeDisabled();
  await form.getByLabel("Name").fill("Frankfurt router");
  await expect(form.getByText("its history starts again")).toHaveCount(0);
  await form.getByRole("button", { name: "Save changes" }).click();
  const rename = page.getByRole("dialog", {
    name: "Save changes to Frankfurt gateway?",
  });
  await expect(rename).toContainText(
    "Frankfurt router (was Frankfurt gateway)",
  );
  await expect(rename).toContainText("Its 2 servers stay the same");
  await rename.getByRole("button", { name: "Save changes" }).click();
  await expectClosed(rename, form);
  expect(await resolves()).toBe(0);
  expect(api.requests).toEqual([
    {
      body: {
        confirmed: true,
        enabled: true,
        host: "fra.example.net",
        name: "Frankfurt router",
        port: null,
        probe_kind: "icmp",
        selector_expression: "provider:alpha || country:DE",
        target_client_ids: ["agent-fra-02", "agent-sfo-01"],
      },
      method: "PUT",
      path: `/api/v1/ping-targets/${driftedTargetId}`,
    },
  ]);
  // The save did not look at the choice, so what was known stays.
  await expect(rowOf(page, "Frankfurt router")).toContainText(
    "others match now",
  );

  await rowAction(page, "Frankfurt router", "Edit");
  const again = page.getByRole("dialog", { name: "Edit Frankfurt router" });
  await again.getByRole("button", { name: "Remove country:DE" }).click();
  await again.getByLabel("Host or IP address").fill("fra2.example.net");
  await expect(again.getByText("its history starts again")).toBeVisible();
  await again.getByRole("button", { name: "Save changes" }).click();
  const change = page.getByRole("dialog", { name: /^Save changes to/ });
  await expect(change).toContainText("Its history starts again");
  await expect(change).toContainText("Removed (1)");
  await expect(change).toContainText("core-fra-02");
  await change.getByRole("button", { name: "Save changes" }).click();
  await expectClosed(change, again);
  expect(await resolves()).toBe(1);
  expect(api.requests[1].body).toMatchObject({
    host: "fra2.example.net",
    selector_expression: "provider:alpha",
    target_client_ids: ["agent-sfo-01"],
  });
  await expect(rowOf(page, "Frankfurt router")).not.toContainText(
    "others match now",
  );
});

test("typing while a review is prepared drops the review", async ({ page }) => {
  await installPingTargetApiMock(page);
  let release: (() => void) | undefined;
  await page.exposeFunction("holdResolve", () => {
    return new Promise<void>((resolve) => {
      release = resolve;
    });
  });
  await openPingTargets(page);
  await page.evaluate(() => {
    const send = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      if (String(input).includes("/bulk/resolve")) {
        await (
          window as unknown as { holdResolve: () => Promise<void> }
        ).holdResolve();
      }
      return send(input, init);
    };
  });
  await page.getByRole("button", { name: "New ping target" }).first().click();
  const form = page.getByRole("dialog", { name: "New ping target" });
  await form.getByLabel("Host or IP address").fill("first.example.net");
  await form.getByRole("button", { name: "Create ping target" }).click();
  await expect.poll(() => release !== undefined).toBe(true);
  await form.getByLabel("Host or IP address").fill("second.example.net");
  release?.();
  await page.waitForTimeout(300);
  await expect(page.getByRole("dialog", { name: /^Create / })).toHaveCount(0);
});

test("servers are updated with the changes that were shown", async ({
  page,
}) => {
  const api = await installPingTargetApiMock(page);
  await openPingTargets(page);
  await rowOf(page, "Frankfurt gateway").click();
  await page.getByRole("button", { name: "Show the changes" }).click();
  const question = page.getByRole("dialog", {
    name: "Update the servers of Frankfurt gateway?",
  });
  await expect(question).toContainText("Added (1)");
  await expect(question).toContainText("backup-nyc-03");
  await expect(question).toContainText("Removed (1)");
  await expect(question).toContainText("core-fra-02");
  await expect(question).toContainText("1 server");
  expect(await pageProblems(page)).toEqual([]);
  await question.getByRole("button", { name: "Update servers" }).click();
  await expect(question).toBeHidden();
  const path = "/api/v1/ping-targets/update-targets";
  expect(api.requests).toEqual([
    {
      body: { confirmed: false, target_ids: [driftedTargetId] },
      method: "POST",
      path,
    },
    {
      body: {
        confirmed: true,
        preview_hash: "assignment-preview",
        target_ids: [driftedTargetId],
      },
      method: "POST",
      path,
    },
  ]);
  await expect(page.getByText("Other servers match now")).toHaveCount(0);

  // A second look finds nothing, and changes nothing.
  api.drifted = true;
  api.previewEmpty = true;
  await closeSheet(page, "Frankfurt gateway");
  await refresh(page);
  await rowAction(page, "Frankfurt gateway", "Update servers");
  await expect(page.getByText("Nothing to update")).toBeVisible();
  expect(api.requests).toHaveLength(3);
});

test("ping targets are paused, resumed and deleted as they were chosen", async ({
  page,
}) => {
  test.slow();
  const api = await installPingTargetApiMock(page);
  await openPingTargets(page);
  await selectRow(page, driftedTargetId);
  await selectRow(page, stableTargetId);
  await selectionButton(page, "Pause").click();
  const pause = page.getByRole("dialog", { name: "Pause 2 ping targets?" });
  await expect(pause).toContainText("Frankfurt gateway, Status endpoint");
  await pause.getByRole("button", { name: "Pause" }).click();
  await expect(rowOf(page, "Frankfurt gateway")).toContainText("Paused");
  await expect(rowOf(page, "Status endpoint")).toContainText("Paused");

  await rowAction(page, "Status endpoint", "Resume");
  await page
    .getByRole("dialog", { name: "Resume Status endpoint?" })
    .getByRole("button", { name: "Resume" })
    .click();
  await expect(rowOf(page, "Status endpoint")).not.toContainText("Paused");

  await rowAction(page, "Status endpoint", "Delete");
  const remove = page.getByRole("dialog", { name: "Delete Status endpoint?" });
  const confirm = remove.getByRole("button", { name: "Delete" });
  await expect(confirm).toBeDisabled();
  await remove.getByRole("textbox").fill("DELETE 2");
  await expect(confirm).toBeDisabled();
  await remove.getByRole("textbox").fill("DELETE 1");
  await confirm.click();
  await expect(rowOf(page, "Status endpoint")).toHaveCount(0);
  expect(api.requests.map(({ body }) => body)).toEqual([
    {
      action: "disable",
      confirmed: true,
      target_ids: [driftedTargetId, stableTargetId],
    },
    { action: "enable", confirmed: true, target_ids: [stableTargetId] },
    { action: "delete", confirmed: true, target_ids: [stableTargetId] },
  ]);
});

test("servers that did not get a change are named with the reason", async ({
  page,
}) => {
  const api = await installPingTargetApiMock(page);
  api.sync = [
    { client_id: "agent-sfo-01", error: null, job_id: "1", status: "queued" },
    {
      client_id: "agent-fra-02",
      error: "Its gateway is not connected",
      job_id: null,
      status: "queue_failed",
    },
  ];
  await openPingTargets(page);
  await rowAction(page, "Frankfurt gateway", "Edit");
  const form = page.getByRole("dialog", { name: "Edit Frankfurt gateway" });
  await form.getByLabel("Name").fill("Frankfurt router");
  await form.getByRole("button", { name: "Save changes" }).click();
  await page
    .getByRole("dialog", { name: /^Save changes to/ })
    .getByRole("button", { name: "Save changes" })
    .click();
  const report = page.getByRole("alert").filter({ hasText: "did not get" });
  await expect(report).toContainText(
    "Frankfurt router saved, but 1 server did not get the change",
  );
  await expect(report).toContainText(
    /core-fra-02.*Its gateway is not connected/,
  );
  const router = rowOf(page, "Frankfurt router");
  await expect(router).toContainText("Failed on 1");
  // It stays until somebody has read it, also over the target itself.
  await router.click();
  const sheet = page.getByRole("dialog", { name: "Frankfurt router" });
  await expect(sheet.getByRole("alert")).toContainText("did not get");
  await expect(sheet).toContainText("Failed on 1");
  await closeSheet(page, "Frankfurt router");
  await report.getByRole("button", { name: "Dismiss" }).click();
  await expect(report).toHaveCount(0);
});

test("a refused change stays open with the reason and can be repeated", async ({
  page,
}) => {
  const api = await installPingTargetApiMock(page);
  api.refuse = { error: "ping_target_update_stale", status: 409 };
  await openPingTargets(page);
  await rowAction(page, "Frankfurt gateway", "Pause");
  const question = page.getByRole("dialog", { name: /^Pause Frankfurt/ });
  await question.getByRole("button", { name: "Pause" }).click();
  await expect(question.getByRole("alert")).toContainText(
    "Someone changed this ping target in the meantime",
  );
  api.refuse = null;
  await question.getByRole("button", { name: "Pause" }).click();
  await expect(question).toBeHidden();
  await expect(rowOf(page, "Frankfurt gateway")).toContainText("Paused");
});

test("order and colors are arranged once for everyone", async ({ page }) => {
  test.slow();
  const api = await installPingTargetApiMock(page);
  await openPingTargets(page);
  await page.getByRole("button", { name: "Order and colors" }).click();
  const sheet = page.getByRole("dialog", { name: "Order and colors" });
  const names = sheet.getByRole("listitem").locator("strong");
  await expect(names).toHaveText(["Frankfurt gateway", "Status endpoint"]);
  await expect(sheet.getByRole("button", { name: "Save" })).toBeDisabled();
  expect(await pageProblems(page)).toEqual([]);

  await sheet.getByRole("button", { name: "Move Status endpoint" }).focus();
  await page.keyboard.press("Space");
  await expect(
    sheet.getByRole("button", { name: "Move Status endpoint" }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(100);
  await page.keyboard.press("ArrowUp");
  await page.waitForTimeout(100);
  await page.keyboard.press("Space");
  await expect(names).toHaveText(["Status endpoint", "Frankfurt gateway"]);

  await sheet
    .getByRole("button", { name: /^Change the color of Status endpoint/ })
    .click();
  const picker = page.getByRole("dialog", { name: "Color of Status endpoint" });
  await picker.getByLabel("Hex color").fill("#12");
  await expect(picker.getByText("Use #RGB or #RRGGBB.")).toBeVisible();
  await picker.getByLabel("Hex color").fill("#c0f");
  await picker.getByLabel("Hue").press("ArrowRight");
  await expect(picker.getByLabel("Hex color")).not.toHaveValue("#c0f");
  await picker.getByRole("button", { name: "#D93025" }).click();
  await expect(picker.getByLabel("Hex color")).toHaveValue("#D93025");
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Order and colors saved")).toBeVisible();
  expect(api.requests).toEqual([
    {
      body: {
        targets: [
          { color: "#D93025", target_id: stableTargetId },
          { color: "#1A73E8", target_id: driftedTargetId },
        ],
      },
      method: "PUT",
      path: "/api/v1/ping-targets/display",
    },
  ]);
  await expect(page.locator("[data-row-id]").first()).toHaveAttribute(
    "data-row-id",
    stableTargetId,
  );
});

test("unsaved work is only given up on purpose", async ({ page }) => {
  await installPingTargetApiMock(page);
  await openPingTargets(page);
  await page.getByRole("button", { name: "New ping target" }).first().click();
  const form = page.getByRole("dialog", { name: "New ping target" });
  await page.keyboard.press("Escape");
  await expect(form).toBeHidden();

  await page.getByRole("button", { name: "New ping target" }).first().click();
  await form.getByLabel("Host or IP address").fill("keep.example.net");
  await page.keyboard.press("Escape");
  const question = page.getByRole("dialog", {
    name: "Discard this ping target?",
  });
  await question.getByRole("button", { name: "Keep editing" }).click();
  await expect(form.getByLabel("Host or IP address")).toHaveValue(
    "keep.example.net",
  );
  await form.getByRole("button", { name: "Cancel" }).click();
  await question.getByRole("button", { name: "Discard" }).click();
  await expectClosed(question, form);
  await expect(page).toHaveURL(/\/monitoring\/ping$/);
});

test("the list, a sheet and its question work with the keyboard alone", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name.includes("mobile"),
    "a phone shows cards instead of rows",
  );
  await installPingTargetApiMock(page);
  await openPingTargets(page);
  const row = rowOf(page, "Frankfurt gateway");
  await row.focus();
  await page.keyboard.press("ArrowDown");
  await expect(rowOf(page, "Status endpoint")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Frankfurt gateway" });
  const remove = sheet.getByRole("button", { exact: true, name: "Delete" });
  await remove.press("Enter");
  const question = page.getByRole("dialog", { name: /^Delete Frankfurt/ });
  await expect(question).toBeVisible();
  // Escape closes one layer at a time and gives the focus back.
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(remove).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(row).toBeFocused();
});

test("an account that may only look is told so on every action", async ({
  page,
}) => {
  const api = await installPingTargetApiMock(page);
  await openPingTargets(page);
  const create = page.getByRole("button", { name: "New ping target" }).first();
  await expect(create).toHaveAttribute("aria-disabled", "true");
  await create.hover();
  await expect(page.getByRole("tooltip")).toContainText(
    "may look at ping targets but not change them",
  );
  await rowOf(page, "Frankfurt gateway").click();
  const sheet = page.getByRole("dialog", { name: "Frankfurt gateway" });
  for (const name of ["Pause", "Edit"]) {
    await expect(sheet.getByRole("button", { name })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  }
  expect(api.requests).toEqual([]);
});

test("an address of a ping target opens it, and a wrong one says so", async ({
  page,
}) => {
  await installPingTargetApiMock(page);
  await page.goto(`/#/monitoring/ping/${driftedTargetId}`);
  await waitForConsoleShell(page);
  const sheet = page.getByRole("dialog", { name: "Frankfurt gateway" });
  await expect(sheet.getByText("core-fra-02")).toBeVisible();
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(page).toHaveURL(/\/monitoring\/ping$/);
  await page.goto("/#/monitoring/ping/unknown");
  await expect(page.getByText("This ping target does not exist")).toBeVisible();
  await page.goto("/#/monitoring/ping/new");
  await expect(
    page.getByRole("dialog", { name: "New ping target" }),
  ).toBeVisible();
});

test("a failed refresh keeps the list and says from when it is", async ({
  page,
}) => {
  const api = await installPingTargetApiMock(page);
  await openPingTargets(page);
  api.failReads = true;
  await refresh(page);
  const notice = page.getByRole("status").filter({
    hasText: "Could not refresh. Showing",
  });
  await expect(notice).toBeVisible({ timeout: 15_000 });
  await expect(rowOf(page, "Frankfurt gateway")).toBeVisible();
  api.failReads = false;
  await notice.getByRole("button", { name: "Try again" }).click();
  await expect(notice).toHaveCount(0);
});

test("a committed Ping target mutation fences a held list read and coalesces one trailing refresh", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name.includes("mobile"),
    "list ownership is viewport independent",
  );
  await installPingTargetApiMock(page);
  await openPingTargets(page);
  await expect(rowOf(page, "Frankfurt gateway")).toBeVisible();
  const staleRecords = pingTargetFixtures();
  let createdTarget: PingTargetView | null = null;
  let listGets = 0;
  const held = gate();
  const trailing = gate();
  await page.route(/\/api\/v1\/ping-targets$/, async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      listGets += 1;
      if (listGets === 1) {
        held.start();
        await held.released;
        await json(route, staleRecords);
        return;
      }
      if (listGets === 2) {
        trailing.start();
        await trailing.released;
      }
      await json(
        route,
        createdTarget ? [createdTarget, ...staleRecords] : staleRecords,
      );
      return;
    }
    const body = request.postDataJSON() as PingTargetMutationRequest;
    createdTarget = createdFrom(body);
    await route.fallback();
  });

  await refresh(page);
  await held.started;
  await page.getByRole("button", { name: "New ping target" }).first().click();
  const form = page.getByRole("dialog", { name: "New ping target" });
  await form.getByLabel("Host or IP address").fill("concurrent.example.net");
  await form.getByLabel("Name").fill("Concurrent status check");
  await form.getByRole("button", { name: "Create ping target" }).click();
  await page
    .getByRole("dialog", { name: "Create Concurrent status check?" })
    .getByRole("button", { name: "Create ping target" })
    .click();
  const created = rowOf(page, "Concurrent status check");
  await expect(created).toBeVisible();
  expect(listGets).toBe(1);

  held.release();
  await trailing.started;
  await nextFrames(page);
  await expect(created).toBeVisible();
  expect(listGets).toBe(2);

  trailing.release();
  await expect(
    page.getByRole("button", { name: "Refresh", exact: true }),
  ).not.toHaveAttribute("aria-busy", "true");
  expect(listGets).toBe(2);
  await expect(created).toBeVisible();
});

test("the list stays idle and usable while it is read again", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name.includes("mobile"),
    "the request lifecycle is viewport independent",
  );
  await installPingTargetApiMock(page);
  let target = {
    ...pingTargetFixtures()[0],
    name: "Cloud resolver",
    target_update_available: false,
  };
  let listGets = 0;
  let detailGets = 0;
  let hold: ReturnType<typeof gate> | null = null;
  await page.route(/\/api\/v1\/ping-targets(?:\/.*)?$/, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/ping-targets") {
      listGets += 1;
      if (hold) await hold.released;
      await json(route, [target]);
    } else {
      detailGets += 1;
      await json(route, { assignments: [], target });
    }
  });
  await openPingTargets(page);
  const row = rowOf(page, "Cloud resolver");
  await expect(row).toBeVisible();
  const first = listGets;
  expect(first).toBeLessThanOrEqual(2);

  await page.evaluate(() => {
    const socket = (
      window as typeof window & { __vpsmanTestWebSockets: EventTarget[] }
    ).__vpsmanTestWebSockets.at(-1);
    for (let index = 0; index < 100; index += 1) {
      socket?.dispatchEvent(
        new MessageEvent("message", {
          data: JSON.stringify({ type: "fleet_telemetry_invalidated" }),
        }),
      );
    }
  });
  const search = page.getByRole("combobox", { name: "Search ping targets" });
  await search.fill("Cloud");
  await page.waitForTimeout(100);
  expect({ detailGets, listGets }).toEqual({ detailGets: 0, listGets: first });

  hold = gate();
  target = { ...target, assigned_count: 7 };
  await refresh(page);
  await expect.poll(() => listGets).toBe(first + 1);
  await expect(row).toBeVisible();
  await search.fill("resolver");
  await expect(search).toHaveValue("resolver");
  await expect(row.locator('[data-column="assigned"]')).toHaveText("2");
  hold.release();
  await expect(row.locator('[data-column="assigned"]')).toHaveText("7");
  expect({ detailGets, listGets }).toEqual({
    detailGets: 0,
    listGets: first + 1,
  });
});

test(MAINTENANCE_TEST, async ({ page }) => {
  await installPingTargetApiMock(page);
  const [, unknownPing] = pingTargetFixtures();
  const unknownShare: MonitoringShareView = {
    created_at: "2026-07-31T08:00:00Z",
    created_by: "operator",
    expires_at: "2099-07-31T08:00:00Z",
    first_visited_at: null,
    id: "77777777-7777-4777-8777-777777777777",
    last_visited_at: null,
    name: "Customer page",
    revoked_at: null,
    selector_expression: "vps.rules:network.port_speed",
    status: "active",
    target_client_ids: ["agent-sfo-01"],
    target_count: 1,
    target_update_available: false,
    target_update_evidence_available: false,
    updated_at: "2026-07-31T09:00:00Z",
    visibility: {
      billing: false,
      detail_history: true,
      identity_context: false,
      network: true,
      ping: true,
      resources: true,
      system_information: false,
      traffic: true,
    },
    visitor_count: 0,
  };
  await page.route(/\/api\/v1\/ping-targets$/, (route) =>
    json(route, [unknownPing]),
  );
  await page.route(/\/api\/v1\/monitoring-shares(?:\?.*)?$/, (route) =>
    json(route, [unknownShare]),
  );
  await page.goto("/");
  await waitForConsoleShell(page);
  await openConsoleSubpage(page, "System", "maintenance");

  const lists = page.getByLabel(/^Saved server lists .* data grid$/);
  for (const name of [unknownPing.name, unknownShare.name]) {
    const row = lists.locator("[data-row-id]").filter({ hasText: name });
    await expect(row).toContainText("so the list stays as it is");
    await expect(
      row.getByRole("button", { name: /^Update servers: / }),
    ).toHaveAttribute("aria-disabled", "true");
  }
  await expect(page.getByRole("button", { name: /^Update all/ })).toHaveCount(
    0,
  );
});

/* Finding things ------------------------------------------------------------------ */

async function openPingTargets(page: Page) {
  await page.goto("/");
  await waitForConsoleShell(page);
  await openConsoleSubpage(page, "Observability", "ping_targets");
  await expect(page.locator("[data-row-id]").first()).toBeVisible();
}

function rowOf(page: Page, name: string): Locator {
  return page
    .getByLabel("Ping targets data grid")
    .locator("[data-row-id]")
    .filter({ hasText: name });
}

async function selectRow(page: Page, id: string, on = true) {
  await rowBox(page, id).setChecked(on);
}

/** An action on the selected rows; the last ones may be in the menu. */
function selectionButton(page: Page, name: string): Locator {
  return page
    .getByRole("toolbar", { name: "Selection" })
    .last()
    .getByRole("button", { exact: true, name });
}

async function rowAction(page: Page, row: string, action: string) {
  await rowOf(page, row)
    .getByRole("button", { name: /actions/i })
    .click();
  await page.getByRole("menuitem", { exact: true, name: action }).click();
}

async function refresh(page: Page) {
  await page.getByRole("button", { exact: true, name: "Refresh" }).click();
}

function countRequests(page: Page, path: string): () => Promise<number> {
  return () =>
    page.evaluate(
      (pathname) =>
        (
          (
            window as typeof window & {
              __vpsmanFetchRequests?: Array<{ url: string }>;
            }
          ).__vpsmanFetchRequests ?? []
        ).filter(({ url }) => new URL(url, location.href).pathname === pathname)
          .length,
      path,
    );
}

/* The control plane ------------------------------------------------------------------ */

type PingApi = {
  drifted: boolean;
  failReads: boolean;
  /** The next preview finds nothing to change. */
  previewEmpty: boolean;
  refuse: { error: string; status: number } | null;
  /** Everything that changes something, in order. */
  requests: Array<{ body: unknown; method: string; path: string }>;
  sync: RuntimeConfigDispatchRecord[];
};

/** Ping targets that remember what is done to them. */
async function installPingTargetApiMock(page: Page): Promise<PingApi> {
  const api: PingApi = {
    drifted: true,
    failReads: false,
    previewEmpty: false,
    refuse: null,
    requests: [],
    sync: [],
  };
  let targets = pingTargetFixtures();
  let primaries = ["agent-sfo-01"];
  const update = (id: string, patch: Partial<PingTargetView>) => {
    targets = targets.map((target) =>
      target.id === id ? { ...target, ...patch } : target,
    );
    return targets.find((target) => target.id === id)!;
  };
  const listed = () =>
    targets.map((target) =>
      target.id === driftedTargetId
        ? { ...target, target_update_available: api.drifted }
        : target,
    );
  const detail = (id: string): PingTargetDetailView => {
    const target = listed().find((candidate) => candidate.id === id)!;
    return {
      assignments: target.target_client_ids.map((clientId) =>
        assignmentFixture(id, clientId, primaries.includes(clientId)),
      ),
      target,
    };
  };

  await page.route(/\/api\/v1\/monitoring\/cards(?:\?.*)?$/, (route) =>
    json(route, {
      items: [],
      limit: 1_000,
      next_offset: null,
      offset: 0,
      total: 0,
    }),
  );
  await page.route(/\/api\/v1\/ping-targets(?:\/.*)?$/, async (route) => {
    const request = route.request();
    const method = request.method();
    const path = new URL(request.url()).pathname;
    if (method === "GET") {
      if (api.failReads) {
        await json(route, { error: "ping_targets_unavailable" }, 500);
        return;
      }
      const id = path.split("/")[4];
      if (!id) await json(route, listed());
      else if (targets.some((target) => target.id === id)) {
        await json(route, detail(id));
      } else await json(route, { error: "ping_target_not_found" }, 404);
      return;
    }
    const body = request.postDataJSON();
    api.requests.push({ body, method, path });
    if (api.refuse) {
      await json(route, { error: api.refuse.error }, api.refuse.status);
      return;
    }
    if (path === "/api/v1/ping-targets") {
      const created = createdFrom(body as PingTargetMutationRequest);
      targets = [...targets, created];
      await json(route, {
        runtime_sync: api.sync,
        target: {
          assignments: [],
          // Without the right to read settings the API cannot say more.
          target: { ...created, target_update_evidence_available: false },
        },
      });
      return;
    }
    if (path.endsWith("/display")) {
      const rows = (
        body as { targets: Array<{ color: string; target_id: string }> }
      ).targets.map((row, index) => ({
        display_color: row.color.toLowerCase(),
        display_order: index,
        target_id: row.target_id,
      }));
      for (const { target_id: id, ...display } of rows) update(id, display);
      await json(route, rows);
      return;
    }
    if (path.endsWith("/update-targets")) {
      const { confirmed } = body as { confirmed: boolean };
      const changes = [
        {
          added_client_ids: api.previewEmpty ? [] : ["agent-nyc-03"],
          removed_client_ids: api.previewEmpty ? [] : ["agent-fra-02"],
          selector_expression: "provider:alpha || country:DE",
          target_id: driftedTargetId,
          target_name: "Frankfurt gateway",
          unchanged_count: 1,
        },
      ];
      if (confirmed) {
        api.drifted = false;
        update(driftedTargetId, {
          target_client_ids: ["agent-nyc-03", "agent-sfo-01"],
        });
      }
      await json(route, {
        applied: confirmed,
        changes,
        preview_hash: "assignment-preview",
        runtime_sync: confirmed ? api.sync : [],
      });
      return;
    }
    if (path.endsWith("/lifecycle")) {
      const { action, target_ids: ids } = body as {
        action: string;
        target_ids: string[];
      };
      if (action === "delete") {
        targets = targets.filter((target) => !ids.includes(target.id));
      } else {
        for (const id of ids) update(id, { enabled: action === "enable" });
      }
      await json(route, {
        action,
        affected_target_ids: ids,
        runtime_sync: api.sync,
      });
      return;
    }
    const id = path.split("/")[4];
    if (path.endsWith("/primary")) {
      primaries = [
        ...primaries,
        ...(body as { client_ids: string[] }).client_ids,
      ];
      update(id, { primary_count: primaries.length });
      await json(route, { runtime_sync: [], target: detail(id) });
      return;
    }
    const request_ = body as PingTargetMutationRequest;
    update(id, {
      enabled: request_.enabled,
      host: request_.host,
      name: request_.name,
      port: request_.port ?? null,
      probe_kind: request_.probe_kind,
      selector_expression: request_.selector_expression,
      target_client_ids: request_.target_client_ids,
    });
    const saved = detail(id);
    await json(route, {
      runtime_sync: api.sync,
      target: {
        ...saved,
        target: { ...saved.target, target_update_available: false },
      },
    });
  });
  return api;
}

function pingTargetFixtures(): PingTargetView[] {
  return [
    targetFixture({
      display_color: "#1a73e8",
      display_order: 0,
      host: "fra.example.net",
      id: driftedTargetId,
      name: "Frankfurt gateway",
      primary_count: 1,
      runtime_sync: { reason: "2 applied", state: "applied" },
      selector_expression: "provider:alpha || country:DE",
      target_client_ids: ["agent-sfo-01", "agent-fra-02"],
      target_update_available: true,
    }),
    targetFixture({
      display_color: "#188038",
      display_order: 1,
      host: "status.example.net",
      id: stableTargetId,
      name: "Status endpoint",
      port: 443,
      primary_count: 0,
      probe_kind: "tcp",
      runtime_sync: { reason: "1 stale", state: "stale" },
      selector_expression: "vps.rules:network.port_speed",
      target_client_ids: ["agent-nyc-03"],
      target_update_evidence_available: false,
    }),
  ];
}

function targetFixture(
  patch: Partial<PingTargetView> & { target_client_ids: string[] },
): PingTargetView {
  return {
    assigned_count: patch.target_client_ids.length,
    created_at: "2026-07-31T08:00:00Z",
    enabled: true,
    generation: 3,
    host: "status.example.net",
    id: createdTargetId,
    name: "Ping target",
    port: null,
    primary_count: 0,
    probe_kind: "icmp",
    runtime_sync: { reason: "", state: "unknown" },
    selector_expression: "*",
    target_update_available: false,
    target_update_evidence_available: true,
    updated_at: "2026-07-31T09:00:00Z",
    ...patch,
  };
}

function createdFrom(body: PingTargetMutationRequest): PingTargetView {
  return targetFixture({
    enabled: body.enabled ?? true,
    generation: 1,
    host: body.host,
    id: createdTargetId,
    name: body.name,
    port: body.port ?? null,
    probe_kind: body.probe_kind,
    selector_expression: body.selector_expression ?? "*",
    target_client_ids: body.target_client_ids ?? [],
  });
}

const SERVER_NAMES: Record<string, string> = {
  "agent-fra-02": "core-fra-02",
  "agent-nyc-03": "backup-nyc-03",
  "agent-sfo-01": "edge-sfo-01",
};

function assignmentFixture(
  targetId: string,
  clientId: string,
  isPrimary: boolean,
): PingTargetAssignmentView {
  const client: AgentView = {
    capabilities: {
      can_apply_process_limits: true,
      can_attempt_privileged_ops: true,
      can_manage_runtime_tunnels: true,
      max_job_timeout_secs: 3_600,
      privilege_mode: "root",
    },
    display_name: SERVER_NAMES[clientId] ?? clientId,
    id: clientId,
    status: "online",
    tags: [],
  };
  return {
    assigned_at: "2026-07-31T08:30:00Z",
    client,
    is_primary: isPrimary,
    target_id: targetId,
  };
}

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({
    body: JSON.stringify(body),
    contentType: "application/json",
    status,
  });
}
