import { expect, test } from "@playwright/test";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import {
  button,
  dialog,
  RULE,
  WEBHOOK,
  DESTINATION,
} from "./support/alertHelpers";
import { visit } from "./support/serverHelpers";

/** Fail a single part of a successful snapshot, then let an explicit retry
 * recover the same address. Current incidents remain readable throughout. */
const SOURCES = [
  [
    "fleet_alert_policies",
    "alert rules",
    `#/alerts/rule/${RULE.traffic}`,
    "edge-resource-policy",
  ],
  [
    "webhook_rules",
    "webhooks",
    `#/alerts/notifications/webhook-${WEBHOOK.timer}`,
    "edge-interval-webhook",
  ],
  [
    "fleet_alert_notification_channels",
    "destinations",
    `#/alerts/notifications/destination-${DESTINATION}`,
    "edge-webhook-channel",
  ],
] as const;

for (const [source, label, address, name] of SOURCES) {
  test(`unavailable ${label} can be retried without losing a saved link`, async ({
    page,
  }) => {
    await installConsoleApiMock(page, { storedAuthSession: true });
    await page.addInitScript((field) => {
      const send = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const answer = await send(input, init);
        const url = input instanceof Request ? input.url : String(input);
        if (
          !url.includes("/fleet/snapshot?mode=full") ||
          "__serviceRestored" in window
        )
          return answer;
        const data = await answer.json();
        data[field] = { data: null, error: "Reading these settings failed" };
        return Response.json(data);
      };
    }, source);
    await visit(page, address);
    await expect(page.getByText("Cannot load the " + label)).toBeVisible();
    await expect(
      page.getByText(
        /does not exist|No rules yet|No destinations yet|No webhooks yet/,
      ),
    ).toHaveCount(0);
    await page.evaluate(() => {
      Object.assign(window, { __serviceRestored: true });
    });
    await button(page, "Try again").click();
    await expect(dialog(page, name)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(address + "$"));
  });
}

test("a missing rule in a webhook link must never mean every alert", async ({
  page,
}) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  await visit(
    page,
    "#/alerts/notifications/new-rule-02400000-1111-4111-8111-111111111111",
  );
  const editor = dialog(page, "New webhook");
  await expect(editor).toContainText("This rule is no longer available");
  await expect(button(editor, "Add webhook")).toHaveCount(0);
  await button(editor, "Show all webhooks").click();
  await expect(page).toHaveURL(/#\/alerts\/notifications$/);
  await visit(page, "#/alerts/notifications/new-rule-" + RULE.traffic);
  await expect(editor.getByLabel("Name", { exact: true })).toHaveValue(
    "edge-resource-policy",
  );
  await expect(editor).toContainText("edge-resource-policy");
});
