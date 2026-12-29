import { expect, test } from "@playwright/test";
import { fillUnlockDialog } from "./support/consoleNavigation";
import { fleetOf } from "./support/jobFixtures";
import { pageProblems } from "./support/pageChecks";
import {
  answeredBodies,
  answerWith,
  openAt,
  submittedJobs,
} from "./support/runHelpers";

/** Four servers on the newest build, two behind, one that says nothing. */
const FLEET = fleetOf(7).map((server, index) => ({
  ...server,
  internal_build_number: index < 4 ? 18 : index < 6 ? 17 : null,
}));

test("updates the agents that are behind, and never all by itself", async ({
  isMobile,
  page,
}) => {
  await openAt(page, "#/automation/agent-updates", {
    agentListOverride: FLEET as never,
  });
  await expect(
    page.getByText(
      "4 of 7 servers run build 18, the newest here, 1 has not reported its build",
    ),
  ).toBeVisible();
  const list = page.getByRole("group", { name: "Agent builds data grid" });
  for (const group of [
    "Build 17",
    "Build 18, the newest here",
    "Build not reported",
  ]) {
    await expect(list.getByText(group, { exact: true })).toBeVisible();
  }

  // Without a selection the Run page asks for the servers.
  await page.getByRole("button", { exact: true, name: "Update agents" }).click();
  await expect(page).toHaveURL(/#\/run$/);
  const form = page.getByRole("form", { name: "Run" });
  await expect(form).toContainText("Choose servers");
  await expect(form).toContainText("in stages");
  await page.goBack();

  test.skip(isMobile, "choosing servers does not depend on the width");
  for (const id of ["v-105", "v-106"]) {
    await list.getByLabel(`Select Agent builds row ${id}`).check();
  }
  await page
    .getByRole("toolbar", { name: "Selection" })
    .getByRole("button", { exact: true, name: "Update agents" })
    .click();
  await expect(form).toContainText("in stages");
  await form.getByRole("button", { name: /^Review run on 2 servers/ }).click();
  await fillUnlockDialog(page);
  await page
    .getByRole("dialog", { name: /2 servers/ })
    .getByRole("button", { name: /2 servers/ })
    .last()
    .click();
  await expect.poll(() => submittedJobs(page)).toHaveLength(1);
  expect((await submittedJobs(page))[0]).toMatchObject({
    command: "agent_update_check",
    max_timeout_secs: 300,
    operation: {
      activate: true,
      restart_agent: true,
      type: "agent_update_check",
    },
    rollout: expect.anything(),
    selector_expression: "id:v-105 || id:v-106",
    target_client_ids: ["v-105", "v-106"],
  });
});

test("registers a build without installing it anywhere", async ({ page }) => {
  await openAt(page, "#/automation/agent-updates/releases");
  await expect(
    page.getByText("1 registered build. Servers may also install others"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Register build" }).click();
  const form = page.getByRole("dialog", { name: "Register a build" });
  const register = form.getByRole("button", { name: "Register build" });
  await register.click();
  await expect(form).toContainText("Has to start with https://");
  await expect(form.getByLabel("Version")).toBeFocused();
  expect(await pageProblems(page)).toEqual([]);

  await form.getByLabel("Version").fill("0.5.45");
  await form
    .getByLabel("Address of the file")
    .fill("https://example.org/vpsman-agent");
  await form.getByLabel("SHA-256 of the file").fill("AB".repeat(32));
  // A mistake in a closed section opens it, and fixing it does not close it.
  const more = form.locator("summary", { hasText: /^More/ });
  await more.click();
  const channel = form.getByLabel("Channel");
  await channel.fill("a/b");
  await more.click();
  await expect(channel).toBeHidden();
  await register.click();
  await expect(channel).toBeVisible();
  await expect(form).toContainText("No slashes");
  await channel.fill("beta");
  await expect(channel).toBeVisible();

  await answerWith(
    page,
    { method: "POST", path: /\/agent-update-releases$/ },
    {
      body: { error: "agent_update_release_exists", message: "Already there" },
      status: 409,
    },
  );
  await register.click();
  await expect(form.getByRole("alert")).toContainText(
    "The build was not registered",
  );
  await answerWith(
    page,
    { method: "POST", path: /\/agent-update-releases$/ },
    {
      body: {
        actor_id: null,
        artifact_sha256_hex: "ab".repeat(32),
        artifact_url_sha256_hex: "0".repeat(64),
        channel: "beta",
        created_at: new Date().toISOString(),
        id: "24242424-3434-4567-8abc-defdefdefdef",
        name: "vpsman-agent",
        notes: null,
        rollback_artifact_sha256_hex: null,
        rollback_artifact_url_sha256_hex: null,
        rollback_size_bytes: null,
        size_bytes: null,
        status: "published_external",
        version: "0.5.45",
      },
      status: 200,
    },
  );
  await register.click();
  await expect(form).toBeHidden();
  await expect(
    page.getByRole("group", { name: "Registered builds data grid" }),
  ).toContainText("vpsman-agent 0.5.45");
  const sent = await answeredBodies<Record<string, unknown>>(page);
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual({
    artifact_sha256_hex: "ab".repeat(32),
    artifact_url: "https://example.org/vpsman-agent",
    channel: "beta",
    confirmed: true,
    name: "vpsman-agent",
    notes: null,
    rollback_artifact_sha256_hex: null,
    rollback_artifact_url: null,
    rollback_size_bytes: null,
    size_bytes: null,
    version: "0.5.45",
  });
  expect(await submittedJobs(page)).toHaveLength(0);
});

test("a registered build leads to a run that names it", async ({ page }) => {
  await openAt(page, "#/automation/agent-updates/releases");
  await page
    .getByRole("group", { name: "Registered builds data grid" })
    .getByRole("link", { name: "vpsman-agent 0.1.0" })
    .click();
  const sheet = page.getByRole("dialog", { name: "vpsman-agent 0.1.0" });
  await expect(sheet).toContainText("Roll-back fileNone");
  await expect(sheet).not.toContainText("d".repeat(64));
  await sheet.getByText("Technical details").click();
  await expect(sheet).toContainText("d".repeat(64));

  await sheet.getByRole("button", { name: "Use on servers" }).click();
  await expect(
    page.getByRole("menuitem", { name: /Roll servers back from it/ }),
  ).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("menuitem", { name: /Switch servers to it/ }).click();
  await expect(page).toHaveURL(/#\/run$/);
  const form = page.getByRole("form", { name: "Run" });
  await expect(form.getByLabel(/SHA-256/)).toHaveValue("d".repeat(64));
  await expect(form).toContainText("Choose servers");
});
