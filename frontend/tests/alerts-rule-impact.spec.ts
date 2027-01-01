import { expect, test, type Page } from "@playwright/test";
import {
  button,
  chooseForSelection,
  dialog,
  RULE,
  selectRows,
} from "./support/alertHelpers";
import { answerWith, holdRequests } from "./support/runHelpers";
import { goTo, openConsole, sent } from "./support/serverHelpers";

const events = { method: "POST", path: /\/fleet-alert-events\/sync$/ };
const sheet = "#/alerts/rule/" + RULE.traffic;

async function disable(page: Page) {
  await goTo(page, sheet);
  await dialog(page, "edge-resource-policy").getByRole("switch").click();
  return dialog(page, "Turn off edge-resource-policy?");
}

for (const action of ["switch", "edit", "bulk", "delete"] as const) {
  test(`late alert evidence reaches the open ${action} review`, async ({
    page,
  }) => {
    await openConsole(page, "#/settings");
    const release = await holdRequests(page, events);
    const question = await (async () => {
      if (action === "switch") return disable(page);
      if (action === "edit") {
        await goTo(page, sheet + "/edit");
        const editor = dialog(page, "Edit edge-resource-policy");
        await editor.getByRole("checkbox", { name: "On" }).uncheck();
        await button(editor, "Save rule").click();
        return dialog(page, "Save the changes to edge-resource-policy?");
      }
      await goTo(page, "#/alerts/rules");
      await selectRows(page, "Alert rules", [RULE.traffic, RULE.offline]);
      await chooseForSelection(
        page,
        action === "delete" ? "Delete" : "Turn off",
      );
      return dialog(
        page,
        action === "delete" ? "Delete 2 rules?" : "Turn off 2 rules?",
      );
    })();
    await expect(question).toBeVisible();
    const waiting = await question.innerText();
    expect(await sent(page, "fleetAlertPolicies")).toEqual([]);
    await release();
    await expect(question).toContainText("Closes 1 alert that is open now.");
    await expect(question).toContainText(
      'sends "cleared" to alert-lifecycle-webhook',
    );
    expect(waiting).toContain("Checking open alerts");
    expect(waiting).not.toContain("unavailable");
    await page.keyboard.press("Escape");
    expect(await sent(page, "fleetAlertPolicies")).toEqual([]);
  });
}

test("a failed alert read can be checked again without sending the rule change", async ({
  page,
}) => {
  await openConsole(page, "#/settings");
  await answerWith(page, events, {
    status: 503,
    body: { error: "fleet_alert_event_sync_unavailable" },
  });
  const question = await disable(page);
  await expect(question).toContainText("The full alert list is unavailable.");
  await expect(button(question, "Turn off rule")).toBeEnabled();
  await button(question, "Check again").focus();
  await page.keyboard.press("Enter");
  await expect(question).toContainText("Closes 1 alert that is open now.");
  await expect(question.getByRole("status")).toBeFocused();
  expect(await sent(page, "fleetAlertPolicies")).toEqual([]);
  await button(question, "Turn off rule").click();
  await expect(question).toBeHidden();
  expect(await sent(page, "fleetAlertPolicies")).toHaveLength(1);
});

test("a missing page of open alerts can be retried from the same review", async ({
  page,
}) => {
  await openConsole(page, "#/settings", { recordPagesSaturated: true });
  await answerWith(
    page,
    { method: "POST", path: /\/fleet-alerts\/search$/ },
    {
      status: 503,
      body: { error: "alerts_unavailable" },
    },
  );
  const question = await disable(page);
  await expect(question).toContainText("The full alert list is unavailable.");
  await expect(question).toContainText("Closes at least 1 alert");
  await button(question, "Check again").click();
  await expect(question).toContainText("Closes 1 alert that is open now.");
  await expect(button(question, "Check again")).toHaveCount(0);
  expect(await sent(page, "fleetAlertPolicies")).toEqual([]);
  expect(await sent(page, "alertPages")).toHaveLength(1);
});
