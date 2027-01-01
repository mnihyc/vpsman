import { expect, test } from "@playwright/test";
import {
  fillUnlockDialog,
  rowBox,
  unlockPrivilegeFromTop,
} from "./support/consoleNavigation";
import { fleetOf } from "./support/jobFixtures";
import { pageProblems } from "./support/pageChecks";
import {
  answeredBodies,
  answerWith,
  goTo,
  openAt,
  submittedJobs,
} from "./support/runHelpers";

/** Four servers on the newest version, two behind, one that says nothing. */
const FLEET = fleetOf(7).map((server, index) => ({
  ...server,
  agent_version: index < 4 ? "0.6.0" : index < 6 ? "0.5.44" : null,
  internal_build_number: 1779,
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
      "4 of 7 servers run agent 0.6.0, the newest here, 1 has not reported its version",
    ),
  ).toBeVisible();
  const list = page.getByRole("group", { name: "Agent versions data grid" });
  for (const group of [
    "Version 0.5.44",
    "Version 0.6.0, the newest here",
    "Version not reported",
  ]) {
    await expect(list.getByText(group, { exact: true })).toBeVisible();
  }

  // A full fleet review and the form with every option are both one click away.
  await expect(
    page.getByRole("button", { name: "Update agents (7 matches)" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Update options" }).click();
  await expect(page).toHaveURL(/#\/run$/);
  const form = page.getByRole("form", { name: "Run" });
  await expect(form).toContainText("7 servers");
  await expect(
    form.getByRole("button", { name: "All at once" }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.goBack();

  test.skip(isMobile, "choosing servers does not depend on the width");
  for (const id of ["v-105", "v-106"]) {
    await rowBox(list, id).check();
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

test("a server page names its agent version and a newer one of the others", async ({
  page,
}) => {
  await openAt(page, "#/server/v-105", { agentListOverride: FLEET as never });
  const upkeep = page.getByRole("region", { name: "Backups and updates" });
  await expect(upkeep.getByRole("link", { name: "0.5.44" })).toBeVisible();
  await expect(upkeep).toContainText("others run 0.6.0");
});

test("all search matches go straight to review, including other pages", async ({
  page,
}) => {
  const fleet = fleetOf(42).map((server, index) => ({
    ...server,
    agent_version: index < 38 ? "0.5.44" : "0.6.0",
    internal_build_number: 1779,
  }));
  await openAt(page, "#/automation/agent-updates", {
    agentListOverride: fleet as never,
  });
  await unlockPrivilegeFromTop(page);
  const search = page.getByPlaceholder("Filter by server or version");
  await search.fill("unknown-does-not-exist");
  await expect(
    page.getByRole("button", { name: "Update agents (0 matches)" }),
  ).toBeDisabled();
  await search.fill("0.5.44");
  await page
    .getByRole("button", { name: "Update agents (38 matches)" })
    .click();
  const review = page.getByRole("dialog", {
    name: "Update the agent on 36 servers?",
  });
  await expect(review).toContainText("All at once");
  await expect(review).toContainText("suspended, left out");
  await expect(review).toContainText("never connected, left out");
  await expect(review).toContainText("offline, so the job waits");
  expect(await submittedJobs(page)).toHaveLength(0);
  await review
    .getByRole("button", { name: "Update the agent on 36 servers" })
    .click();
  await expect.poll(() => submittedJobs(page)).toHaveLength(1);
  const [job] = await submittedJobs(page);
  expect(job.target_client_ids).toEqual(
    fleet
      .slice(0, 38)
      .filter(({ status }) => status !== "suspended" && status !== "never")
      .map(({ id }) => id)
      .sort(),
  );
  expect(job.rollout).toBeNull();
});

test("recent updates and the update options follow the selection before the search", async ({
  isMobile,
  page,
}) => {
  await openAt(page, "#/automation/agent-updates", {
    agentListOverride: FLEET as never,
  });
  await answerWith(
    page,
    // Beside the list they are read at once, and again for the selection.
    { method: "POST", path: /jobs\/search$/, times: 9 },
    { status: 200, body: { rows: [] } },
  );
  await rowBox(page, "v-105").check();
  // They stand beside the list where there is room, and one click away else.
  const name = "Recent updates on 1 server";
  if (isMobile) {
    await page.getByRole("button", { name: "Recent updates" }).click();
  }
  const recent = page.getByRole(isMobile ? "dialog" : "region", { name });
  await expect(recent).toContainText("No updates on these servers yet.");
  await expect
    .poll(async () => (await answeredBodies(page)).at(-1))
    .toMatchObject({ target_client_ids: ["v-105"] });
  if (isMobile) await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Update options" }).click();
  const form = page.getByRole("form", { name: "Run" });
  await expect(form).toContainText("sfo-edge-05");
  await expect(form).not.toContainText("sin-edge-06");
  await form.getByRole("button", { name: "Use server settings" }).click();
  await expect(form.getByLabel("Where to look")).toHaveValue("");
  await form.getByRole("button", { name: "Review run on 1 server" }).click();
  await fillUnlockDialog(page);
  const review = page.getByRole("dialog", {
    name: "Update the agent on 1 server?",
  });
  await expect(review).toContainText("The address set on each server");
  await review
    .getByRole("button", { name: "Update the agent on 1 server" })
    .click();
  await expect.poll(() => submittedJobs(page)).toHaveLength(1);
  const [job] = await submittedJobs(page);
  expect(job.operation).toEqual({
    type: "agent_update_check",
    activate: true,
    restart_agent: true,
  });
  expect(job.target_client_ids).toEqual(["v-105"]);
});

test("one selected server updates directly, even with a case variant in the fleet", async ({
  page,
}) => {
  const servers = [FLEET[0], { ...FLEET[1], id: "V-101" }];
  await openAt(page, "#/automation/agent-updates", {
    agentListOverride: servers as never,
  });
  await unlockPrivilegeFromTop(page);
  await rowBox(page, "v-101").check();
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
    await rowBox(page, id).check();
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
  await rowBox(page, "agent-sfo-01").check();
  await page.getByRole("button", { name: "Update selected" }).click();
  const first = page.getByRole("dialog", {
    name: "Update the agent on 1 server?",
  });
  await expect(
    first.getByRole("button", { name: "Set up stages" }),
  ).toHaveCount(0);
  await first.getByRole("button", { name: "Update options" }).click();
  const form = page.getByRole("form", { name: "Run" });
  await expect(
    form.getByRole("button", { name: "All at once" }),
  ).toHaveAttribute("aria-pressed", "true");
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
  await rowBox(page, "agent-nyc-03").check();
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
  // Every field is there without opening anything.
  await expect(form.getByRole("group")).toHaveCount(0);
  await expect(form.getByLabel("Address", { exact: true })).toBeVisible();
  const channel = form.getByLabel("Channel");
  await channel.fill("a/b");
  await register.click();
  await expect(form).toContainText("No slashes");
  await channel.fill("beta");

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

test("download from the registry carries the file hash but no address or earlier draft", async ({
  page,
}) => {
  await openAt(page, "#/automation/agent-updates/releases");
  await page.getByRole("link", { name: "vpsman-agent 0.1.0" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Download to servers" })
    .click();
  const form = page.getByRole("form", { name: "Run" });
  await expect(form.getByLabel("Download from")).toHaveValue("");
  await expect(form.getByLabel("SHA-256")).toHaveValue("d".repeat(64));
  await expect(form).toContainText("Choose servers");
  expect(await submittedJobs(page)).toEqual([]);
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

  await expect(
    sheet.getByRole("button", { name: "Roll back" }),
  ).toHaveAttribute("aria-disabled", "true");
  await sheet.getByRole("button", { name: "Switch servers" }).click();
  await expect(page).toHaveURL(/#\/run$/);
  const form = page.getByRole("form", { name: "Run" });
  await expect(form.getByLabel(/SHA-256/)).toHaveValue("d".repeat(64));
  await expect(form).toContainText("Choose servers");
});

test("older agents are one filter away, with what happened lately beside them", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the two columns are a desktop layout");
  await page.setViewportSize({ width: 1440, height: 900 });
  await openAt(page, "#/automation/agent-updates", {
    agentListOverride: FLEET as never,
  });
  await expect(
    page.getByRole("region", { name: "Recent updates" }),
  ).toBeVisible();
  const only = page.getByLabel("Only", { exact: true });
  await expect(only.locator("option")).toHaveText([
    "All servers (7)",
    "Older versions (2)",
    "Version not reported (1)",
    /^Cannot update itself \(\d\)$/,
  ]);
  await only.selectOption("older");
  const list = page.getByRole("group", { name: "Agent versions data grid" });
  await expect(list.locator("[data-row-id]")).toHaveCount(2);
  await expect(
    page.getByRole("button", { name: "Update agents (2 matches)" }),
  ).toBeVisible();
  // The builds are another list; coming back finds this one as it was.
  await goTo(page, "#/automation/agent-updates/releases");
  await expect(
    page.getByRole("group", { name: "Registered builds data grid" }),
  ).toContainText("d".repeat(64));
  await goTo(page, "#/automation/agent-updates");
  await expect(only).toHaveValue("older");
  await expect(list.locator("[data-row-id]")).toHaveCount(2);

  await list
    .locator('[data-row-id="v-105"]')
    .getByRole("button", { name: /^Update agent: / })
    .click();
  await fillUnlockDialog(page);
  await expect(
    page.getByRole("dialog", { name: "Update the agent on 1 server?" }),
  ).toContainText("sfo-edge-05");
});

const UPDATE_JOB = "24242424-aaaa-4bbb-8ccc-dddddddddddd";
const updateDigest = "ab".repeat(32);
const receipt = (activated: boolean) => {
  const id = "agent-sfo-01";
  const now = new Date().toISOString();
  const events = [
    {
      type: "agent_update_check",
      status: "staging",
      current_version: "0.5.44",
      candidate_version: "0.6.0",
      asset: "vpsman-agent-linux-x86_64-musl",
      version_url: "https://updates.example/version.json",
    },
    {
      type: "agent_update",
      status: "staged",
      size_bytes: 14336000,
      staged_path: "/opt/vpsman-agent.next",
      sha256_hex: updateDigest,
    },
    ...(activated
      ? [
          {
            type: "agent_update_activation",
            status: "activated_pending_restart",
            restart: "self_restart_requested",
          },
          {
            type: "agent_update_activation_heartbeat",
            status: "completed",
            code: "agent_update_restart_heartbeat_verified",
            artifact_sha256_hex: updateDigest,
            staged_sha256_hex: updateDigest,
          },
        ]
      : []),
  ];
  return {
    jobsOverride: [
      {
        id: UPDATE_JOB,
        actor_id: null,
        privileged: true,
        source_schedule_id: null,
        command_type: "agent_update_check",
        payload_hash: "1".repeat(64),
        target_count: 1,
        created_at: now,
        completed_at: now,
        max_timeout_secs: 300,
        status: "completed" as const,
      },
    ],
    jobRequestsOverride: {
      [UPDATE_JOB]: {
        operation: {
          type: "agent_update_check",
          activate: activated,
          restart_agent: activated,
        },
      },
    },
    jobTargetsOverride: {
      [UPDATE_JOB]: [
        {
          status: "completed" as const,
          client_id: id,
          job_id: UPDATE_JOB,
          display_name: id,
          started_at: now,
          completed_at: now,
          exit_code: 0,
          message: activated
            ? "agent update activation heartbeat verified after restart"
            : "agent_update: staged",
        },
      ],
    },
    jobOutputsOverride: {
      [UPDATE_JOB]: events.map((event, seq) => ({
        client_id: id,
        job_id: UPDATE_JOB,
        seq,
        stream: "status",
        data_base64: btoa(JSON.stringify(event)),
        done: seq === events.length - 1,
        exit_code: seq === events.length - 1 ? 0 : null,
      })),
    },
  };
};

test("a verified restart reports the installed identity and keeps the separate steps readable", async ({
  page,
}) => {
  await openAt(page, `#/job/${UPDATE_JOB}`, receipt(true));
  await expect(
    page.getByRole("heading", { name: /Update and restart agent/ }),
  ).toBeVisible();
  const result = page.locator(".jobResult");
  await expect(result).toContainText("Restarted with the verified build");
  await expect(result).toContainText("0.5.44");
  await expect(result).toContainText("0.6.0");
  await expect(result).toContainText("Verified SHA-256");
  await expect(result).toContainText(updateDigest);
  await expect(
    result.getByRole("button", { name: /Switch this server/ }),
  ).toHaveCount(0);
  await result.getByText("All values").click();
  await expect(result).toContainText("/opt/vpsman-agent.next");
  await expect(result.locator(".jobData table")).toHaveCount(0);
  expect(await pageProblems(page)).toEqual([]);
});

test("a downloaded build is pinned to the original server and file for activation", async ({
  page,
}) => {
  await openAt(page, `#/job/${UPDATE_JOB}`, receipt(false));
  const result = page.locator(".jobResult");
  await expect(result).toContainText("Downloaded, ready to switch");
  await result.getByRole("button", { name: /Switch this server/ }).click();
  await expect(page).toHaveURL(/#\/run$/);
  const form = page.getByRole("form", { name: "Run" });
  await expect(form.getByLabel("SHA-256")).toHaveValue(updateDigest);
  await expect(form).toContainText("edge-sfo-01");
  await expect(form).not.toContainText("core-fra-02");
  expect(await submittedJobs(page)).toEqual([]);
});

test("the filter keeps its suggestions in the page for keyboard and touch", async ({
  page,
}) => {
  await openAt(page, "#/automation/agent-updates");
  const main = page.getByRole("main");
  const input = main.getByPlaceholder("Filter by server or version");
  await input.fill("country:");
  const suggestions = main.getByRole("listbox", {
    name: "Search servers suggestions",
  });
  await expect(suggestions).toBeVisible();
  await expect(suggestions).toHaveAttribute(
    "id",
    (await input.getAttribute("aria-controls"))!,
  );
  await input.press("ArrowDown");
  await expect(suggestions.getByRole("option").nth(1)).toHaveAttribute(
    "id",
    (await input.getAttribute("aria-activedescendant"))!,
  );
  await input.press("ArrowUp");
  const option = suggestions.getByRole("option").first();
  await expect(option).toBeInViewport({ ratio: 0.99 });
  await expect(option).toHaveText("country:US");
  await option.click();
  await expect(suggestions).toBeHidden();
  await expect(
    main.getByRole("button", { name: "Update agents (2 matches)" }),
  ).toBeVisible();
});
