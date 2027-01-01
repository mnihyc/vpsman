import { expect, test, type Page } from "@playwright/test";
import {
  confirmAndUnlock,
  setAddress,
  openChangeFor,
  sent,
} from "./support/configActions";
import { answerWith } from "./support/runHelpers";
import { pageProblems } from "./support/pageChecks";
import { expectSigned } from "./support/serverHelpers";
import type { RuntimeRetryRequest, RuntimeRetryScope } from "../src/types";

const FRA = "agent-fra-02";
const BOTH = "id:agent-sfo-01 || id:" + FRA;
async function save(
  page: Page,
  scope: RuntimeRetryScope,
  operatorScopesOverride?: string[],
) {
  await openChangeFor(page, BOTH, "", {
    operatorScopesOverride,
    failNextApplication: { [FRA]: scope },
  });
  await page
    .getByRole("button", { name: "Send metrics every", exact: true })
    .click();
  await page.getByLabel("Send metrics every", { exact: true }).fill("30");
  await page
    .getByRole("button", { name: "Review change for 2 servers" })
    .click();
  const review = page.getByRole("dialog", {
    name: "Change the settings of 2 servers?",
  });
  await confirmAndUnlock(page, review, "Change 2 servers");
  await expect(
    page.getByRole("heading", { name: "Settings saved" }),
  ).toBeVisible();
  await expect(
    page.getByText("Could not be applied", { exact: true }).first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "Check application" }).click();
  await expect(
    page.getByText("In sync", { exact: true }).first(),
  ).toBeVisible();
}
test("a partial change keeps the successful server and retries just its failed peer", async ({
  page,
}) => {
  await save(page, "tunnels");
  expect(await pageProblems(page)).toEqual([]);
  const action = page.getByRole("button", { name: "Retry failed (1)" });
  await action.click();
  const review = page.getByRole("dialog", {
    name: /Retry failed settings on core-fra-02/,
  });
  await expect(review).not.toContainText("edge-sfo-01");
  await expect(review).toContainText("Reapply configured tunnels");
  await expect(review).toContainText("Connections may be interrupted");
  expect(await pageProblems(page)).toEqual([]);
  await review.getByRole("button", { name: "Retry failed" }).click();
  await expect(review).toHaveCount(0);
  await expect(action).toHaveCount(0);
  await page.getByRole("button", { name: "Check application" }).click();
  await expect(page.getByText(/2 servers run the new settings/)).toBeVisible();
  const retries = await sent<RuntimeRetryRequest>(page, "runtimeConfigRetries");
  expect(retries).toHaveLength(1);
  expect(retries[0]).toMatchObject({
    confirmed: true,
    targets: [
      {
        client_id: FRA,
        revision: expect.any(String),
        failed_job_id: expect.stringMatching(/^98989898-/),
        scope: "tunnels",
      },
    ],
  });
  expectSigned(retries[0]);
  expect(
    (await sent(page, "runtimeConfigPatches")).filter((item) =>
      item.pathname.endsWith("/apply"),
    ),
  ).toHaveLength(1);
  await page.getByRole("link", { name: "Open job" }).first().click();
  await expect(page).toHaveURL(/#\/job\/98989898-/);
  await page.goBack();
  await expect(
    page.getByRole("heading", { name: "Settings saved" }),
  ).toBeVisible();
  await expect(page.getByText(/2 servers run the new settings/)).toBeVisible();
  expect(await sent(page, "runtimeConfigRetries")).toHaveLength(1);
});
test("an older review cannot retry a newer job and keeps the failed result", async ({
  page,
}) => {
  await save(page, "settings");
  await page.getByRole("button", { name: "Retry failed (1)" }).click();
  const review = page.getByRole("dialog", { name: /Retry failed settings/ });
  await expect(review).toContainText("Apply saved settings");
  await expect(review).not.toContainText("Connections may be interrupted");
  await answerWith(
    page,
    { method: "POST", path: /runtime-config\/retry$/ },
    { status: 409, body: { error: "runtime_config_retry_stale" } },
  );
  await review.getByRole("button", { name: "Retry failed" }).click();
  await expect(review).toContainText("The failed job or its settings changed");
  await review.getByRole("button", { name: "Cancel" }).click();
  await expect(
    page.getByRole("button", { name: "Retry failed (1)" }),
  ).toBeVisible();
  expect(await sent(page, "runtimeConfigRetries")).toHaveLength(0);
});
test("the server can recover directly even with no explicit preset", async ({
  page,
}) => {
  await save(page, "settings");
  await setAddress(page, "#/config/server/" + FRA);
  await page.getByRole("button", { name: "Retry failed", exact: true }).click();
  const review = page.getByRole("dialog", { name: /Retry failed settings/ });
  await expect(review).toContainText("Apply saved settings");
  await review.getByRole("button", { name: "Retry failed" }).click();
  await expect(review).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Retry failed", exact: true }),
  ).toHaveCount(0);
  expect(await sent(page, "runtimeConfigRetries")).toHaveLength(1);
  expect(
    (await sent(page, "runtimeConfigPatches")).filter((item) =>
      item.pathname.endsWith("/apply"),
    ),
  ).toHaveLength(1);
});

test("a settings editor with no job or network access sees the failure without a dead link", async ({
  page,
}) => {
  await save(page, "forwarding", ["fleet:read", "config:read", "config:write"]);
  await expect(page.getByRole("link", { name: "Open job" })).toHaveCount(0);
  const action = page.getByRole("button", { name: "Retry failed (1)" });
  await expect(action).toHaveAttribute("aria-disabled", "true");
  expect(await sent(page, "runtimeConfigRetries")).toHaveLength(0);
});

test("overview selection skips the confirmed host", async ({
  page,
  isMobile,
}) => {
  test.skip(
    isMobile,
    "the desktop selection uses the same retry action as the cards",
  );
  await save(page, "settings");
  await setAddress(page, "#/config");
  for (const name of ["edge-sfo-01", "core-fra-02"]) {
    await page
      .getByRole("row", { name: new RegExp(name) })
      .getByRole("checkbox")
      .check();
  }
  await page
    .getByRole("toolbar", { name: "Selection" })
    .getByRole("button", { name: "Retry failed" })
    .click();
  const review = page.getByRole("dialog", { name: /Retry failed settings/ });
  await expect(review).toContainText("core-fra-02");
  await expect(review).not.toContainText("edge-sfo-01");
  await review.getByRole("button", { name: "Retry failed" }).click();
  await expect(review).toHaveCount(0);
  const [request] = await sent<RuntimeRetryRequest>(
    page,
    "runtimeConfigRetries",
  );
  expect(request.targets.map((target) => target.client_id)).toEqual([FRA]);
});

test("a saved selection can deliberately move to the current fleet filter", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "the sidebar opens in a sheet on phones");
  await openChangeFor(page, BOTH);
  await page.getByRole("button", { name: /^Showing All servers/ }).click();
  const scope = page.getByRole("dialog", { name: "Choose servers to show" });
  await scope.getByRole("combobox", { name: "Servers to show" }).fill("sfo");
  await page.getByRole("button", { name: /^Showing sfo,/ }).click();
  await expect(
    page.getByText("1 server outside the current fleet filter."),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Use 1 server in the fleet filter" })
    .click();
  const where = page.getByRole("region", { name: "Where to change it" });
  await expect(where).toContainText("edge-sfo-01");
  await expect(where).not.toContainText("core-fra-02");
  await expect(
    page.getByRole("button", { name: "Review change for 1 server" }),
  ).toBeVisible();
});
