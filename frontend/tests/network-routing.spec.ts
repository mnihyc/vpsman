import { expect, test } from "@playwright/test";
import { ospfUpdatePlans } from "./support/consoleLayoutFixtures";
import {
  GRE,
  button,
  dialog,
  expectRows,
  lastSent,
  row,
  unlockWhenAsked,
} from "./support/networkHelpers";
import { answerWith } from "./support/runHelpers";
import { expectSigned, openConsole, sent } from "./support/serverHelpers";

/** The OSPF cost of a tunnel: somebody approves one exact suggestion. */

type CostUpdate = { body: Record<string, unknown>; plan_id: string };

const [update] = ospfUpdatePlans;

test.beforeEach(({ isMobile }) => {
  test.skip(isMobile, "the same card and request on every width");
});

test("a measured test can be present without changing the configured routing bandwidth", async ({ page }) => {
  await openConsole(page, `#/network/tunnel/${GRE.id}`, {
    ospfUpdatePlansOverride: [{
      ...update,
      confidence: "latency_only",
      evidence: { ...update.evidence, effective_bandwidth_mbps: 100 },
    }],
  });
  const card = page.locator(".netRouting");
  await card.getByText("How it is worked out").click();
  await expect(card).toContainText("Pings and the configured bandwidth");
  await expect(card).toContainText(/10.1.*average, excluded from this cost/);
});

test("the suggestion that is shown is approved, whatever arrives meanwhile", async ({
  page,
}) => {
  await openConsole(page, "#/network/tunnels/routing", {
    ospfUpdatePlansOverride: [
      {
        ...update,
        left_recommended_ospf_cost: 110,
        maximum_cost_delta: 96,
        right_recommended_ospf_cost: 45,
      },
    ],
  });
  // The filter shows what waits for a decision, with both costs.
  await expectRows(page, "Tunnels", [GRE.id]);
  await expect(row(page, "Tunnels", GRE.id)).toContainText("suggested L110/R45");
  await row(page, "Tunnels", GRE.id).getByRole("link").first().click();

  await button(page, "Set cost to 110 and 45").click();
  await unlockWhenAsked(page);
  const review = dialog(page, "Set the routing cost of sfo-fra-gre?");
  await expect(review).toContainText("14 to 110");
  await expect(review).toContainText("14 to 45");
  await expect(review).toContainText("Your update command runs on both servers");
  await answerWith(
    page,
    { method: "GET", path: /ospf-update-plans$/, times: 100 },
    {
      body: [{ ...update, recommendation_id: "ospf-newer", status: "noop" }],
      status: 200,
    },
  );
  await button(review, "Set cost").click();
  await expect(review).toHaveCount(0);

  const request = await lastSent<CostUpdate>(page, "tunnelPlanOspfCostUpdates");
  expect(request).toMatchObject({
    body: {
      confirmed: true,
      left_adapter_definition_hash: update.left_adapter_definition_hash,
      left_current_ospf_cost: update.left_current_ospf_cost,
      left_desired_ospf_cost: 110,
      plan_revision: update.plan_revision,
      recommendation_id: update.recommendation_id,
      right_adapter_definition_hash: update.right_adapter_definition_hash,
      right_current_ospf_cost: update.right_current_ospf_cost,
      right_desired_ospf_cost: 45,
    },
    plan_id: GRE.id,
  });
  expectSigned(request.body);
});

test("a suggestion without recent tests can be approved, with a warning", async ({
  page,
}) => {
  await openConsole(page, `#/network/tunnel/${GRE.id}`, {
    ospfUpdatePlansOverride: [
      { ...update, status: "review_planned_baseline" },
    ],
  });
  await expect(page.locator(".netRouting")).toContainText(
    "There are no recent tests.",
  );
  await button(page, "Set cost to 20").click();
  await unlockWhenAsked(page);
  await expect(
    dialog(page, "Set the routing cost of sfo-fra-gre?"),
  ).toContainText("The suggestion uses the values planned for this tunnel.");
});

test("checking the current cost asks both servers and changes nothing", async ({
  page,
}) => {
  await openConsole(page, `#/network/tunnel/${GRE.id}`);
  await button(page, "Check now").click();
  await expect(page.locator(".netRouting")).toContainText("Updating");
  expect(await sent(page, "tunnelPlanOspfStatusChecks")).toEqual([
    { plan_id: GRE.id },
  ]);
  expect(await sent(page, "tunnelPlanOspfCostUpdates")).toEqual([]);
});
