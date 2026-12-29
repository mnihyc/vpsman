import { expect, test } from "@playwright/test";
import { tunnelPlans } from "./support/consoleLayoutFixtures";
import {
  button,
  dialog,
  field,
  unlockWhenAsked,
} from "./support/networkHelpers";
import { answerWith, openAt } from "./support/runHelpers";

const lifecycle = "33333333-3333-4333-8333-333333333333";
const plan = tunnelPlans[0];
const active = {
  ...plan,
  plan: {
    ...plan.plan,
    runtime_control: {
      manager: "custom_adapter",
      left_adapter_template_id: lifecycle,
      right_adapter_template_id: "55555555-5555-4555-8555-555555555555",
    },
  },
};
const disabled = {
  ...active,
  id: "dddddddd-eeee-4fff-8000-222222222222",
  enabled: false,
  name: "standby",
};

test.beforeEach(async ({ page }) => {
  await openAt(page, "#/network/adapters", {
    adapterTunnelPlans: [active, disabled],
  });
  await page.getByRole("link", { name: "Tunnel lifecycle v1" }).first().click();
});
test("an adapter change waits for the affected end only and links its own job", async ({
  page,
}) => {
  const sheet = dialog(page, /^Tunnel lifecycle v1/);
  const usage = sheet.getByRole("list", { name: "What uses this adapter" });
  await expect(usage).toContainText("Tunnel restart");
  await expect(usage).toContainText("Off, stays off");
  await expect(usage).toContainText("Peer core-fra-02");
  await button(sheet, "Edit commands").click();
  const form = dialog(page, "Commands of Tunnel lifecycle v1");
  const start = field(form, "Start").first();
  await start.fill((await start.inputValue()) + "\n--change");
  await button(form, "Review changes").click();
  await unlockWhenAsked(page);
  const review = dialog(page, "Change the commands of Tunnel lifecycle v1?");
  await expect(review).toContainText("1 tunnel on 1 server");
  await expect(review).toContainText("Off, stays off");
  await review.getByText("Compare commands").click();
  await expect(review.getByRole("group", { name: "Changes" })).toContainText(
    "--change",
  );
  await button(review, "Save commands").click();
  const progress = sheet.getByRole("list", {
    name: "Adapter application by server",
  });
  await expect(progress).toContainText("Revision 1");
  await expect(progress).toContainText("edge-sfo-01");
  await expect(progress).not.toContainText("core-fra-02");
  const job = progress.getByRole("link", { name: "Open job" });
  const check = button(sheet, "Check application");
  await check.click();
  await expect(job).toHaveAttribute(
    "href",
    /98989898-9898-4989-8989-000000000001/,
  );
  await check.click();
  await expect(sheet).toContainText("Settings confirmed on 1 server");
  await expect(progress).toContainText("In sync");
  await expect(job).toHaveAttribute(
    "href",
    /98989898-9898-4989-8989-000000000001/,
  );
});
test("a concurrent edit prevents signing a comparison with an old command", async ({
  page,
}) => {
  await button(dialog(page, /^Tunnel lifecycle v1/), "Edit commands").click();
  const form = dialog(page, "Commands of Tunnel lifecycle v1");
  const start = field(form, "Start").first();
  await start.fill((await start.inputValue()) + "\n--draft");
  await answerWith(
    page,
    { method: "POST", path: /network-adapter-definitions\/[^/]+\/preview$/ },
    {
      status: 200,
      body: {
        current_updated_at: "2026-07-14T16:30:57Z",
        change_kind: "commands",
      },
    },
  );
  await button(form, "Review changes").click();
  await expect(form).toContainText("Someone edited the adapter");
  await expect(start).toHaveValue(/--draft/);
  await expect(button(page, "Save commands")).toHaveCount(0);
});
