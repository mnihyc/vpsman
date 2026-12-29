import { expect, test } from "@playwright/test";
import {
  fillUnlockDialog,
  unlockPrivilegeFromTop,
} from "./support/consoleNavigation";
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
  await page
    .getByRole("button", { exact: true, name: "Update agents" })
    .click();
  await expect(page).toHaveURL(/#\/run$/);
  const form = page.getByRole("form", { name: "Run" });
  await expect(form).toContainText("Choose servers");
  await expect(form).toContainText("all at once");
  await page.goBack();

  test.skip(isMobile, "choosing servers does not depend on the width");
  for (const id of ["v-105", "v-106"]) {
    await list.getByLabel(`Select Agent builds row ${id}`).check();
  }
  await page
    .getByRole("toolbar", { name: "Selection" })
    .getByRole("button", { exact: true, name: "Update agents" })
    .click();
  await fillUnlockDialog(page);
  const review = page.getByRole("dialog", {
    name: "Update the agent on 2 servers?",
  });
  await expect(page).toHaveURL(/#\/automation\/agent-updates$/);
  await expect(review).toContainText("All at once");
  await expect(review).toContainText("sfo-edge-05");
  await expect(review).toContainText("sin-edge-06");
  expect(await submittedJobs(page)).toHaveLength(0);
  await review
    .getByRole("button", { name: "Update the agent on 2 servers" })
    .dblclick();
  await expect.poll(() => submittedJobs(page)).toHaveLength(1);
  expect((await submittedJobs(page))[0]).toMatchObject({
    command: "agent_update_check",
    max_timeout_secs: 300,
    operation: {
      activate: true,
      restart_agent: true,
      type: "agent_update_check",
    },
    rollout: null,
    selector_expression: "id:v-105 || id:v-106",
    target_client_ids: ["v-105", "v-106"],
  });
});

test("one selected server updates directly, even with a case variant in the fleet", async ({
  page,
}) => {
  const servers = [FLEET[0], { ...FLEET[1], id: "V-101" }];
  await openAt(page, "#/automation/agent-updates", {
    agentListOverride: servers as never,
  });
  await unlockPrivilegeFromTop(page);
  await page
    .getByLabel("Select Agent builds row v-101", { exact: true })
    .check();
  await page.getByRole("button", { name: "Update selected" }).click();
  const review = page.getByRole("dialog", {
    name: "Update the agent on 1 server?",
  });
  await expect(review).toContainText("ams-edge-01");
  await expect(review).not.toContainText("fra-edge-02");
  await expect(review).not.toContainText("In stages");
  await review
    .getByRole("button", { name: "Update the agent on 1 server" })
    .click();
  await expect.poll(() => submittedJobs(page)).toHaveLength(1);
  expect((await submittedJobs(page))[0]).toMatchObject({
    command: "agent_update_check",
    rollout: null,
    target_client_ids: ["v-101"],
  });
});

test("stages are optional and can be set up from a multi-server review", async ({
  page,
}) => {
  await openAt(page, "#/automation/agent-updates", {
    agentListOverride: FLEET as never,
  });
  await unlockPrivilegeFromTop(page);
  for (const id of ["v-105", "v-106"]) {
    await page.getByLabel(`Select Agent builds row ${id}`).check();
  }
  await page.getByRole("button", { name: "Update selected" }).click();
  await page.getByRole("button", { name: "Set up stages" }).click();
  await expect(page).toHaveURL(/#\/run$/);
  expect(await submittedJobs(page)).toHaveLength(0);
  const form = page.getByRole("form", { name: "Run" });
  await expect(form.getByLabel("First server", { exact: true })).toBeVisible();
  await form.getByRole("button", { name: "All at once" }).click();
  await expect(form.getByLabel("First server", { exact: true })).toHaveCount(0);
  await form.getByRole("button", { name: "In stages" }).click();
  await form.getByLabel("First server", { exact: true }).selectOption("v-106");
  await form.getByRole("button", { name: "Review run on 2 servers" }).click();
  const review = page.getByRole("dialog", {
    name: "Update the agent on 2 servers?",
  });
  await expect(review).toContainText(/sin-edge-06.*first, then waits for you/);
  await expect(review).not.toContainText("start now");
  await review
    .getByRole("button", { name: "Update the agent on 2 servers" })
    .click();
  await expect.poll(() => submittedJobs(page)).toHaveLength(1);
  expect((await submittedJobs(page))[0]).toMatchObject({
    target_client_ids: ["v-105", "v-106"],
    rollout: { canary_client_ids: ["v-106"], pause_after_canary: true },
  });
});

test("a single server can change its source without having to change the order", async ({
  page,
}) => {
  await openAt(page, "#/automation/agent-updates");
  await unlockPrivilegeFromTop(page);
  await page.getByLabel("Select Agent builds row agent-sfo-01").check();
  await page.getByRole("button", { name: "Update selected" }).click();
  const first = page.getByRole("dialog", {
    name: "Update the agent on 1 server?",
  });
  await expect(
    first.getByRole("button", { name: "Set up stages" }),
  ).toHaveCount(0);
  await first.getByRole("button", { name: "Update options" }).click();
  const form = page.getByRole("form", { name: "Run" });
  await expect(form).toContainText("all at once");
  const url = "https://updates.example.org/version.json";
  await form.getByLabel("Where to look").fill(url);
  await form.getByRole("button", { name: "Review run on 1 server" }).click();
  await expect(first).toContainText(url);
  await first
    .getByRole("button", { name: "Update the agent on 1 server" })
    .click();
  await expect.poll(() => submittedJobs(page)).toHaveLength(1);
  expect((await submittedJobs(page))[0]).toMatchObject({
    operation: { version_url: url, activate: true, restart_agent: true },
    target_client_ids: ["agent-sfo-01"],
    rollout: null,
  });
});

test("the shortcut never forces an unprivileged agent without an explicit choice", async ({
  page,
}) => {
  await openAt(page, "#/automation/agent-updates");
  await unlockPrivilegeFromTop(page);
  await page.getByLabel("Select Agent builds row agent-nyc-03").check();
  await page.getByRole("button", { name: "Update selected" }).click();
  const review = page.getByRole("dialog", {
    name: "Update the agent on 1 server?",
  });
  const confirm = review.getByRole("button", {
    name: "Update the agent on 1 server",
  });
  await expect(confirm).toBeDisabled();
  await review.getByRole("button", { name: "Try anyway" }).click();
  await expect(review.getByRole("button", { name: "Skip them" })).toBeVisible();
  await expect(confirm).toBeEnabled();
  expect(await submittedJobs(page)).toHaveLength(0);
  await confirm.click();
  await expect.poll(() => submittedJobs(page)).toHaveLength(1);
  expect((await submittedJobs(page))[0]).toMatchObject({
    target_client_ids: ["agent-nyc-03"],
    force_unprivileged: true,
    rollout: null,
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
