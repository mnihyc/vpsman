import { expect, test, type Locator, type Page } from "@playwright/test";
import type { MonitoringShareView } from "../src/types";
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
import {
  activeShareId,
  createdShareId,
  installSharedPagesApiMock,
  json,
  shareFixture,
  type SharedPagesApi,
} from "./support/sharedPageFixtures";

const SHARES = "/api/v1/monitoring-shares";
const FIRST_VISIBILITY = {
  billing: false,
  detail_history: true,
  identity_context: false,
  network: true,
  ping: true,
  resources: true,
  system_information: false,
  traffic: true,
};

let api: SharedPagesApi;

test.beforeEach(async ({ page }, testInfo) => {
  await installConsoleApiMock(page, {
    operatorScopesOverride: testInfo.title.includes("may only look")
      ? ["fleet:read", "sharing:read"]
      : undefined,
  });
  api = await installSharedPagesApiMock(page);
});

test("a page is created from what was reviewed, and its link is ready to copy", async ({
  context,
  page,
}) => {
  test.slow();
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openSharedPages(page);
  await expect(rowOf(page, "Customer status")).toBeVisible();
  await page.getByRole("button", { name: "New shared page" }).first().click();
  const form = page.getByRole("dialog", { name: "New shared page" });
  const create = form.getByRole("button", { name: "Create page" });
  await create.click();
  await expect(form.getByText("Enter a name.")).toBeVisible();
  // Nobody shares the whole fleet by not looking.
  await expect(
    form.getByText("Choose at least one server or tag."),
  ).toBeVisible();
  await form.getByLabel("Name", { exact: true }).fill("Regional customer view");
  await chooseAllServers(page, form);

  // The system alone is enough for a history, names alone are not.
  const seen = (label: string) => form.getByRole("checkbox", { name: label });
  await seen("System").check();
  for (const label of [
    "Resources",
    "Network speed",
    "Traffic",
    "Ping results",
  ]) {
    await seen(label).uncheck();
  }
  await expect(seen("History")).toBeChecked();
  await seen("System").uncheck();
  await expect(seen("History")).not.toBeChecked();
  await expect(seen("History")).toBeDisabled();
  for (const label of [
    "Resources",
    "Network speed",
    "Traffic",
    "Ping results",
  ]) {
    await seen(label).check();
  }
  await seen("History").check();
  await form.getByRole("button", { name: "Other", exact: true }).click();
  await form.getByLabel("The link works for, exactly").fill("400");
  await create.click();
  await expect(
    form.getByText("Choose a time from 1 minute to 365 days."),
  ).toBeVisible();
  await form.getByRole("button", { name: "1 week" }).click();
  expect(await pageProblems(page)).toEqual([]);
  await create.click();

  const question = page.getByRole("dialog", {
    name: "Share Regional customer view?",
  });
  await expect(question).toContainText("3 servers");
  await expect(question).toContainText("edge-sfo-01");
  await expect(question).toContainText(
    "Resources · Network speed · Traffic · Ping results · History",
  );
  expect(api.requests).toEqual([]);
  await question.getByRole("button", { name: "Create page" }).click();

  const dialog = page.getByRole("dialog", {
    name: "Regional customer view is ready to share",
  });
  const link = dialog.getByLabel("Link");
  await expect(link).toBeFocused();
  await expect(link).toHaveValue(
    new RegExp(`/#/share/${createdShareId}/public-url-secret$`),
  );
  expect(await pageProblems(page)).toEqual([]);
  await dialog.getByRole("button", { name: "Copy link" }).click();
  await expect(dialog.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(
    /public-url-secret$/,
  );
  await dialog.getByRole("button", { name: "Done" }).click();
  // The answer does not know the servers; the review worked them out.
  await expect(rowOf(page, "Regional customer view")).not.toContainText(
    "others match now",
  );
  expect(api.requests).toEqual([
    {
      body: {
        confirmed: true,
        expires_in_secs: 604_800,
        name: "Regional customer view",
        selector_expression: "id:*",
        target_client_ids: ["agent-fra-02", "agent-nyc-03", "agent-sfo-01"],
        visibility: FIRST_VISIBILITY,
      },
      method: "POST",
      path: SHARES,
    },
  ]);
});

test("the link of a page can be fetched again as long as it works", async ({
  context,
  page,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openSharedPages(page);
  const copy = page.getByRole("button", {
    name: "Copy link for Customer status",
  });
  await copy.click();
  await expect(page.getByText("Link of Customer status copied")).toBeVisible();
  // Copying does not open the page's details.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(
    /#\/share\/11111111-1111-4111-8111-111111111111\/customer-status-secret$/,
  );
  expect(api.requests).toEqual([
    { body: null, method: "GET", path: `${SHARES}/${activeShareId}/url` },
  ]);

  // A browser that refuses to copy gets the link to copy by hand.
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error("blocked")) },
    });
  });
  await copy.click();
  const dialog = page.getByRole("dialog", { name: "Link of Customer status" });
  await expect(dialog.getByLabel("Link")).toHaveValue(
    /customer-status-secret$/,
  );
  await dialog.getByRole("button", { name: "Done" }).click();

  for (const [state, name] of [
    ["Expired", "Expired handoff"],
    ["Revoked", "Revoked wall"],
  ]) {
    await showState(page, state);
    await expect(rowOf(page, name)).toBeVisible();
    await expect(
      page.getByRole("button", { name: /^Copy the link/ }),
    ).toHaveCount(0);
    await rowOf(page, name).click();
    const sheet = page.getByRole("dialog", { name });
    await expect(sheet.getByRole("button", { name: "Copy link" })).toHaveCount(
      0,
    );
    await expect(sheet.getByRole("button", { name: "Edit" })).toHaveCount(0);
    await sheet.getByRole("button", { name: "Share again" }).click();
    const form = page.getByRole("dialog", { name: "New shared page" });
    await expect(form.getByLabel("Name", { exact: true })).toHaveValue(name);
    await form.getByRole("button", { name: "Cancel" }).click();
    await closeSheet(page, name);
  }
});

test("servers are updated, then the page is edited, extended and revoked", async ({
  page,
}) => {
  test.slow();
  await openSharedPages(page);
  await expect(rowOf(page, "Customer status")).toContainText(
    "others match now",
  );
  await rowOf(page, "Customer status").click();
  const sheet = page.getByRole("dialog", { name: "Customer status" });
  await expect(sheet).toContainText("2 visitors");
  expect(await pageProblems(page)).toEqual([]);
  await sheet.getByRole("button", { name: "Show the changes" }).click();
  const update = page.getByRole("dialog", { name: /^Update the servers of/ });
  await expect(update).toContainText("Added (1)");
  await expect(update).toContainText("core-fra-02");
  await update.getByRole("button", { name: "Update servers" }).click();
  await expect(update).toBeHidden();
  await expect(sheet).toContainText("2 servers");
  await expect(sheet.getByText("Other servers match now")).toHaveCount(0);

  await sheet.getByRole("button", { name: "Edit" }).click();
  const form = page.getByRole("dialog", { name: "Edit Customer status" });
  await form.getByLabel("Name", { exact: true }).fill("Customer status live");
  await form.getByRole("checkbox", { name: "Provider and location" }).check();
  await form.getByRole("checkbox", { name: "Traffic" }).uncheck();
  expect(await pageProblems(page)).toEqual([]);
  await form.getByRole("button", { name: "Save changes" }).click();
  const save = page.getByRole("dialog", {
    name: "Save changes to Customer status?",
  });
  await expect(save).toContainText(
    "Customer status live (was Customer status)",
  );
  await expect(save).toContainText(
    "Resources · Network speed · Ping results · Provider and location · History",
  );
  await expect(save).toContainText("Until now");
  await expect(save).toContainText("Added (1)");
  await expect(save).toContainText("backup-nyc-03");
  await expect(save).toContainText("The link and its end stay the same.");
  expect(await pageProblems(page)).toEqual([]);
  await save.getByRole("button", { name: "Save changes" }).click();
  await expectClosed(save, form);

  const edited = page.getByRole("dialog", { name: "Customer status live" });
  await edited.getByRole("button", { name: "Extend" }).click();
  const extend = page.getByRole("dialog", { name: /^Extend Customer/ });
  await expect(extend).toContainText("It then works until");
  await extend.getByRole("button", { name: "Other", exact: true }).click();
  await extend.getByLabel("More time, exactly").fill("");
  await extend.getByRole("button", { name: "Extend" }).click();
  await expect(extend.getByRole("alert")).toContainText(
    "Choose a time from 1 minute to 365 days.",
  );
  await extend.getByRole("button", { name: "30 days" }).click();
  await extend.getByRole("button", { name: "Extend" }).click();
  await expect(extend).toBeHidden();

  await edited.getByRole("button", { exact: true, name: "Revoke" }).click();
  await page
    .getByRole("dialog", { name: "Revoke Customer status live?" })
    .getByRole("button", { name: "Revoke link" })
    .click();
  await expect(edited.getByText("Revoked", { exact: true })).toBeVisible();
  await closeSheet(page, "Customer status live");
  await expect(rowOf(page, "Customer status live")).toHaveCount(0);
  await showState(page, "Revoked");
  await expect(rowOf(page, "Customer status live")).toBeVisible();

  const [preview, applied, look, saved, extended, revoked] = api.requests;
  expect(preview).toEqual({
    body: { share_ids: [activeShareId] },
    method: "POST",
    path: `${SHARES}/update-targets`,
  });
  expect(applied.body).toEqual({
    confirmed: true,
    preview_hash: "shared-view-target-preview",
    share_ids: [activeShareId],
  });
  expect(look.method).toBe("PUT");
  expect(look.path).toBe(`${SHARES}/${activeShareId}`);
  expect(look.body).toMatchObject({
    confirmed: false,
    name: "Customer status live",
    selector_expression: "*",
    target_client_ids: ["agent-fra-02", "agent-nyc-03", "agent-sfo-01"],
    visibility: { ...FIRST_VISIBILITY, identity_context: true, traffic: false },
  });
  // Applied is what was looked at, on the revision it was looked at.
  expect(saved.body).toEqual({
    ...(look.body as object),
    confirmed: true,
    preview_hash: `shared-view-definition-preview-${activeShareId}`,
  });
  expect(extended).toEqual({
    body: { extend_by_secs: 2_592_000, share_ids: [activeShareId] },
    method: "POST",
    path: `${SHARES}/extend`,
  });
  expect(revoked).toEqual({
    body: { share_ids: [activeShareId] },
    method: "POST",
    path: `${SHARES}/revoke`,
  });
  expect(api.requests).toHaveLength(6);
});

test("filter, search and what was typed stay through every switch", async ({
  isMobile,
  page,
}) => {
  await openSharedPages(page);
  await showState(page, "Expired");
  const search = page.getByRole("combobox", { name: /^Search / });
  await search.fill("handoff");
  await search.blur();
  if (!isMobile) {
    await openFromSidebar(page, "Monitoring", "Ping targets");
    await expect(page).toHaveURL(/#\/monitoring\/ping$/);
    await openFromSidebar(page, "Monitoring", "Shared pages");
  }
  await expect(page.getByRole("button", { name: /^Expired/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(search).toHaveValue("handoff");

  await page.getByRole("button", { name: "New shared page" }).click();
  const form = page.getByRole("dialog", { name: "New shared page" });
  // A period of one's own comes back with "Other".
  const other = form.getByRole("button", { exact: true, name: "Other" });
  await other.click();
  const own = form.getByLabel("The link works for, exactly");
  await own.fill("5");
  await form.getByRole("button", { exact: true, name: "1 week" }).click();
  await expect(own).toHaveCount(0);
  await other.click();
  await expect(own).toHaveValue("5");

  // History waits for the first metric that has one.
  const history = form.getByRole("checkbox", { name: "History" });
  const metrics = ["Resources", "Network speed", "Traffic", "Ping results"];
  for (const name of metrics) {
    await form.getByRole("checkbox", { name }).uncheck();
  }
  await expect(history).toBeDisabled();
  await expect(history).not.toBeChecked();
  await form.getByRole("checkbox", { name: "Traffic" }).check();
  await expect(history).toBeChecked();
});

test("several pages are extended and revoked at once", async ({ page }) => {
  const second = "88888888-8888-4888-8888-888888888888";
  const records = [activeShareId, second].map((id, index) =>
    shareFixture({
      createdAt: new Date(Date.now() - index * 60_000).toISOString(),
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      id,
      name: `Customer ${index + 1}`,
      status: "active",
    }),
  );
  await answerList(page, () => records);
  const posts: unknown[] = [];
  await page.route(/\/monitoring-shares\/(?:extend|revoke)$/, async (route) => {
    posts.push(route.request().postDataJSON());
    await json(route, { shares: records });
  });
  await openSharedPages(page);
  for (const id of [activeShareId, second]) {
    await rowBox(page, id).check();
  }
  await selectionButton(page, "Extend").click();
  await page
    .getByRole("dialog", { name: "Extend 2 shared pages?" })
    .getByRole("button", { name: "Extend" })
    .click();
  await expect(page.getByText("2 shared pages extended")).toBeVisible();
  await selectionButton(page, "Revoke").click();
  const revoke = page.getByRole("dialog", { name: "Revoke 2 shared pages?" });
  await expect(revoke).toContainText("Customer 1, Customer 2");
  await revoke.getByRole("button", { name: "Revoke links" }).click();
  await expect(page.getByText("2 shared pages revoked")).toBeVisible();
  expect(posts).toEqual([
    { extend_by_secs: 86_400, share_ids: [activeShareId, second] },
    { share_ids: [activeShareId, second] },
  ]);
});

test("a committed shared-view mutation fences a held list read and coalesces one trailing refresh", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name.includes("mobile"),
    "list ownership is viewport independent",
  );
  await openSharedPages(page);
  const stale = [
    shareFixture({
      createdAt: new Date(Date.now() - 7_200_000).toISOString(),
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      id: activeShareId,
      name: "Customer status",
      status: "active",
      targetUpdateAvailable: true,
    }),
  ];
  let listGets = 0;
  const held = gate();
  const trailing = gate();
  await page.route(/\/monitoring-shares(?:\?.*)?$/, async (route) => {
    if (route.request().method() === "GET") {
      listGets += 1;
      if (listGets === 1) {
        held.start();
        await held.released;
        await json(route, stale);
        return;
      }
      if (listGets === 2) {
        trailing.start();
        await trailing.released;
      }
    }
    await route.fallback();
  });

  await refresh(page);
  await held.started;
  await page.getByRole("button", { name: "New shared page" }).first().click();
  const form = page.getByRole("dialog", { name: "New shared page" });
  await form
    .getByLabel("Name", { exact: true })
    .fill("Concurrent customer view");
  await chooseAllServers(page, form);
  await form.getByRole("button", { name: "Create page" }).click();
  await page
    .getByRole("dialog", { name: /^Share Concurrent/ })
    .getByRole("button", { name: "Create page" })
    .click();
  await page.getByRole("button", { name: "Done" }).click();
  const created = rowOf(page, "Concurrent customer view");
  await expect(created).toBeVisible();
  expect(listGets).toBe(1);

  held.release();
  await trailing.started;
  await nextFrames(page);
  await expect(created).toBeVisible();
  expect(listGets).toBe(2);

  trailing.release();
  await expect(
    page.getByRole("button", { exact: true, name: "Refresh" }),
  ).not.toHaveAttribute("aria-busy", "true");
  expect(listGets).toBe(2);
  await expect(created).toBeVisible();
});

test("after an update nothing changes until the list is certain again", async ({
  page,
}) => {
  await openSharedPages(page);
  await rowAction(page, "Customer status", "Update servers");
  // A read is tried again after a lost connection, so all tries have to fail.
  api.failReads = 4;
  await page
    .getByRole("dialog", { name: /^Update the servers of/ })
    .getByRole("button", { name: "Update servers" })
    .click();

  const row = rowOf(page, "Customer status");
  const edit = page.getByRole("menuitem", { name: /^Edit/ });
  await openMenu(row);
  await expect(edit).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
  const notice = page.getByText(
    "The servers were updated, but the list could not be read again",
  );
  await expect(notice).toBeVisible({ timeout: 15_000 });
  await openMenu(row);
  await expect(edit).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");

  await refresh(page);
  await expect(notice).toHaveCount(0);
  await openMenu(row);
  await expect(edit).not.toHaveAttribute("aria-disabled", "true");
});

test("servers that cannot be worked out are not offered as an update", async ({
  page,
}) => {
  const id = "66666666-6666-4666-8666-666666666666";
  const share: MonitoringShareView = {
    ...shareFixture({
      createdAt: new Date(Date.now() - 3_600_000).toISOString(),
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      id,
      name: "Rule-scoped customer status",
      status: "active",
      targetClientIds: ["agent-sfo-01"],
      targetUpdateEvidenceAvailable: false,
    }),
    selector_expression: "vps.rules:traffic.quota.total",
  };
  await answerList(page, () => [share]);
  await openSharedPages(page);
  await expect(rowOf(page, share.name)).not.toContainText("others match now");
  await rowBox(page, id).check();
  const update = selectionButton(page, "Update servers");
  await expect(update).toHaveAttribute("aria-disabled", "true");
  await update.hover();
  await expect(page.getByRole("tooltip")).toContainText(
    "cannot tell which servers match",
  );
  await rowOf(page, share.name).click();
  await expect(page.getByRole("dialog", { name: share.name })).toContainText(
    "Cannot check whether others match now",
  );
});

test("servers handed over by another page are used for one form", async ({
  page,
}) => {
  await openSharedPages(page);
  await openConsoleSubpage(page, "Fleet", "instances");
  await rowBox(page, "agent-sfo-01").check();
  await selectionMenu(page, "Share");
  const form = page.getByRole("dialog", { name: "New shared page" });
  await expect(form.getByText("edge-sfo-01")).toBeVisible();
  await form.getByRole("button", { name: "Cancel" }).click();
  // Back to where they were chosen, for something else with them.
  await expect(page).toHaveURL(/#\/servers$/);
  await expect(rowBox(page, "agent-sfo-01")).toBeChecked();
  await openConsoleSubpage(page, "Observability", "shared_views");
  await page.getByRole("button", { name: "New shared page" }).first().click();
  await expect(form.getByText("Choose servers")).toBeVisible();
});

test("an account that may only look is told so on every action", async ({
  page,
}) => {
  await openSharedPages(page);
  await expect(
    page.getByRole("button", { name: "New shared page" }).first(),
  ).toHaveAttribute("aria-disabled", "true");
  const copy = page.getByRole("button", {
    name: "Copy link for Customer status",
  });
  await expect(copy).toHaveAttribute("aria-disabled", "true");
  await copy.hover();
  await expect(page.getByRole("tooltip")).toContainText(
    "may look at shared pages but not change them",
  );
  expect(api.requests).toEqual([]);
});

test("malformed public share hashes return to a valid console route", async ({
  page,
}) => {
  await page.goto("/");
  await waitForConsoleShell(page);
  await page.evaluate(() => {
    window.location.hash = "#/share/%/%";
  });
  await expect(page).toHaveURL(/#\/(?:home)?$/);
  await waitForConsoleShell(page);
});

/* Finding things ------------------------------------------------------------------ */

async function openSharedPages(page: Page) {
  await page.goto("/");
  await waitForConsoleShell(page);
  await openConsoleSubpage(page, "Observability", "shared_views");
  await expect(page.locator("[data-row-id]").first()).toBeVisible();
}

function rowOf(page: Page, name: string): Locator {
  return page
    .getByLabel(/shared pages data grid$/)
    .locator("[data-row-id]")
    .filter({ hasText: name });
}

async function chooseAllServers(page: Page, form: Locator) {
  await form.getByRole("button", { exact: true, name: "Servers" }).click();
  const picker = page.getByRole("dialog", { exact: true, name: "Servers" });
  await picker.getByRole("option", { name: /^All servers/ }).click();
  await picker.getByRole("button", { exact: true, name: "Done" }).click();
}

async function showState(page: Page, state: string) {
  await page
    .getByRole("group", { name: "Show" })
    .getByRole("button", { name: new RegExp(`^${state}`) })
    .click();
}

function selectionButton(page: Page, name: string): Locator {
  return page
    .getByRole("toolbar", { name: "Selection" })
    .getByRole("button", { exact: true, name });
}

async function selectionMenu(page: Page, name: string) {
  const button = selectionButton(page, name);
  if (await button.isVisible()) {
    await button.click();
    return;
  }
  await page
    .getByRole("toolbar", { name: "Selection" })
    .getByRole("button", { exact: true, name: "More" })
    .click();
  await page.getByRole("menuitem", { exact: true, name }).click();
}

async function openMenu(row: Locator) {
  await row.getByRole("button", { name: /actions/i }).click();
}

async function rowAction(page: Page, row: string, action: string) {
  await openMenu(rowOf(page, row));
  await page.getByRole("menuitem", { exact: true, name: action }).click();
}

async function refresh(page: Page) {
  await page
    .getByRole("button", { exact: true, name: "Refresh" })
    .first()
    .click();
}

async function answerList(page: Page, records: () => MonitoringShareView[]) {
  await page.route(/\/monitoring-shares(?:\?.*)?$/, async (route) => {
    if (route.request().method() === "GET") await json(route, records());
    else await route.fallback();
  });
}
