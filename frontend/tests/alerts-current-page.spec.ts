import { expect, test, type Page } from "@playwright/test";
import {
  button,
  chooseForRow,
  chooseForSelection,
  clickTwice,
  dialog,
  filter,
  list,
  row,
  RULE,
  search,
  searchFor,
  selectionBar,
  selectRows,
  shownRows,
  unfold,
  view,
} from "./support/alertHelpers";
import {
  forgetRequests,
  goTo,
  openConsole,
  readsOf,
  sendEvent,
  sent,
  toast,
} from "./support/serverHelpers";
import { pageProblems } from "./support/pageChecks";

/** The list of current alerts and the sheet of one alert. */

const CURRENT = "Current alerts";
const ALERT = {
  access: "fleet-alert-agent-access-revoked",
  backup: "fleet-alert-backup-agent-sfo-01",
  capability: "fleet-alert-capability-skipped",
  cpu: "policy-alert:policy-alert-fixture-unknown",
  job: "fleet-alert-job-partial-success",
  offline: "fleet-alert-agent-agent-nyc-03-stale",
  traffic: "policy-alert:policy-alert-fixture-01",
  tunnel: "fleet-alert-network-agent-fra-02-tun0",
  tunnelTraffic: "fleet-alert-network-traffic-unknown",
  update: "fleet-alert-agent-update-timeout",
};

function changes(page: Page) {
  return sent(page, "fleetAlertStates");
}

test("the list starts with what needs a person, and every alert is in one view", async ({
  page,
}) => {
  await openConsole(page, "#/alerts");
  await expect(row(page, CURRENT, ALERT.tunnel)).toBeVisible();
  expect(await shownRows(page, CURRENT)).toEqual([
    ALERT.tunnel,
    ALERT.traffic,
    ALERT.offline,
  ]);
  await expect(page.locator(".pageHeadTop")).toContainText(
    "3 need attention, 1 critical",
  );
  // The fact, not the text of the condition.
  await expect(row(page, CURRENT, ALERT.traffic)).toContainText(
    "Total quota used 80.3%",
  );

  const shown = async () => (await shownRows(page, CURRENT)).sort();
  for (const [name, ids, words] of [
    [
      "Acknowledged",
      [ALERT.access, ALERT.backup, ALERT.capability, ALERT.update],
      "Acknowledged",
    ],
    ["Muted", [ALERT.job], "Muted until"],
    ["No data", [ALERT.cpu, ALERT.tunnelTraffic], "No data"],
  ] as const) {
    await view(page, name).click();
    await expect.poll(shown).toEqual([...ids].sort());
    await expect(row(page, CURRENT, ids[0])).toContainText(words);
  }
  await view(page, "All").click();
  await expect.poll(shown).toEqual(Object.values(ALERT).sort());
  await expect(page).toHaveURL(/#\/alerts\/all$/);
});

test("acknowledging takes one click and one request, and can be undone", async ({
  page,
}) => {
  await openConsole(page, "#/alerts");
  const alert = row(page, CURRENT, ALERT.tunnel);
  await expect(alert).toBeVisible();
  const reads = (await sent(page, "fleetSnapshotReads")).length;

  await clickTwice(button(alert, /^Acknowledge: /));
  await expect(toast(page)).toContainText("1 alert acknowledged");
  await expect(alert).toHaveCount(0);
  expect(await changes(page)).toEqual([
    {
      action: "acknowledge",
      confirmed: true,
      items: [{ alert_id: ALERT.tunnel, expected_revision: 0 }],
      muted_for_secs: null,
      reason: "panel acknowledgement",
    },
  ]);

  await button(toast(page), "Undo").click();
  await expect(alert).toBeVisible();
  expect((await changes(page)).slice(1)).toEqual([
    {
      action: "clear",
      confirmed: true,
      items: [{ alert_id: ALERT.tunnel, expected_revision: 1 }],
      muted_for_secs: null,
      reason: "panel triage reset to open",
    },
  ]);
  // The answers are enough; nothing is read again.
  expect(await sent(page, "fleetSnapshotReads")).toHaveLength(reads);
});

test("more than a hundred alerts are acknowledged with one request", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "phones have no box that selects all rows");
  await openConsole(page, "#/alerts", { fleetAlertBulkScale: true });
  await list(page, CURRENT)
    .getByRole("checkbox", { name: "Select all Current alerts" })
    .check();
  await button(selectionBar(page), "Select all 125").click();
  await expect(selectionBar(page)).toContainText("125 selected");
  const reads = (await sent(page, "fleetSnapshotReads")).length;

  await chooseForSelection(page, "Acknowledge");
  await expect(toast(page)).toContainText("125 alerts acknowledged");
  await expect(list(page, CURRENT)).toContainText("Nothing needs attention");
  const requests = await sent<{
    action: string;
    items: Array<{ alert_id: string; expected_revision: number }>;
  }>(page, "fleetAlertStates");
  expect(requests).toHaveLength(1);
  expect(requests[0].action).toBe("acknowledge");
  expect(new Set(requests[0].items.map((item) => item.alert_id)).size).toBe(125);
  expect(
    requests[0].items.every((item) => item.expected_revision === 0),
  ).toBe(true);
  expect(await sent(page, "fleetSnapshotReads")).toHaveLength(reads);
});

test("a refused change is explained, reads the alerts once and can be repeated", async ({
  page,
}) => {
  await openConsole(page, "#/alerts", { fleetAlertStateFailure: true });
  await selectRows(page, CURRENT, [ALERT.tunnel]);
  const reads = (await sent(page, "fleetSnapshotReads")).length;

  await chooseForSelection(page, "Acknowledge");
  const notice = page.locator(".pageNotice");
  await expect(notice).toContainText("Could not acknowledge 1 alert");
  await expect(notice).toContainText(
    "Someone changed this alert a moment ago, so nothing was done.",
  );
  // What was chosen stays chosen.
  await expect(selectionBar(page)).toContainText("1 selected");
  expect(await changes(page)).toHaveLength(1);
  await expect
    .poll(async () => (await sent(page, "fleetSnapshotReads")).length)
    .toBe(reads + 1);

  await button(notice, "Try again").click();
  await expect.poll(async () => (await changes(page)).length).toBe(2);
});

test("muting asks for how long and says what it does not do", async ({
  page,
}) => {
  await openConsole(page, "#/alerts");
  await chooseForRow(page, CURRENT, ALERT.tunnel, "Mute");
  let ask = dialog(page, 'Mute "Tunnel adapter status failed"?');
  await expect(ask).toContainText("Webhooks still send");

  await button(ask, "Other").click();
  await ask.getByLabel("Mute for", { exact: true }).fill("0");
  await expect(ask).toContainText("Enter a time from 1 minute to 90 days");
  await expect(button(ask, "Mute")).toBeDisabled();
  await button(ask, "8 h").click();
  await ask.getByLabel("Note").fill("Provider maintenance");
  await button(ask, "Mute for 8 h").click();

  await expect(ask).toHaveCount(0);
  await expect(toast(page)).toContainText("1 alert muted for 8 h");
  expect(await changes(page)).toEqual([
    {
      action: "mute",
      confirmed: true,
      items: [{ alert_id: ALERT.tunnel, expected_revision: 0 }],
      muted_for_secs: 28_800,
      reason: "Provider maintenance",
    },
  ]);
  await view(page, "Muted").click();
  await expect(row(page, CURRENT, ALERT.tunnel)).toContainText("Muted until");

  // The next one starts with the same time.
  await view(page, "Needs attention").click();
  await chooseForRow(page, CURRENT, ALERT.traffic, "Mute");
  ask = dialog(page, /^Mute /);
  await expect(button(ask, "8 h")).toHaveAttribute("aria-pressed", "true");
  await expect(ask.getByRole("link", { name: "change the rule" })).toHaveAttribute(
    "href",
    `#/alerts/rule/${RULE.traffic}/edit`,
  );
});

test("only one-time alerts can be closed, and only with a reason", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/acknowledged");
  await selectRows(page, CURRENT, [ALERT.access]);
  await expect(button(selectionBar(page), "Mute")).toBeVisible();
  await expect(button(selectionBar(page), "Close")).toHaveCount(0);
  await button(selectionBar(page), "Clear the selection").click();

  await selectRows(page, CURRENT, [ALERT.backup, ALERT.update]);
  await chooseForSelection(page, "Close");
  const ask = dialog(page, "Close 2 alerts?");
  await expect(ask).toContainText("This cannot be undone.");
  await expect(ask).toContainText("Backup request failed");
  await expect(ask).toContainText("Agent update timed out");
  await expect(button(ask, "Close 2 alerts")).toBeDisabled();
  await ask
    .getByRole("textbox")
    .fill("Reviewed and replaced by a successful backup.");
  await button(ask, "Close 2 alerts").click();

  await expect(toast(page)).toContainText("2 alerts closed");
  await expect(row(page, CURRENT, ALERT.backup)).toHaveCount(0);
  await expect(row(page, CURRENT, ALERT.update)).toHaveCount(0);
  expect(await sent(page, "fleetAlertResolutions")).toEqual([
    {
      confirmed: true,
      items: expect.arrayContaining([
        { alert_id: ALERT.backup, expected_trigger_generation: 1 },
        { alert_id: ALERT.update, expected_trigger_generation: 1 },
      ]),
      reason: "Reviewed and replaced by a successful backup.",
    },
  ]);

  await goTo(page, "#/alerts/history");
  await expect(row(page, "Alert history", ALERT.backup)).toContainText(
    "Closed by hand Reviewed and replaced by a successful backup.",
  );
});

test("a question about an alert goes away when the alert changes", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/acknowledged");
  await chooseForRow(page, CURRENT, ALERT.backup, "Close");
  await expect(dialog(page, 'Close "Backup request failed"?')).toBeVisible();
  // Someone else closes it.
  await page.evaluate(async (id) => {
    await fetch(`/api/v1/fleet-alerts/${id}/resolve`, {
      body: JSON.stringify({ confirmed: true, reason: "Done elsewhere." }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
  }, ALERT.backup);
  await sendEvent(page, {
    client_id: "agent-sfo-01",
    gateway_id: "gateway-eu-01",
    type: "agent_updated",
  });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(toast(page)).toContainText("An alert changed meanwhile");
  expect(await sent(page, "fleetAlertResolutions")).toHaveLength(1);
});

test("an alert explains itself in a sheet over the list", async ({ page }) => {
  await openConsole(page, "#/alerts/all", { realisticAlerts: true });
  const rows = list(page, CURRENT).locator("[data-row-id]");
  await searchFor(page, CURRENT, "CPU");
  const alert = rows.first();
  await expect(alert).toContainText("CPU");
  const id = (await alert.getAttribute("data-row-id"))!;
  await alert.focus();
  await page.keyboard.press("Enter");

  const sheet = page.getByRole("dialog");
  await expect(page).toHaveURL(/#\/alert\/[^/]+\/all$/);
  await expect(sheet.getByRole("heading", { name: "Why" })).toBeVisible();
  await expect(sheet).toContainText("at the start");
  await expect(
    sheet.getByRole("heading", { name: "What happened" }),
  ).toBeVisible();
  await expect(sheet).toContainText("Started");
  await expect(
    sheet.getByRole("link", { name: "Predefined CPU utilization" }),
  ).toHaveAttribute("href", /^#\/alerts\/rule\//);
  await expect(
    sheet.getByRole("link", { name: "Message to Ops channel" }),
  ).toHaveAttribute("href", /^#\/alerts\/notifications\/message-webhook/);
  // Ids and stored data are there, but folded.
  await expect(sheet.getByText(id, { exact: true })).toBeHidden();
  await unfold(sheet, "Technical details");
  await expect(sheet.getByText(id, { exact: true })).toBeVisible();
  expect(await pageProblems(page)).toEqual([]);

  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(/#\/alerts\/all$/);
  // The list is as it was, search and focus included.
  await expect(search(page, CURRENT)).toHaveValue("CPU");
  await expect(row(page, CURRENT, id)).toBeFocused();
});

test("an alert about a job says where it went wrong, and why", async ({
  page,
}) => {
  const job = "fixture-job-1";
  const result = (client_id: string, exit_code: number) => ({
    client_id,
    completed_at: "2026-05-31T10:09:00Z",
    display_name: null,
    exit_code,
    job_id: job,
    started_at: "2026-05-31T10:08:55Z",
    status: exit_code === 0 ? ("completed" as const) : ("failed" as const),
  });
  const wrote = (client_id: string, text: string) => ({
    client_id,
    created_at: "2026-05-31T10:09:00Z",
    data_base64: btoa(text),
    done: true,
    exit_code: 5,
    job_id: job,
    seq: 0,
    stream: "stderr",
  });
  await openConsole(
    page,
    "#/alert/policy-alert%3A33333333-0000-4000-8000-000000000005",
    {
      jobOutputsOverride: {
        [job]: [
          wrote("agent-fra-02", "Unit web.service not found.\n"),
          wrote("agent-nyc-03", "Unit web.service not found.\n"),
        ] as never,
      },
      jobTargetsOverride: {
        [job]: [
          result("agent-sfo-01", 0),
          result("agent-fra-02", 5),
          result("agent-nyc-03", 5),
        ],
      },
      realisticAlerts: true,
    },
  );
  const servers = dialog(page, "Restart process timed out").getByRole(
    "region",
    { name: "Servers" },
  );
  await expect(servers.getByRole("link")).toHaveText([
    /^core-fra-02/,
    /^backup-nyc-03/,
  ]);
  await expect(servers).toContainText("Exit code 5");
  await expect(servers).toContainText("Unit web.service not found.");
  await expect(servers).toContainText("It succeeded on 1 other server.");
  expect(await readsOf(page, `/api/v1/jobs/${job}/targets`)).toHaveLength(1);
});

test("an alert that is gone says so instead of showing another one", async ({
  page,
}) => {
  await openConsole(page, `#/alert/${ALERT.tunnel}`);
  await expect(dialog(page, "Tunnel adapter status failed")).toBeVisible();
  await goTo(page, "#/alert/no-such-alert");
  const sheet = dialog(page, "Alert");
  await expect(sheet).toContainText("This alert is not in the loaded lists");
  await expect(sheet).not.toContainText("Tunnel adapter status failed");
  await sheet.getByRole("link", { name: "Open history" }).click();
  await expect(page).toHaveURL(/#\/alerts\/history$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("the alert leads to what it is about", async ({ page }) => {
  await openConsole(page, `#/alert/${ALERT.tunnel}`);
  await dialog(page, "Tunnel adapter status failed")
    .getByRole("link", { name: /^core-fra-02/ })
    .click();
  await expect(page).toHaveURL(/#\/server\/agent-fra-02/);

  await goTo(page, "#/alerts");
  await chooseForRow(page, CURRENT, ALERT.offline, "Open server");
  await expect(page).toHaveURL(/#\/server\/agent-nyc-03/);
});

test("muting and closing are one click away in the list", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "phones have the actions in the menu of the card");
  await openConsole(page, "#/alerts/all");
  await button(row(page, CURRENT, ALERT.tunnel), /^Mute/).click();
  await expect(dialog(page, /^Mute/)).toBeVisible();
  await page.keyboard.press("Escape");
  await button(row(page, CURRENT, ALERT.backup), /^Close/).click();
  await expect(dialog(page, /^Close/)).toBeVisible();
});

test("a link to the alerts of one rule shows only those, until told otherwise", async ({
  page,
}) => {
  await openConsole(page, `#/alerts/rule-${RULE.traffic}`);
  await expect(row(page, CURRENT, ALERT.traffic)).toBeVisible();
  expect(await shownRows(page, CURRENT)).toEqual([ALERT.traffic]);
  await view(page, "Muted").click();
  await expect(list(page, CURRENT)).toContainText("No muted alerts");
  await expect(page).toHaveURL(new RegExp(`rule-${RULE.traffic}$`));

  await page
    .getByRole("button", { name: "Only edge-resource-policy. Show all alerts" })
    .click();
  await expect(page).toHaveURL(/#\/alerts\/all$/);
  await expect
    .poll(async () => (await shownRows(page, CURRENT)).length)
    .toBe(Object.keys(ALERT).length);
});

test("a filter counts in every view and is easy to take back", async ({
  page,
}) => {
  await openConsole(page, "#/alerts");
  const severity = filter(page, CURRENT, "Severity");
  const kind = filter(page, CURRENT, "Kind");
  // Each choice says how many alerts it leaves.
  await expect(severity.locator("option")).toHaveText([
    "Any",
    /^Critical \(\d+\)$/,
    /^Warning \(\d+\)$/,
    /^Info \(\d+\)$/,
  ]);
  await severity.selectOption("critical");
  await kind.selectOption("agent_status");
  await expect(view(page, "Needs attention")).toContainText("0");
  await expect(view(page, "Acknowledged")).toContainText("1");
  await expect(list(page, CURRENT)).toContainText("Nothing needs attention here");
  await button(list(page, CURRENT), "Show all alerts").click();
  await expect
    .poll(async () => (await shownRows(page, CURRENT)).length)
    .toBe(Object.keys(ALERT).length);
  await expect(severity).toHaveValue("");
  await expect(kind).toHaveValue("");
});

test("search, filters and ticked alerts stay while the view changes", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/all");
  await filter(page, CURRENT, "Kind").selectOption("agent_status");
  await expect
    .poll(async () => (await shownRows(page, CURRENT)).sort())
    .toEqual([ALERT.access, ALERT.offline].sort());
  await selectRows(page, CURRENT, [ALERT.access, ALERT.offline]);
  await expect(selectionBar(page)).toContainText("2 selected");

  // The same filter in another view, and what is ticked stays ticked.
  await view(page, "Needs attention").click();
  await expect
    .poll(() => shownRows(page, CURRENT))
    .toEqual([ALERT.offline]);
  await expect(
    row(page, CURRENT, ALERT.offline).getByRole("checkbox"),
  ).toBeChecked();

  // Neither does a look at one alert change anything.
  await row(page, CURRENT, ALERT.offline).getByRole("link").first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(filter(page, CURRENT, "Kind")).toHaveValue("agent_status");
  await view(page, "All").click();
  await expect(selectionBar(page)).toContainText("2 selected");
});

test("what narrows the current alerts narrows the past ones as well", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/all");
  await filter(page, CURRENT, "Kind").selectOption("agent_status");
  await searchFor(page, CURRENT, "nyc");
  await expect
    .poll(() => shownRows(page, CURRENT))
    .toEqual([ALERT.offline]);
  await goTo(page, "#/alerts/history");
  await expect(filter(page, "Alert history", "Kind")).toHaveValue(
    "agent_status",
  );
  await expect(search(page, "Alert history")).toHaveValue("nyc");
  await searchFor(page, "Alert history", "");

  // Back is where the search was, forward where it was not.
  await page.goBack();
  await expect(search(page, CURRENT)).toHaveValue("nyc");
  await expect
    .poll(() => shownRows(page, CURRENT))
    .toEqual([ALERT.offline]);
  await page.goForward();
  await expect(search(page, "Alert history")).toHaveValue("");

  // Another area is another matter.
  await goTo(page, "#/servers");
  await goTo(page, "#/alerts/all");
  await expect(filter(page, CURRENT, "Kind")).toHaveValue("");
});

test("a search looks at what is shown, not at stored times and ranks", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/all");
  await searchFor(page, CURRENT, "quota");
  await expect
    .poll(() => shownRows(page, CURRENT))
    .toEqual([ALERT.traffic]);
  // Every alert started in 2026, which the list writes as "7 mo ago".
  await searchFor(page, CURRENT, "2026");
  await expect(list(page, CURRENT)).toContainText("No matching alerts");
});

test("a refresh keeps the page, another question starts at the first", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the pages of a list do not depend on the screen");
  await openConsole(page, "#/alerts/all", { recordPagesSaturated: true });
  const grid = list(page, CURRENT);
  const pages = grid.locator(".gridFooter");
  await grid.getByLabel("Current alerts: rows per page").selectOption("25");
  await button(grid, "Next page").click();
  await button(grid, "Next page").click();
  await expect(pages).toContainText("3 / 8");
  const before = await shownRows(page, CURRENT);

  await forgetRequests(page);
  await sendEvent(page, {
    client_id: "agent-fra-02",
    gateway_id: "gateway-eu-01",
    type: "agent_updated",
  });
  await expect
    .poll(async () =>
      (await readsOf(page, "/api/v1/fleet/snapshot")).filter((query) =>
        query.includes("mode=full"),
      ),
    )
    .toHaveLength(1);
  await expect(pages).toContainText("3 / 8");
  expect(await shownRows(page, CURRENT)).toEqual(before);

  await searchFor(page, CURRENT, "Backup request");
  await expect(row(page, CURRENT, ALERT.backup)).toBeVisible();
  // So does the whole list once the search is gone.
  await searchFor(page, CURRENT, "");
  await expect(pages).toContainText("1 / 8");
  await button(grid, "Next page").click();
  await expect(pages).toContainText("2 / 8");
  await grid
    .getByRole("columnheader", { name: "Severity" })
    .getByRole("button")
    .first()
    .click();
  await expect(pages).toContainText("1 / 8");
});

test("an account that may not change alerts gets no buttons for it", async ({
  page,
}) => {
  await openConsole(page, "#/alerts", {
    operatorRoleOverride: "operator",
    operatorScopesOverride: ["fleet:read", "backups:read"],
  });
  await expect(row(page, CURRENT, ALERT.tunnel)).toBeVisible();
  await expect(list(page, CURRENT).getByRole("checkbox")).toHaveCount(0);
  await expect(button(page, /^Acknowledge: /)).toHaveCount(0);

  await goTo(page, `#/alert/${ALERT.backup}`);
  const sheet = dialog(page, "Backup request failed");
  await expect(sheet).toContainText(
    "Your account can look at alerts but not change them",
  );
  for (const name of ["Acknowledge", "Close alert", "Mute", "Reopen"]) {
    await expect(button(sheet, name)).toHaveCount(0);
  }
  expect(await changes(page)).toEqual([]);
  expect(await sent(page, "fleetAlertResolutions")).toEqual([]);
});

test("an alert without a server is not counted for some servers, but named", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "phones choose servers in a menu; the list is the same");
  await openConsole(page, "#/alerts/all", { alertScopedGlobalCoverage: true });
  const global = "fleet-alert-global-job-incident";
  const sidebar = page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: /^Alerts/ });
  await expect(row(page, CURRENT, global)).toContainText(
    "Whole-fleet job incident",
  );
  await expect(sidebar).toHaveAccessibleName("Alerts 4 open, 1 critical");

  await page.getByRole("button", { name: /^Showing All servers/ }).click();
  const scope = dialog(page, "Choose servers to show");
  await scope.getByRole("combobox", { name: "Servers to show" }).fill("sfo");
  await scope.press("Escape");
  await expect(scope).toHaveCount(0);

  await expect(row(page, CURRENT, global)).toHaveCount(0);
  await expect(row(page, CURRENT, ALERT.tunnel)).toHaveCount(0);
  await expect(row(page, CURRENT, ALERT.traffic)).toBeVisible();
  await expect(sidebar).toHaveAccessibleName("Alerts 1 open");
  const notice = page.locator(".pageNotice");
  await expect(notice).toContainText("1 alert without a server is hidden");
  await button(notice, "Show all servers").click();
  await expect(row(page, CURRENT, global)).toBeVisible();
});

test("an alert that cannot be read is shown, but cannot be changed", async ({
  page,
}) => {
  await openConsole(page, "#/alerts", { alertLifecycleMalformed: true });
  const notice = page.locator(".pageNotice");
  await expect(notice).toContainText("cannot be read");
  await button(notice, "Show").click();
  for (const id of [
    "fleet-alert-malformed-policy-condition",
    "fleet-alert-malformed-event-unknown",
  ]) {
    await expect(row(page, CURRENT, id)).toContainText("Cannot be read");
    await selectRows(page, CURRENT, [id]);
    for (const name of ["Acknowledge", "Close", "Mute"]) {
      await expect(button(selectionBar(page), name)).toHaveCount(0);
    }
    await button(selectionBar(page), "Clear the selection").click();
  }
});

test("alerts that could not be loaded are not reported as none", async ({
  page,
}) => {
  await openConsole(page, "#/alerts", { fleetAlertSourceFailure: "current" });
  const notice = page.locator(".pageNotice");
  await expect(notice).toContainText("Ongoing alerts could not be loaded");
  await expect(page.locator(".main")).not.toContainText(
    /nothing needs attention/i,
  );
  await forgetRequests(page);
  await button(notice, "Try again").click();
  await expect
    .poll(async () => (await readsOf(page, "/api/v1/fleet/snapshot")).length)
    .toBeGreaterThan(0);

  // What ended is still known.
  await goTo(page, "#/alerts/history");
  await expect(
    row(page, "Alert history", "fleet-alert-network-recovered"),
  ).toBeVisible();
});

test("one-time alerts are hidden while they cannot be checked", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/all", { fleetAlertEventReviewFailure: true });
  const notice = page.locator(".pageNotice");
  await expect(notice).toContainText("One-time alerts could not be checked");
  await expect(row(page, CURRENT, ALERT.tunnel)).toBeVisible();
  await expect(row(page, CURRENT, ALERT.backup)).toHaveCount(0);
  const before = (await sent(page, "fleetAlertEventReviews")).length;
  await button(notice, "Try again").click();
  await expect
    .poll(async () => (await sent(page, "fleetAlertEventReviews")).length)
    .toBe(before + 1);
});

test("an empty list that was cut off does not claim that all is well", async ({
  page,
}) => {
  await openConsole(page, "#/alerts", { fleetAlertEmptyTruncated: true });
  await expect(list(page, CURRENT)).toContainText("None among the loaded alerts");
  await expect(list(page, CURRENT)).toContainText("some may be missing here");
  await expect(page.locator(".main")).not.toContainText(
    /nothing needs attention/i,
  );
});

test("ongoing checks beyond both the snapshot and the first page can be handled in place", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/all", { ongoingAlertCount: 1001 });
  await searchFor(page, CURRENT, "Ongoing condition 1000");
  const last = row(page, CURRENT, "ongoing-1000");
  await expect(last).toBeVisible();
  expect(await sent(page, "alertPages")).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        view: "conditions",
        cursor: null,
        limit: 1000,
      }),
      expect.objectContaining({ view: "conditions", cursor: "ongoing-999" }),
    ]),
  );
  await button(last, /^Acknowledge: /).click();
  await expect(last).toContainText("Acknowledged");
  expect(await changes(page)).toHaveLength(1);
});

test("a server with a single issue stays visible behind a busy server", async ({
  page,
}) => {
  await openConsole(page, "?show=alerts#/server/agent-nyc-03/activity", {
    ongoingAlertCount: 230,
  });
  await expect(page.getByText("Ongoing condition 229").first()).toBeVisible();
  expect(await sent(page, "alertPages")).toContainEqual(
    expect.objectContaining({
      view: "conditions",
      client_ids: ["agent-nyc-03"],
    }),
  );
  await expect(page.getByText("Nothing is wrong right now.")).toHaveCount(0);
});
