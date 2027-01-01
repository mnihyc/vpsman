import { expect, test, type Page } from "@playwright/test";
import { DEFAULT_WEBHOOK_BODY_TEMPLATE } from "../src/webhookTemplate";
import {
  button,
  chooseForRow,
  clickTwice,
  DESTINATION,
  dialog,
  list,
  row,
  searchFor,
  shownRows,
  unfold,
  view,
  WEBHOOK,
} from "./support/alertHelpers";
import { openListedPage } from "./support/consoleNavigation";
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

/** Webhooks, manual sends and the log of everything that was sent. */

const LOG = "Messages";
const MESSAGE = {
  cleared: "webhook:abababab-4444-4444-8444-444444444444",
  manualFailed: "manual:fdfdfdfd-1111-4111-8111-111111111111",
  manualWaiting: "manual:fdfdfdfd-2222-4222-8222-222222222222",
  started: "webhook:abababab-5555-4555-8555-555555555555",
  timerDelivered: "webhook:abababab-1111-4111-8111-111111111111",
  timerFailed: "webhook:abababab-2222-4222-8222-222222222222",
  timerWaiting: "webhook:abababab-3333-4333-8333-333333333333",
};

/* The log --------------------------------------------------------------------------- */

test("the log lists what was sent by webhooks and by hand, newest first", async ({
  isMobile,
  page,
}) => {
  await openConsole(page, "#/alerts/notifications/log");
  await expect(row(page, LOG, MESSAGE.started)).toBeVisible();
  expect(await shownRows(page, LOG)).toEqual([
    MESSAGE.started,
    MESSAGE.cleared,
    MESSAGE.timerWaiting,
    MESSAGE.timerFailed,
    MESSAGE.manualWaiting,
    MESSAGE.timerDelivered,
    MESSAGE.manualFailed,
  ]);
  await expect(page.locator(".pageHeadTop")).toContainText(
    "2 messages not delivered",
  );
  await expect(row(page, LOG, MESSAGE.timerFailed)).toContainText(
    "fixture receiver returned 503",
  );
  // Narrow screens leave out who sent it; the message itself says so.
  if (!isMobile) {
    await expect(row(page, LOG, MESSAGE.manualFailed)).toContainText(
      "edge-webhook-channel by hand",
    );
  }
  await expect(row(page, LOG, MESSAGE.timerDelivered)).toContainText(
    "edge-sfo-01",
  );

  // Found by the kind and the id of the event, too.
  await searchFor(page, LOG, "alert.resolved");
  await expect.poll(() => shownRows(page, LOG)).toEqual([MESSAGE.cleared]);
  await searchFor(page, LOG, "q2-edge-queued");
  await expect.poll(() => shownRows(page, LOG)).toEqual([MESSAGE.timerWaiting]);
  await searchFor(page, LOG, "");

  await view(page, "Failed").click();
  await expect
    .poll(() => shownRows(page, LOG))
    .toEqual([MESSAGE.timerFailed, MESSAGE.manualFailed]);
  await view(page, "Canceled").click();
  await expect(list(page, LOG)).toContainText("No message was canceled");
});

test("a message shows what was sent and why it did not arrive", async ({
  page,
}) => {
  await openConsole(
    page,
    `#/alerts/notifications/message-${MESSAGE.timerFailed}`,
  );
  const sheet = dialog(page, "Timer");
  await expect(sheet).toContainText("The last attempt failed");
  await expect(sheet).toContainText("fixture receiver returned 503");
  await expect(sheet).toContainText("1 of 4");
  await expect(sheet).toContainText("Next attempt");
  await unfold(sheet, "Technical details");
  await expect(sheet).toContainText("q2-edge-failed");
  expect(await pageProblems(page)).toEqual([]);
  await sheet.getByRole("link", { name: "edge-interval-webhook" }).click();
  await expect(dialog(page, "edge-interval-webhook")).toContainText(
    "Latest messages",
  );

  await goTo(page, "#/alerts/notifications/message-webhook:missing");
  await expect(dialog(page, "Message")).toContainText(
    "This message is no longer available",
  );
});

test("a full log asks for the failed messages themselves", async ({ page }) => {
  await openConsole(page, "#/alerts/notifications/log", {
    alertEvidenceSaturated: true,
  });
  await expect(page.locator(".pageHeadTop")).toContainText(
    "201+ messages not delivered",
  );
  await expect(list(page, LOG)).toContainText("The newest 200 of each kind");
  await forgetRequests(page);
  await view(page, "Failed").click();
  await expect
    .poll(async () =>
      (await readsOf(page, "/api/v1/fleet-alert-notifications")).sort(),
    )
    .toEqual([
      "?status=failed&limit=200",
      "?status=permanently_failed&limit=200",
    ]);
  // All webhook messages are loaded, so there is nothing to ask for.
  expect(await readsOf(page, "/api/v1/webhook-deliveries")).toEqual([]);
});

/* Sending again ----------------------------------------------------------------------- */

for (const { action, dialogName, status, verb } of [
  {
    action: (page: Page) => button(page, "Retry failed").click(),
    dialogName: "Retry failed messages?",
    status: "failed",
    verb: "Retry 2 messages",
  },
  {
    action: (page: Page) => button(page, "Send waiting now").click(),
    dialogName: "Send waiting messages?",
    status: "queued",
    verb: "Send 2 messages",
  },
]) {
  test(`${status} messages go out once, exactly as they were listed`, async ({
    page,
  }) => {
    await openConsole(page, "#/alerts/notifications/log");
    await action(page);
    const question = dialog(page, dialogName);
    await expect(question).toContainText("edge-interval-webhook");
    await expect(question).toContainText("edge-webhook-channel");
    const preview = { confirmed: false, dry_run: true, limit: 50, status };
    expect(await sent(page, "webhookRuleProcesses")).toEqual([preview]);
    expect(await sent(page, "fleetAlertNotificationProcesses")).toEqual([
      preview,
    ]);

    await clickTwice(button(question, verb));
    await expect(toast(page)).toContainText("2 messages delivered");
    await expect(question).toHaveCount(0);
    const confirmed = { ...preview, confirmed: true, dry_run: false };
    expect(await sent(page, "webhookRuleProcesses")).toEqual([
      preview,
      { ...confirmed, preview_hash: "4".repeat(64) },
    ]);
    expect(await sent(page, "fleetAlertNotificationProcesses")).toEqual([
      preview,
      { ...confirmed, preview_hash: "2".repeat(64) },
    ]);
  });
}

test("cleaning up counts first and deletes exactly what was counted", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/notifications/log");
  await expect(row(page, LOG, MESSAGE.started)).toBeVisible();
  await button(page, "Clean up").click();
  const cleaning = dialog(page, "Clean up webhook messages");
  await expect(button(cleaning, "Delete messages")).toBeDisabled();
  await button(cleaning, "Count messages").click();
  await expect(cleaning).toContainText("3 messages from before");

  // Another choice means other messages.
  await cleaning.getByLabel("Webhook").selectOption(WEBHOOK.timer);
  await expect(cleaning).not.toContainText("3 messages from before");
  await expect(button(cleaning, "Delete messages")).toBeDisabled();
  await cleaning.getByLabel("State").selectOption("queued");
  await expect(cleaning).toContainText("Deleted, they never will be.");
  await cleaning.getByLabel("State").selectOption("delivered");
  await cleaning.getByLabel("Older than").fill("30");
  await button(cleaning, "Count messages").click();
  await expect(cleaning).toContainText("1 message from before");
  await forgetRequests(page);
  await clickTwice(button(cleaning, "Delete 1 message"));
  await expect(cleaning).toHaveCount(0);
  await expect(toast(page)).toContainText("1 message deleted");
  expect(await sent(page, "webhookDeliveryRotations")).toEqual([
    {
      confirmed: false,
      older_than_days: 90,
      preview_hash: null,
      rule_id: null,
      status: "delivered",
    },
    {
      confirmed: false,
      older_than_days: 30,
      preview_hash: null,
      rule_id: WEBHOOK.timer,
      status: "delivered",
    },
    {
      confirmed: true,
      older_than: "2025-12-31T00:00:00.000Z",
      preview_hash: "9".repeat(64),
      rule_id: WEBHOOK.timer,
      status: "delivered",
    },
  ]);
  // The log is read again, because the answer does not name the messages.
  await expect
    .poll(
      async () => (await readsOf(page, "/api/v1/webhook-deliveries")).length,
    )
    .toBe(1);
});

/* Webhooks ----------------------------------------------------------------------------- */

test("a new webhook sends the standard message, and its key is not kept", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/notifications");
  await button(page, "Add webhook").click();
  const editor = dialog(page, "New webhook");
  await button(editor, "Add webhook").click();
  const name = editor.getByLabel("Name", { exact: true });
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await name.fill("Pager");
  const address = editor.getByLabel("Address", { exact: true });
  await address.fill("hooks.example.net");
  await expect(editor).toContainText("Enter a complete address");
  await address.fill("https://hooks.example.net/alerts");
  await button(editor, "Critical").click();

  // The preview needs no saved webhook and sends nothing.
  await button(editor, "Show message").click();
  await expect(editor).toContainText("Everything that is sent");
  const [preview] = await sent<Record<string, unknown>>(
    page,
    "webhookRuleDryRuns",
  );
  expect(preview).toMatchObject({
    body_template: DEFAULT_WEBHOOK_BODY_TEMPLATE,
    name: "Pager",
    target: "https://hooks.example.net/alerts",
  });
  expect(await sent(page, "webhookRules")).toEqual([]);
  expect(await sent(page, "webhookRuleDispatches")).toEqual([]);

  const secret = "fixture-webhook-secret";
  const key = editor.getByLabel(/^Signing key/);
  await expect(key).toHaveAttribute("type", "password");
  await key.fill(secret);
  await button(editor, "Add webhook").click();
  const question = dialog(page, "Send messages to hooks.example.net?");
  await expect(question).toContainText(
    "From now on messages leave this console",
  );
  await clickTwice(button(question, "Add webhook"));
  await expect(toast(page)).toContainText("Webhook added");
  expect(await sent(page, "webhookRules")).toEqual([
    {
      body_template: DEFAULT_WEBHOOK_BODY_TEMPLATE,
      clear_signing_secret: false,
      confirmed: true,
      cooldown_secs: 0,
      enabled: true,
      expression: expect.stringMatching(
        /^\(?alert\.triggered.*alert\.severity:critical/,
      ),
      name: "Pager",
      notes: null,
      signing_secret: secret,
      target: "https://hooks.example.net/alerts",
    },
  ]);

  const sheet = dialog(page, "Pager");
  await expect(sheet).toContainText(
    "Signed, so the receiver can check who sent it",
  );
  await button(sheet, "Edit webhook").click();
  await expect(dialog(page, "Edit Pager")).toContainText("Signed");
  const values = await page
    .locator("input, textarea")
    .evaluateAll((fields) =>
      fields.map((field) => (field as HTMLInputElement).value),
    );
  expect(values).not.toContain(secret);
  await expect(page.locator("body")).not.toContainText(secret);
});

test("a signing key is kept, or removed, but never touched by other changes", async ({
  page,
}) => {
  const address = `#/alerts/notifications/webhook-edit-${WEBHOOK.timer}`;
  await openConsole(page, address);
  const editor = dialog(page, "Edit edge-interval-webhook");
  await editor.getByLabel("Name", { exact: true }).fill("Capacity");
  await button(editor, "Save webhook").click();
  // Nothing new leaves the console, so nobody is asked.
  await expect(toast(page)).toContainText("Webhook saved");
  expect((await sent(page, "webhookRules")).at(-1)).toMatchObject({
    clear_signing_secret: false,
    expression: "interval.30sec && tag:role:edge",
    id: WEBHOOK.timer,
    name: "Capacity",
    signing_secret: null,
  });

  await goTo(page, address);
  const again = dialog(page, "Edit Capacity");
  // Only looking at the other choices does not throw away what was typed.
  await button(again, "Replace").click();
  await again.getByLabel(/^New signing key/).fill("typed key");
  await button(again, "Keep").click();
  await button(again, "Replace").click();
  await expect(again.getByLabel(/^New signing key/)).toHaveValue("typed key");
  await button(again, "Remove").click();
  await button(again, "Save webhook").click();
  await expect
    .poll(async () => (await sent(page, "webhookRules")).at(-1))
    .toMatchObject({ clear_signing_secret: true, signing_secret: null });
  await expect(dialog(page, "Capacity")).toContainText("Not signed");
});

test("a condition can be written as text and turned back into choices", async ({
  page,
}) => {
  await openConsole(
    page,
    `#/alerts/notifications/webhook-edit-${WEBHOOK.timer}`,
  );
  const editor = dialog(page, "Edit edge-interval-webhook");
  const often = editor.getByLabel("How often");
  await expect(often).toHaveValue("30sec");
  await button(editor, "Write as text").click();
  const text = editor.getByRole("textbox", { name: "Condition", exact: true });
  await expect(text).toHaveText("interval.30sec && tag:role:edge");
  await text.fill("interval.5min && tag:edge");
  await button(editor, "Use choices").click();
  await expect(often).toHaveValue("5min");

  await button(editor, "Write as text").click();
  await text.fill("interval.5min || schedule.failed");
  // Choices cannot say this: the ones from before come back, and so does the text.
  await button(editor, "Use choices instead").click();
  await expect(often).toHaveValue("5min");
  await button(editor, "Write as text").click();
  await expect(text).toHaveText("interval.5min || schedule.failed");
  await button(editor, "Save webhook").click();
  await expect(toast(page)).toContainText("Webhook saved");
  expect((await sent(page, "webhookRules")).at(-1)).toMatchObject({
    expression: "interval.5min || schedule.failed",
  });
});

test("another kind of event keeps the servers, and going back what was chosen", async ({
  page,
}) => {
  await openConsole(
    page,
    `#/alerts/notifications/webhook-edit-${WEBHOOK.alerts}`,
  );
  const editor = dialog(page, "Edit alert-lifecycle-webhook");
  const about = editor.getByLabel("What happens");
  await expect(about).toHaveValue("alerts");
  // Everything that narrows it down is on the form.
  await button(editor, "Critical").click();
  await button(editor, "Traffic").click();
  await button(editor, "Only some").click();
  await button(editor, "Write as text").click();
  const text = editor.getByRole("textbox", { name: "Condition", exact: true });
  await text.fill(
    "alert.triggered && alert.severity:critical && alert.category:traffic && tag:edge",
  );
  await button(editor, "Use choices").click();
  await about.selectOption("jobs");
  await expect(button(editor, "Only some")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await about.selectOption("alerts");
  await expect(button(editor, "Critical")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(button(editor, "Traffic")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // The servers wait while any server counts.
  await button(editor, "Any").click();
  await button(editor, "Only some").click();
  await button(editor, "Save webhook").click();
  await expect(toast(page)).toContainText("Webhook saved");
  expect((await sent(page, "webhookRules")).at(-1)).toMatchObject({
    expression:
      "alert.triggered && alert.severity:critical && alert.category:traffic && tag:edge",
  });
});

test("messages to another address are asked about first", async ({ page }) => {
  await openConsole(
    page,
    `#/alerts/notifications/webhook-edit-${WEBHOOK.alerts}`,
  );
  const editor = dialog(page, "Edit alert-lifecycle-webhook");
  await editor
    .getByLabel("Address", { exact: true })
    .fill("https://other.example.net/in");
  await button(editor, "Save webhook").click();
  const question = dialog(page, "Send messages to other.example.net?");
  await expect(question).toBeVisible();
  expect(await sent(page, "webhookRules")).toEqual([]);
  await button(question, "Back").click();
  await expect(editor.getByLabel("Address", { exact: true })).toHaveValue(
    "https://other.example.net/in",
  );
});

test("a test shows the message, then sends exactly that event once", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/notifications");
  await chooseForRow(page, "Webhooks", WEBHOOK.timer, "Test");
  const sheet = dialog(page, "Test edge-interval-webhook");
  await expect(sheet).toContainText("Sends to hooks.example");
  await expect(sheet).toContainText("edge-interval-webhook interval.30sec");
  const preview = {
    confirmed: false,
    dry_run: true,
    event_id: null,
    event_kind: "interval.30sec",
    limit: 50,
    rule_id: WEBHOOK.timer,
  };
  await expect
    .poll(() => sent(page, "webhookRuleDispatches"))
    .toEqual([preview]);

  await clickTwice(button(sheet, "Send test"));
  await expect(sheet).toContainText("The test message is on its way.");
  expect(await sent(page, "webhookRuleDispatches")).toEqual([
    preview,
    {
      ...preview,
      confirmed: true,
      dry_run: false,
      // Named by the preview: another one would be another message.
      event_id: "fixture-preview",
      preview_hash: "3".repeat(64),
    },
  ]);
  await expect(button(sheet, "Send test")).toBeDisabled();
});

test("the result of a test stays, although its event counts as sent now", async ({
  page,
}) => {
  await openConsole(
    page,
    `#/alerts/notifications/webhook-test-${WEBHOOK.alerts}`,
  );
  const sheet = dialog(page, "Test alert-lifecycle-webhook");
  const chosen = sheet.getByLabel("Test with");
  await expect(chosen).toHaveValue(/^fleet-alert:/);
  const event = await chosen.inputValue();
  await button(sheet, "Send test").click();
  await expect(sheet).toContainText("The test message is on its way.");
  await expect(chosen).toHaveValue(event);
  expect((await sent(page, "webhookRuleDispatches")).at(-1)).toMatchObject({
    confirmed: true,
    event_id: event,
    rule_id: WEBHOOK.alerts,
  });
  await button(sheet, "Open in the message log").click();
  await expect(page).toHaveURL(/#\/alerts\/notifications\/message-webhook%3A/);
});

test("a deleted webhook leaves its messages, and the waiting ones are canceled", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/notifications");
  await chooseForRow(page, "Webhooks", WEBHOOK.timer, "Delete");
  const question = dialog(page, "Delete edge-interval-webhook?");
  await expect(question).toContainText(
    "Cancels 2 messages that have not been delivered yet.",
  );
  await expect(question).toContainText(
    "What was already sent stays in the message log.",
  );
  await button(question, "Delete webhook").click();
  await expect(toast(page)).toContainText("edge-interval-webhook deleted");
  await expect(row(page, "Webhooks", WEBHOOK.timer)).toHaveCount(0);

  // The worker cancels them at their next turn; the console reads that.
  await goTo(page, "#/alerts/notifications/log");
  await sendEvent(page, { type: "agent_updated" });
  await searchFor(page, LOG, "edge-interval-webhook");
  await expect
    .poll(async () => (await shownRows(page, LOG)).sort())
    .toEqual(
      [
        MESSAGE.timerDelivered,
        MESSAGE.timerFailed,
        MESSAGE.timerWaiting,
      ].sort(),
    );
  await expect(row(page, LOG, MESSAGE.timerDelivered)).toContainText(
    "Delivered",
  );
  for (const id of [MESSAGE.timerFailed, MESSAGE.timerWaiting]) {
    await expect(row(page, LOG, id)).toContainText("Canceled");
    await expect(row(page, LOG, id)).toContainText(
      "The webhook was turned off or deleted",
    );
  }
});

test("the address of a webhook that is gone says so", async ({ page }) => {
  await openConsole(page, "#/alerts/notifications/webhook-missing");
  const sheet = dialog(page, "Webhook");
  await expect(sheet).toContainText("This webhook does not exist");
  await button(sheet, "Show all webhooks").click();
  await expect(page).toHaveURL(/#\/alerts\/notifications$/);
});

test("addresses can be read in full, what is typed never shows in a tooltip", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "tooltips need a pointer");
  await openConsole(page, "#/alerts/notifications");
  const target = row(page, "Webhooks", WEBHOOK.timer).getByTitle(
    "https://hooks.example/vpsman/edge-capacity",
  );
  await expect(target).toHaveText("hooks.example");

  await button(page, "Add webhook").click();
  const editor = dialog(page, "New webhook");
  const draft = "https://draft-tooltip-sentinel.example.net/in";
  await editor.getByLabel("Address", { exact: true }).fill(draft);
  await editor.getByLabel(/^Signing key/).fill("key-tooltip-sentinel");
  const titles = await page
    .locator("[title]")
    .evaluateAll((elements) =>
      elements.map((element) => element.getAttribute("title")).join(" "),
    );
  expect(titles).not.toContain("sentinel");
});

/* Manual sends --------------------------------------------------------------------------- */

test("sending by hand lists every message and sends exactly those", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/notifications/manual");
  await button(page, "Send now").click();
  const sheet = dialog(page, "Send current alerts");
  await expect(sheet).toContainText("2 messages");
  await expect(sheet).toContainText("to edge-webhook-channel, hooks.example");
  await sheet.getByLabel("Severity").selectOption("critical");
  const preview = { confirmed: false, dry_run: true, limit: 50 };
  await expect
    .poll(() => sent(page, "fleetAlertNotificationDispatches"))
    .toEqual([preview, { ...preview, severity: "critical" }]);

  await clickTwice(button(sheet, "Send 2 messages"));
  await expect(toast(page)).toContainText("2 messages are on the way");
  await expect(page).toHaveURL(/#\/alerts\/notifications\/log$/);
  expect(await sent(page, "fleetAlertNotificationDispatches")).toHaveLength(3);
  expect((await sent(page, "fleetAlertNotificationDispatches")).at(-1)).toEqual(
    {
      confirmed: true,
      dry_run: false,
      limit: 50,
      preview_hash: "1".repeat(64),
      severity: "critical",
    },
  );
});

test("a destination is saved as it was entered", async ({ page }) => {
  await openConsole(page, "#/alerts/notifications/manual");
  await button(page, "Add destination").click();
  const editor = dialog(page, "New destination");
  await editor.getByLabel("Name", { exact: true }).fill("On-call");
  await editor
    .getByLabel("Address", { exact: true })
    .fill("https://pager.example.net/in");
  await button(editor, "Critical only").click();
  // Each kind of scope keeps what was chosen for it.
  const scope = editor.getByLabel("Alerts about", { exact: true });
  await scope.selectOption("provider");
  const provider = editor.getByLabel("Provider", { exact: true });
  const chosen = await provider.locator("option").nth(1).getAttribute("value");
  await provider.selectOption(chosen);
  await scope.selectOption("client");
  await scope.selectOption("provider");
  await expect(provider).toHaveValue(chosen ?? "");
  await scope.selectOption("global");
  // All filters are on the form.
  await expect(button(editor, "Backups")).toBeVisible();
  await expect(button(editor, "Muted")).toBeVisible();
  await button(editor, "Add destination").click();
  await expect(toast(page)).toContainText("Destination added");
  expect(await sent(page, "fleetAlertNotificationChannels")).toEqual([
    {
      categories: [],
      confirmed: true,
      cooldown_secs: 300,
      delivery_kind: "webhook",
      enabled: true,
      min_severity: "critical",
      name: "On-call",
      notes: null,
      operator_states: [],
      scope_kind: "global",
      scope_value: null,
      target: "https://pager.example.net/in",
    },
  ]);
  await expect(dialog(page, "On-call")).toContainText("Critical alerts");
});

test("one press saves, also while the last word is still being typed", async ({
  page,
}) => {
  await openConsole(
    page,
    "#/alerts/notifications/destination-edit-fcfcfcfc-1111-4111-8111-111111111111",
  );
  const editor = dialog(page, "Edit edge-webhook-channel");
  const save = button(editor, "Save destination");
  await expect(save).toBeDisabled();
  await editor.getByRole("combobox", { name: "Tag" }).fill("role:web");
  // The field takes the word once it loses the focus, and only then there is
  // something to save: in the middle of the press.
  const box = (await save.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, {
    delay: 80,
  });
  await expect(editor).toHaveCount(0);
  expect(await sent(page, "fleetAlertNotificationChannels")).toEqual([
    expect.objectContaining({ scope_kind: "tag", scope_value: "role:web" }),
  ]);
});

test("a destination with unreadable settings can only be deleted", async ({
  page,
}) => {
  const id = "fcfcfcfc-2222-4222-8222-222222222222";
  await openConsole(page, "#/alerts/notifications/manual", {
    fleetAlertNotificationChannelsOverride: [
      {
        actor_id: null,
        categories: [],
        configuration_error: "fleet_alert_notification_channel_filters_invalid",
        cooldown_secs: 3600,
        created_at: "2026-06-02T10:00:00Z",
        delivery_kind: "webhook",
        enabled: true,
        id,
        min_severity: "warning",
        name: "invalid-stored-channel",
        notes: null,
        operator_states: [],
        scope_kind: "global",
        scope_value: null,
        target: "https://hooks.example/vpsman/fleet",
        updated_at: "2026-06-02T10:00:00Z",
      },
    ],
  });
  const broken = row(page, "Destinations", id);
  await expect(broken).toContainText("Broken");
  await expect(broken).toContainText(
    "The settings cannot be read, so nothing is sent",
  );
  await expect(broken.getByRole("switch")).toHaveCount(0);
  await broken.getByRole("button", { name: /^Actions for / }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["Delete"]);
  await page.keyboard.press("Escape");

  // Neither does its address open the editor.
  await goTo(page, `#/alerts/notifications/destination-edit-${id}`);
  const sheet = dialog(page, "invalid-stored-channel");
  await expect(sheet).toContainText("These settings cannot be read");
  await expect(button(sheet, "Edit destination")).toHaveCount(0);
  await page.keyboard.press("Escape");

  await button(page, "Send now").click();
  const send = dialog(page, "Send current alerts");
  await expect(button(send, /^Send /)).toBeDisabled();
});

/* Permissions ----------------------------------------------------------------------------- */

test("without access to jobs, webhooks and their messages stay closed", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/notifications", {
    operatorRoleOverride: "operator",
    operatorScopesOverride: [
      "fleet:read",
      "backups:read",
      "integrations:read",
      "integrations:write",
    ],
  });
  await expect(page.locator(".main")).toContainText(
    "Your account may not see webhooks",
  );
  await expect(button(page, "Add webhook")).toHaveCount(0);
  await openListedPage(page, "Message log");
  await expect(page.locator(".pageNotice")).toContainText(
    "Messages of webhooks are not listed.",
  );
  await openListedPage(page, "Manual sends");
  await expect(row(page, "Destinations", DESTINATION)).toBeVisible();
  await expect(button(page, "Send now")).toBeVisible();
});

test("who may only look gets no form, whatever the address says", async ({
  page,
}) => {
  await openConsole(
    page,
    `#/alerts/notifications/webhook-edit-${WEBHOOK.alerts}`,
    {
      operatorRoleOverride: "operator",
      operatorScopesOverride: [
        "fleet:read",
        "backups:read",
        "integrations:read",
        "jobs:read",
      ],
    },
  );
  const sheet = dialog(page, "alert-lifecycle-webhook");
  await expect(sheet).toContainText("Latest messages");
  await expect(button(sheet, "Edit webhook")).toHaveCount(0);
  await expect(button(sheet, "Test")).toHaveCount(0);
  await goTo(page, "#/alerts/notifications/send");
  await expect(row(page, "Destinations", DESTINATION)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await sent(page, "fleetAlertNotificationDispatches")).toEqual([]);
});

test("retrying from a destination binds only the selected message through confirmation", async ({
  page,
}) => {
  await openConsole(page, `#/alerts/notifications/webhook-${WEBHOOK.timer}`);
  const details = dialog(page, "edge-interval-webhook");
  await details.getByRole("button", { name: /^Failed \(/ }).click();
  await expect(details).toContainText("fixture receiver returned 503");
  await expect
    .poll(async () =>
      (await readsOf(page, "/api/v1/webhook-deliveries"))
        .map((path) => new URLSearchParams(path))
        .some(
          (query) =>
            query.get("rule_id") === WEBHOOK.timer &&
            query.get("status") === "failed",
        ),
    )
    .toBe(true);
  await details.getByRole("button", { name: "Retry message" }).click();
  const confirm = dialog(page, "Retry failed messages?");
  await expect(
    confirm.getByRole("button", { name: "Retry 1 message", exact: true }),
  ).toBeEnabled();
  const preview = {
    status: "failed",
    delivery_ids: [MESSAGE.timerFailed.slice(8)],
    confirmed: false,
    dry_run: true,
    limit: 1,
  };
  expect(await sent(page, "webhookRuleProcesses")).toEqual([preview]);
  expect(await sent(page, "fleetAlertNotificationProcesses")).toEqual([]);
  expect(await pageProblems(page)).toEqual([]);
  await confirm
    .getByRole("button", { name: "Retry 1 message", exact: true })
    .click();
  await expect(confirm).toBeHidden();
  expect(await sent(page, "webhookRuleProcesses")).toEqual([
    preview,
    {
      ...preview,
      dry_run: false,
      confirmed: true,
      preview_hash: "4".repeat(64),
    },
  ]);
  expect(await sent(page, "fleetAlertNotificationProcesses")).toEqual([]);
});

test("filtered retry and explicit manual selection never use the entire log", async ({
  isMobile,
  page,
}) => {
  await openConsole(page, "#/alerts/notifications/log");
  await searchFor(page, LOG, "q2-edge-failed");
  await button(page, "Retry matching (1)").click();
  const confirmation = dialog(page, "Retry failed messages?");
  await expect(confirmation).toContainText("edge-interval-webhook");
  expect(await sent(page, "webhookRuleProcesses")).toMatchObject([
    { delivery_ids: [MESSAGE.timerFailed.slice(8)] },
  ]);
  expect(await sent(page, "fleetAlertNotificationProcesses")).toEqual([]);
  await confirmation.getByRole("button", { name: "Cancel" }).click();
  await searchFor(page, LOG, "");
  await row(page, LOG, MESSAGE.manualFailed).getByRole("checkbox").check();
  const retry = page
    .getByRole("toolbar", { name: "Selection" })
    .getByRole("button", { exact: true, name: "Retry" });
  if (!isMobile) {
    await retry.hover();
    await expect(page.locator(".tooltip")).toHaveText(
      "Review 1 eligible message",
    );
  }
  await retry.click();
  await expect(confirmation).toContainText("edge-webhook-channel");
  expect(await sent(page, "webhookRuleProcesses")).toHaveLength(1);
  expect(await sent(page, "fleetAlertNotificationProcesses")).toMatchObject([
    { delivery_ids: [MESSAGE.manualFailed.slice(7)] },
  ]);
});

test("an older message is retrieved by its own id, with no change to the live list", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/notifications/log");
  const old = "12121212-fefe-4101-8101-121212121212";
  await page.evaluate((id) => {
    const mock = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = new URL(
        input instanceof Request ? input.url : String(input),
        location.href,
      );
      if (
        url.pathname === "/api/v1/webhook-deliveries" &&
        url.searchParams.get("delivery_id") === id
      ) {
        const records = await (await mock("/api/v1/webhook-deliveries")).json();
        return new Response(
          JSON.stringify([
            {
              ...records.find((r: { status: string }) => r.status === "failed"),
              id,
              error: "Older delivery is waiting for the receiver.",
            },
          ]),
          { headers: { "content-type": "application/json" } },
        );
      }
      return mock(input, init);
    };
  }, old);
  await goTo(page, "#/alerts/notifications/message-webhook:" + old);
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText(
    "Older delivery is waiting for the receiver.",
  );
  await page.keyboard.press("Escape");
  await expect(row(page, LOG, MESSAGE.timerFailed)).toBeVisible();
  expect(await shownRows(page, LOG)).not.toContain("webhook:" + old);
});

test("no integration read access never opens a delivery from an old link", async ({
  page,
}) => {
  await openConsole(
    page,
    `#/alerts/notifications/message-${MESSAGE.timerFailed}`,
    {
      operatorRoleOverride: "viewer",
      operatorScopesOverride: ["fleet:read", "jobs:read"],
    },
  );
  await expect(
    page.getByText("Your account may not see notifications"),
  ).toBeVisible();
  await expect(page.getByRole("main")).toContainText(
    "needs the permission “Alert rules and notifications”",
  );
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await readsOf(page, "/api/v1/webhook-deliveries")).toEqual([]);
});
