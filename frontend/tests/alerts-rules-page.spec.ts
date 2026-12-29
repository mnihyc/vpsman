import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  button,
  chooseForRow,
  chooseForSelection,
  clickTwice,
  DESTINATION,
  dialog,
  list,
  refuseOnce,
  requestsTo,
  row,
  RULE,
  selectRows,
  shownRows,
  unfold,
  view,
  WEBHOOK,
} from "./support/alertHelpers";
import { pageProblems } from "./support/pageChecks";
import {
  forgetRequests,
  goTo,
  openConsole,
  readsOf,
  sendEvent,
  sent,
  toast,
} from "./support/serverHelpers";

/** Rules: the list, the sheet of one rule, and the editor. */

const RULES = "Alert rules";
const POLICIES = "/api/v1/fleet-alert-policies";
const PREVIEW = `${POLICIES}/dry-run`;

/** Starts a new rule from one of the common problems. */
async function startRule(page: Page, problem: string): Promise<Locator> {
  await openConsole(page, "#/alerts/rules");
  await button(page, "New rule").click();
  const editor = dialog(page, "New rule");
  await editor.getByText(problem, { exact: true }).click();
  await expect(editor.getByLabel("Name", { exact: true })).toBeVisible();
  return editor;
}

test("a rule reads as sentences, and Back returns to the list", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/rules");
  await expect(row(page, RULES, RULE.traffic)).toContainText("1 server");
  await expect(
    row(page, RULES, RULE.traffic).getByRole("link", {
      name: "1 open, 1 warning",
    }),
  ).toBeVisible();
  await expect(row(page, RULES, RULE.offline)).toContainText("All 2 servers");
  await view(page, "Off").click();
  await expect(list(page, RULES)).toContainText("No rule is off");
  await view(page, "All").click();

  await row(page, RULES, RULE.traffic).getByRole("link").first().click();
  const sheet = dialog(page, "edge-resource-policy");
  await expect(page).toHaveURL(new RegExp(`#/alerts/rule/${RULE.traffic}$`));
  await expect(sheet).toContainText("Total quota used is at least 80%");
  await expect(sheet).toContainText("Open alerts (1)");
  await expect(
    sheet.getByRole("link", { name: "alert-lifecycle-webhook" }),
  ).toBeVisible();
  await unfold(sheet, "Technical details");
  await expect(sheet).toContainText(
    "traffic.cycle.total >= traffic.quota.total * 0.8",
  );
  expect(await pageProblems(page)).toEqual([]);

  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(/#\/alerts\/rules$/);
  await page.goBack();
  await expect(sheet).toBeVisible();
  await page.goForward();
  await expect(sheet).toHaveCount(0);
});

test("the address of a rule that is gone does not show another one", async ({
  page,
}) => {
  await openConsole(page, `#/alerts/rule/${RULE.traffic}`);
  await expect(dialog(page, "edge-resource-policy")).toBeVisible();
  await goTo(page, "#/alerts/rule/missing");
  const sheet = dialog(page, "Rule");
  await expect(sheet).toContainText("This rule does not exist");
  await expect(sheet).not.toContainText("edge-resource-policy");
  await goTo(page, "#/alerts/rule/missing/edit");
  await expect(sheet).toContainText("This rule does not exist");
  await button(sheet, "Show all rules").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/#\/alerts\/rules$/);
});

test("switching several things on or off is one request each", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/rules");
  await expect(row(page, RULES, RULE.traffic)).toBeVisible();
  await forgetRequests(page);

  // Turning rules off closes what is open, so that is asked first.
  await selectRows(page, RULES, [RULE.traffic, RULE.offline]);
  await chooseForSelection(page, "Turn off");
  const rules = dialog(page, "Turn off 2 rules?");
  await expect(rules).toContainText("Closes 1 alert that is open now.");
  await expect(rules).toContainText(
    'Turning off sends "cleared" to alert-lifecycle-webhook.',
  );
  expect(await sent(page, "fleetAlertPolicies")).toEqual([]);
  await clickTwice(button(rules, "Turn off 2 rules"));
  await expect(toast(page)).toContainText("2 rules turned off");
  await expect(
    row(page, RULES, RULE.traffic).getByRole("switch"),
  ).toHaveAttribute("aria-checked", "false");
  // Which alerts that closed is not in the answer, so they are read once more.
  await expect
    .poll(() => readsOf(page, "/api/v1/fleet/snapshot"))
    .toEqual(["?mode=full"]);

  await goTo(page, "#/alerts/notifications/manual");
  await row(page, "Destinations", DESTINATION).getByRole("switch").click();
  const destination = dialog(page, 'Turn off "edge-webhook-channel"?');
  await expect(destination).toContainText(
    "Cancels 2 messages that have not been delivered yet.",
  );
  await button(destination, "Turn off destination").click();
  await expect(toast(page)).toContainText('"edge-webhook-channel" turned off');

  await goTo(page, "#/alerts/notifications");
  await row(page, "Webhooks", WEBHOOK.timer).getByRole("switch").click();
  const webhook = dialog(page, 'Turn off "edge-interval-webhook"?');
  await expect(webhook).toContainText(
    "Cancels 2 messages that have not been delivered yet.",
  );
  await button(webhook, "Turn off webhook").click();
  await expect(toast(page)).toContainText('"edge-interval-webhook" turned off');
  await expect(
    row(page, "Webhooks", WEBHOOK.alerts).getByRole("switch"),
  ).toHaveAttribute("aria-checked", "true");

  expect(await sent(page, "fleetAlertPolicies")).toEqual([
    {
      action: "disable",
      confirmed: true,
      items: expect.arrayContaining([
        {
          expected_updated_at: "2026-06-02T10:00:00Z",
          id: RULE.traffic,
          reviewed_name: "edge-resource-policy",
        },
        {
          expected_updated_at: "2026-06-02T09:00:00Z",
          id: RULE.offline,
          reviewed_name: "Default agent connectivity",
        },
      ]),
    },
  ]);
  expect(await sent(page, "fleetAlertNotificationChannels")).toEqual([
    expect.objectContaining({
      action: "disable",
      items: [expect.objectContaining({ id: DESTINATION })],
    }),
  ]);
  expect(await sent(page, "webhookRules")).toEqual([
    expect.objectContaining({
      action: "disable",
      items: [expect.objectContaining({ id: WEBHOOK.timer })],
    }),
  ]);
  // The answers are applied as they are: no preview, no second read.
  for (const path of [
    POLICIES,
    PREVIEW,
    "/api/v1/fleet-alert-notification-channels",
    "/api/v1/webhook-rules",
  ]) {
    expect(await requestsTo(page, path)).toEqual([]);
  }
  for (const path of [
    `${POLICIES}/bulk-mutate`,
    "/api/v1/fleet-alert-notification-channels/bulk-mutate",
    "/api/v1/webhook-rules/bulk-mutate",
  ]) {
    expect(await requestsTo(page, path)).toEqual(["POST"]);
  }
});

test("where the control plane cannot turn a rule off, its editor can", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/rules");
  // What v0.5.44 answers as long as one of the rules has open alerts.
  const refuse = () =>
    refuseOnce(page, `${POLICIES}/bulk-mutate`, "fleetAlertPolicies", {
      error: "fleet_alert_policy_mutation_failed",
      message: "The fleet alert policy change could not be completed.",
      status: 500,
    });
  await refuse();
  await selectRows(page, RULES, [RULE.traffic, RULE.offline]);
  await chooseForSelection(page, "Turn off");
  await button(dialog(page, "Turn off 2 rules?"), "Turn off 2 rules").click();
  const notice = page.locator(".pageNotice");
  await expect(notice).toContainText("Could not turn off 2 rules");
  await expect(notice).toContainText(
    '"edge-resource-policy" has open alerts. Nothing was changed.',
  );
  await expect(button(notice, "Turn off in the editor")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // The sheet explains it itself: the page behind it cannot be seen.
  await goTo(page, `#/alerts/rule/${RULE.traffic}`);
  const sheet = dialog(page, "edge-resource-policy");
  await expect(sheet).toBeVisible();
  await expect(page.getByText(/^Could not turn off/)).toHaveCount(0);
  await refuse();
  await sheet.getByRole("switch").click();
  await button(
    dialog(page, 'Turn off "edge-resource-policy"?'),
    "Turn off rule",
  ).click();
  await expect(sheet).toContainText(
    'Could not turn off "edge-resource-policy"',
  );
  await expect(sheet.getByRole("switch")).toHaveAttribute(
    "aria-checked",
    "true",
  );

  // The editor opens with the switch off; the person still reviews and saves.
  await button(sheet, "Turn off in the editor").click();
  const editor = dialog(page, "Edit edge-resource-policy");
  await expect(editor.getByRole("checkbox", { name: "On" })).not.toBeChecked();
  await expect(editor).toContainText(
    "This rule is still on. Save it to turn it off.",
  );
  await forgetRequests(page);
  await button(editor, "Save rule").click();
  const question = dialog(page, 'Save "edge-resource-policy"?');
  await expect(question).toContainText("Closes 1 alert that is open now.");
  await expect(question).not.toContainText("a new alert starts");
  await button(question, "Save rule").click();
  await expect(toast(page)).toContainText("Rule saved");
  await expect(sheet.getByRole("switch")).toHaveAttribute(
    "aria-checked",
    "false",
  );
  expect(await requestsTo(page, POLICIES)).toEqual(["POST"]);
  expect((await sent(page, "fleetAlertPolicies")).at(-1)).toMatchObject({
    enabled: false,
    id: RULE.traffic,
    name: "edge-resource-policy",
    selector_expression: "tag:edge",
  });

  // An alert that is still open then has nothing left that could end it.
  await goTo(page, "#/alert/policy-alert:policy-alert-fixture-01");
  await expect(page.getByRole("dialog")).toContainText(
    "Not by itself, because its rule is turned off",
  );
});

test("a changed rule is checked, says what it ends, and is saved once", async ({
  page,
}) => {
  await openConsole(page, `#/alerts/rule/${RULE.traffic}/edit`);
  const editor = dialog(page, "Edit edge-resource-policy");
  await expect(editor.getByLabel("Name", { exact: true })).toHaveValue(
    "edge-resource-policy",
  );
  const limit = editor.getByRole("textbox", { name: "Limit" });
  await expect(limit).toHaveValue("80");
  await limit.fill("75");
  await button(editor, "Check now").click();
  await expect(editor).toContainText("Already true for 1 server.");
  await expect(editor).toContainText("Covers 1 server");
  // Any edit makes the result outdated.
  await editor.getByRole("textbox", { name: "Limit" }).fill("70");
  await expect(editor).not.toContainText("Already true for 1 server.");
  expect(await sent(page, "fleetAlertPolicies")).toEqual([]);

  await button(editor, "Save rule").click();
  const question = dialog(page, 'Save "edge-resource-policy"?');
  await expect(question).toContainText("Closes 1 alert that is open now.");
  await expect(question).toContainText(
    'Saving sends "cleared" to alert-lifecycle-webhook.',
  );
  await clickTwice(button(question, "Save rule"));
  await expect(toast(page)).toContainText("Rule saved");
  await expect(editor).toHaveCount(0);
  await expect(dialog(page, "edge-resource-policy")).toContainText(
    "Total quota used is at least 70%",
  );
  expect(await requestsTo(page, PREVIEW)).toHaveLength(2);
  expect(await sent(page, "fleetAlertPolicies")).toEqual([
    {
      confirmed: true,
      enabled: true,
      id: RULE.traffic,
      name: "edge-resource-policy",
      notes: "Fixture policy group for edge traffic and resource alerts.",
      preview_hash: "2".repeat(64),
      rules: [
        {
          category: "traffic",
          correlation_mode: "natural_key",
          detail_template:
            "{subject.display_name} matched {policy_rule.trigger_condition_expression}",
          enabled: true,
          evidence_source: "telemetry.combined",
          id: "fbfbfbfb-2222-4111-8111-111111111111",
          name: "80% total quota",
          resolve_condition_expression: null,
          resolve_meta_condition: null,
          rule_kind: "metric",
          severity: "warning",
          title_template: "Traffic quota threshold reached",
          traffic_selector: null,
          trigger_condition_expression:
            "traffic.cycle.total >= traffic.quota.total * 0.7",
          trigger_meta_condition: null,
        },
      ],
      selector_expression: "tag:edge",
    },
  ]);
});

test("a rule that covers other servers by now is checked again", async ({
  page,
}) => {
  await openConsole(page, `#/alerts/rule/${RULE.traffic}/edit`);
  const editor = dialog(page, "Edit edge-resource-policy");
  await editor.getByRole("textbox", { name: "Limit" }).fill("75");
  await refuseOnce(page, POLICIES, "fleetAlertPolicies", {
    error: "fleet_alert_policy_preview_hash_mismatch",
    message: "The reviewed preview is stale.",
    status: 409,
  });
  await button(editor, "Save rule").click();
  await button(dialog(page, /^Save /), "Save rule").click();
  await expect(editor).toContainText("The rule was not saved");
  await expect(editor).toContainText(
    "The rule now covers other servers than a moment ago.",
  );
  await expect(editor).toContainText("Already true for 1 server.");
  await expect(editor.getByRole("textbox", { name: "Limit" })).toHaveValue("75");
  await expect.poll(() => requestsTo(page, PREVIEW)).toHaveLength(2);

  await button(editor, "Save rule").click();
  await button(dialog(page, /^Save /), "Save rule").click();
  await expect(toast(page)).toContainText("Rule saved");
  expect(await sent(page, "fleetAlertPolicies")).toHaveLength(2);
});

test("a new rule starts from a common problem and says who is told", async ({
  page,
}) => {
  const editor = await startRule(page, "Traffic quota nearly used");
  await expect(editor.getByLabel("Name", { exact: true })).toHaveValue(
    "Traffic quota nearly used",
  );
  const told = editor.getByText("Who is told").locator("..").locator("..");
  await expect(told).toContainText("alert-lifecycle-webhook");
  await editor.getByLabel("Servers", { exact: true }).click();
  const picker = dialog(page, "Servers");
  await picker.getByRole("option", { name: /All servers/ }).click();
  await picker.getByRole("option", { name: /role:edge/ }).click();
  await button(picker, "Done").click();

  await button(editor, "Create rule").click();
  const question = dialog(page, 'Create "Traffic quota nearly used"?');
  await expect(question).toContainText(
    "The condition is already true, so 1 alert will start unless it goes back to normal first.",
  );
  await button(question, "Back").click();
  await expect(editor).toBeVisible();
  await button(editor, "Create rule").click();
  await button(question, "Create rule").click();
  await expect(toast(page)).toContainText("Rule created");
  await expect(dialog(page, "Traffic quota nearly used")).toBeVisible();
  const [request] = await sent<{
    preview_hash: string;
    rules: Array<Record<string, unknown>>;
    selector_expression: string;
  }>(page, "fleetAlertPolicies");
  expect(request.selector_expression).toBe("tag:role:edge");
  expect(request.preview_hash).toBe("2".repeat(64));
  expect(request).not.toHaveProperty("id");
  expect(request.rules).toHaveLength(1);
  expect(request.rules[0]).toMatchObject({
    correlation_mode: "natural_key",
    evidence_source: "telemetry.combined",
    rule_kind: "metric",
    severity: "warning",
    traffic_selector: null,
    trigger_meta_condition: { kind: "sustained", seconds: 300 },
  });
});

test("failed jobs can be counted, but only over all servers", async ({
  page,
}) => {
  const editor = await startRule(page, "Job failed");
  const start = editor.getByRole("group", { name: "Raise the alert" });
  await start.getByLabel("How long or how often").selectOption("times");
  await expect(start).toContainText("in total");
  await start.getByRole("textbox", { name: "How many times" }).fill("4");

  // Jobs belong to no server, so a choice of servers would never match.
  await editor.getByLabel("Servers", { exact: true }).click();
  const picker = dialog(page, "Servers");
  await picker.getByRole("option", { name: /role:edge/ }).click();
  await button(picker, "Done").click();
  await expect(editor).toContainText(/^.*Jobs/m);
  await button(editor, "Create rule").click();
  expect(await requestsTo(page, PREVIEW)).toEqual([]);

  await editor.getByLabel("Servers", { exact: true }).click();
  await picker.getByRole("option", { name: /All servers/ }).click();
  await button(picker, "Done").click();
  await button(editor, "Check now").click();
  await expect(editor).toContainText(
    "Counts from the moment the rule is saved, not for the past.",
  );
  await button(editor, "Create rule").click();
  await expect(toast(page)).toContainText("Rule created");
  const [request] = await sent<{
    rules: Array<Record<string, unknown>>;
    selector_expression: string;
  }>(page, "fleetAlertPolicies");
  expect(request.selector_expression).toBe("*");
  expect(request.rules[0]).toMatchObject({
    correlation_mode: "global",
    evidence_source: "job.terminal",
    resolve_condition_expression: null,
    resolve_meta_condition: { kind: "elapsed_since_trigger", seconds: 604_800 },
    rule_kind: "occurrence",
    trigger_meta_condition: {
      confirmations: 4,
      kind: "count",
      within_seconds: 3_600,
    },
  });
});

test("a rule can be about some kinds of jobs only", async ({ page }) => {
  const editor = await startRule(page, "Job failed");
  await editor.getByLabel("Which jobs").selectOption("only these jobs");
  const kinds = editor.getByRole("group", { name: "Kinds of jobs" });
  await button(editor, "Create rule").click();
  await expect(editor).toContainText("Choose at least one kind of job");
  await button(kinds, "Backups").click();
  await button(kinds, "OS updates").click();
  await button(kinds, "Files").click();
  await button(kinds, "Files").click();
  await expect(kinds.getByRole("button", { pressed: true })).toHaveText([
    "OS updates",
    "Backups",
  ]);
  await button(editor, "Create rule").click();
  await expect(toast(page)).toContainText("Rule created");
  const [request] = await sent<{ rules: Array<Record<string, unknown>> }>(
    page,
    "fleetAlertPolicies",
  );
  expect(request.rules[0].trigger_condition_expression).toContain(
    'evidence.command_type in ["*backup*", "*package_update*"]',
  );
});

test("what is missing or wrong is said at the field, before anything is sent", async ({
  page,
}) => {
  const editor = await startRule(page, "Blank rule");
  const limit = editor
    .getByRole("group", { name: "What to watch" })
    .getByRole("textbox", { name: "Limit" });
  await limit.fill("");
  await button(editor, "Create rule").click();
  const name = editor.getByLabel("Name", { exact: true });
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(name).toBeFocused();
  await expect(limit).toHaveAttribute("aria-invalid", "true");

  // A name can be used only once.
  await name.fill("edge-resource-policy");
  await expect(editor).toContainText("Another rule already has this name");
  await name.fill("Busy servers");
  await expect(name).not.toHaveAttribute("aria-invalid", "true");

  await editor.getByLabel("Servers", { exact: true }).click();
  const picker = dialog(page, "Servers");
  await button(picker, "Use an expression").click();
  await picker
    .getByRole("combobox", { name: "Server expression" })
    .fill("tag:edge &&");
  await button(picker, "Done").click();
  await button(editor, "Create rule").click();
  await expect(editor.getByLabel("Servers", { exact: true })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  expect(await requestsTo(page, PREVIEW)).toEqual([]);
  expect(await sent(page, "fleetAlertPolicies")).toEqual([]);
});

test("a condition can be written as text and turned back into choices", async ({
  page,
}) => {
  await openConsole(page, `#/alerts/rule/${RULE.traffic}/edit`);
  const editor = dialog(page, "Edit edge-resource-policy");
  await button(editor, "Write as text").click();
  const text = editor.getByRole("textbox", { name: "Condition", exact: true });
  await expect(text).toHaveText(
    "traffic.cycle.total >= traffic.quota.total * 0.8",
  );
  await text.fill("traffic.cycle.total >= traffic.quota.total * 0.9");
  await button(editor, "Use choices").click();
  await expect(editor.getByRole("textbox", { name: "Limit" })).toHaveValue("90");

  await button(editor, "Write as text").click();
  await text.fill(
    "traffic.cycle.total >= traffic.quota.total * 0.9 && cpu.utilization_ratio > 0.5",
  );
  // Choices cannot say this, so they are not offered.
  await expect(button(editor, "Use choices")).toHaveCount(0);
});

test("unsaved changes are kept until someone says to drop them", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/rules");
  await chooseForRow(page, RULES, RULE.offline, "Edit");
  const editor = dialog(page, "Edit Default agent connectivity");
  const name = editor.getByLabel("Name", { exact: true });
  await name.fill("Everything online");
  await page.keyboard.press("Escape");
  const question = dialog(page, "Discard your changes?");
  await expect(question).toContainText("The saved rule stays as it is.");
  await button(question, "Keep editing").click();
  await expect(name).toHaveValue("Everything online");

  await page.goBack();
  const leave = page.getByRole("dialog").last();
  await expect(leave).toContainText("This rule has not been saved.");
  // It takes the keys once it has the focus, before a person could press one.
  await expect(leave.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(name).toHaveValue("Everything online");

  await button(editor, "Cancel").click();
  await button(question, "Discard").click();
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(dialog(page, "Default agent connectivity")).toBeVisible();
  expect(await sent(page, "fleetAlertPolicies")).toEqual([]);

  // Without a change nobody is asked.
  await button(dialog(page, "Default agent connectivity"), "Edit rule").click();
  await expect(editor).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
});

test("a rule that somebody else changed meanwhile is pointed out", async ({
  page,
}) => {
  await openConsole(page, `#/alerts/rule/${RULE.offline}/edit`);
  const editor = dialog(page, "Edit Default agent connectivity");
  await editor.getByLabel("Name", { exact: true }).fill("Mine");
  await page.evaluate(
    async ([path, id]) => {
      await fetch(`${path}/bulk-mutate`, {
        body: JSON.stringify({
          action: "disable",
          confirmed: true,
          items: [
            {
              expected_updated_at: "2026-06-02T09:00:00Z",
              id,
              reviewed_name: "Default agent connectivity",
            },
          ],
        }),
        headers: { "content-type": "application/json" },
        method: "POST",
      });
    },
    [POLICIES, RULE.offline],
  );
  await sendEvent(page, {
    client_id: "agent-sfo-01",
    gateway_id: "gateway-eu-01",
    type: "agent_updated",
  });
  await expect(editor).toContainText(
    "Someone changed this rule while you were editing",
  );
  // The draft is not touched until that is wanted.
  await expect(editor.getByLabel("Name", { exact: true })).toHaveValue("Mine");
  await button(editor, "Load their version").click();
  await expect(editor.getByLabel("Name", { exact: true })).toHaveValue(
    "Default agent connectivity",
  );
  await expect(editor.getByRole("checkbox", { name: "On" })).not.toBeChecked();
});

test("a copy is a new rule that starts turned off", async ({ page }) => {
  await openConsole(page, "#/alerts/rules");
  await chooseForRow(page, RULES, RULE.offline, "Duplicate");
  const editor = dialog(page, "New rule");
  await expect(editor.getByLabel("Name", { exact: true })).toHaveValue(
    "Default agent connectivity copy",
  );
  await expect(
    editor.getByRole("checkbox", { name: "Turn on now" }),
  ).not.toBeChecked();
  await button(editor, "Create rule").click();
  await expect(toast(page)).toContainText("Rule created");
  const [request] = await sent<{ rules: Array<Record<string, unknown>> }>(
    page,
    "fleetAlertPolicies",
  );
  // Without ids nothing of the first rule is replaced.
  expect(request).toMatchObject({ enabled: false });
  expect(request).not.toHaveProperty("id");
  expect(request.rules[0]).not.toHaveProperty("id");
});

test("deleting a rule names it, and its past alerts stay", async ({ page }) => {
  await openConsole(page, `#/alerts/rule/${RULE.traffic}`);
  await button(dialog(page, "edge-resource-policy"), "More actions").click();
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  const question = dialog(page, 'Delete "edge-resource-policy"?');
  await expect(question).toContainText("Past alerts stay in the history.");
  await button(question, "Delete rule").click();
  await expect(toast(page)).toContainText('"edge-resource-policy" deleted');
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => shownRows(page, RULES)).toEqual([RULE.offline]);
  expect(await sent(page, "fleetAlertPolicies")).toEqual([
    {
      action: "delete",
      confirmed: true,
      items: [
        {
          expected_updated_at: "2026-06-02T10:00:00Z",
          id: RULE.traffic,
          reviewed_name: "edge-resource-policy",
        },
      ],
    },
  ]);
});

test("an account that may not change rules can still read them", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/rules", {
    operatorRoleOverride: "operator",
    operatorScopesOverride: ["fleet:read", "backups:read"],
  });
  await expect(row(page, RULES, RULE.traffic)).toBeVisible();
  await expect(button(page, "New rule")).toHaveCount(0);
  await expect(
    row(page, RULES, RULE.traffic).getByRole("switch"),
  ).toBeDisabled();
  await row(page, RULES, RULE.traffic).getByRole("link").first().click();
  const sheet = dialog(page, "edge-resource-policy");
  await expect(sheet).toContainText("Total quota used is at least 80%");
  await expect(button(sheet, "Edit rule")).toHaveCount(0);
  await expect(sheet).toContainText("Your account cannot see webhooks.");
  // Their addresses do not open an editor either.
  await goTo(page, `#/alerts/rule/${RULE.traffic}/edit`);
  await expect(button(page, "Save rule")).toHaveCount(0);
  expect(await readsOf(page, POLICIES)).toEqual([]);
});
