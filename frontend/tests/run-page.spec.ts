import { expect, test } from "@playwright/test";
import {
  fillUnlockDialog,
  unlockPrivilegeFromTop,
  waitForConsoleShell,
} from "./support/consoleNavigation";
import { fleetOf } from "./support/jobFixtures";
import { fleetSnapshotEvent, sendEvent } from "./support/serverHelpers";
import type { AgentView } from "../src/types";
import {
  answeredBodies,
  answerWith,
  chooseServers,
  goTo,
  openAt,
  openReview,
  requestCount,
  runButton,
  submittedJobs,
  type SubmittedJob,
} from "./support/runHelpers";

const JOB_ID = "11111111-2222-4333-8444-555555555555";

test("a touch user can see both the saved library and the first command line on opening Run", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "touch layout");
  await page.setViewportSize({ width: 568, height: 320 });
  await openAt(page, "#/run");
  await expect(
    page.getByRole("link", { name: "Saved commands" }),
  ).toBeInViewport({ ratio: 1 });
  const field = page.getByLabel("Command", { exact: true });
  await expect(field).not.toBeFocused();
  await expect
    .poll(() =>
      field.evaluate((input) => {
        const bar = document.querySelector(".runBar")!;
        return (
          input.getBoundingClientRect().bottom <=
          bar.getBoundingClientRect().top
        );
      }),
    )
    .toBe(true);
});

test("the reviewed and submitted default fits the installation", async ({ page }) => {
  await openAt(page, "#/run");
  await unlockPrivilegeFromTop(page);
  const [server] = fleetOf(1);
  await answerWith(page, { method: "POST", path: /\/bulk\/resolve$/, times: 3 }, {
    status: 200, body: {targets:[server], target_count:1, max_job_timeout_secs:120},
  });
  await page.getByLabel("Command", {exact:true}).fill("uptime");
  await chooseServers(page, "id:" + server.id);
  await expect(runButton(page)).toHaveText("Review run on 1 server");
  await runButton(page).click();
  const review = page.getByRole("dialog",{name:"Run on 1 server?"});
  await expect(review).toContainText("2 min");
  await review.getByRole("button",{name:"Run on 1 server"}).click();
  await expect(page).toHaveURL(new RegExp(`#/job/${JOB_ID}$`));
  expect((await submittedJobs(page))[0].max_timeout_secs).toBe(120);
});

test.describe("Run", () => {
  test.beforeEach(({ isMobile }) => {
    test.skip(isMobile, "the rules of a run do not depend on the width");
  });

  test("what was reviewed is signed and sent, and Back returns to the form", async ({
    page,
  }) => {
    await openAt(page, "#/run");
    const command = page.getByLabel("Command", { exact: true });
    await command.fill("/usr/bin/uptime");
    await chooseServers(page, "id:agent-sfo-01");
    await expect(runButton(page)).toHaveText("Review run on 1 server");

    // Locked is no reason to stop: unlocking leads on to the review.
    await runButton(page).click();
    await fillUnlockDialog(page);
    const review = page.getByRole("dialog", { name: "Run on 1 server?" });
    await expect(review).toContainText("/usr/bin/uptime");
    await expect(review).toContainText("edge-sfo-01");
    expect(await submittedJobs(page)).toHaveLength(0);
    await review.getByRole("button", { name: "Run on 1 server" }).click();

    await expect(page).toHaveURL(new RegExp(`#/job/${JOB_ID}$`));
    await expect(
      page.getByRole("heading", { level: 1, name: /uptime/ }),
    ).toBeVisible();
    const [job] = await submittedJobs(page);
    expect(job).toMatchObject({
      argv: ["/usr/bin/uptime"],
      command: "shell_argv",
      confirmed: true,
      destructive: true,
      operation: { argv: ["/usr/bin/uptime"], pty: false, type: "shell" },
      privileged: true,
      selector_expression: "id:agent-sfo-01",
      target_client_ids: ["agent-sfo-01"],
    });
    expect(job.max_timeout_secs).toBe(3600);
    expect(job.privilege_assertion.assertion_hex).toMatch(/^[0-9a-f]+$/);
    expect(JSON.stringify(job)).not.toContain("local-super-password");

    await page.goBack();
    await expect(command).toHaveValue("/usr/bin/uptime");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const kept = await page.evaluate(() => JSON.stringify(window.history.state));
    expect(kept).not.toContain("/usr/bin/uptime");
    expect(kept).not.toContain("local-super-password");

    await page.goForward();
    await expect(page).toHaveURL(new RegExp(`#/job/${JOB_ID}$`));
    // A reload forgets drafts on purpose: they can hold secrets.
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForConsoleShell(page);
    await page.goBack();
    await expect(command).toHaveValue("");
  });

  test("an edit while the review is prepared ends it", async ({ page }) => {
    await openAt(page, "#/run", { bulkResolveDelayMs: 400 });
    await unlockPrivilegeFromTop(page);
    const command = page.getByLabel("Command", { exact: true });
    await command.fill("/usr/bin/uptime");
    await chooseServers(page, "id:agent-sfo-01");
    await expect(runButton(page)).toHaveText("Review run on 1 server");

    await runButton(page).click();
    await expect(runButton(page)).toHaveAttribute("aria-busy", "true");
    await command.fill("/usr/bin/id");
    await expect(runButton(page)).not.toHaveAttribute("aria-busy", "true");
    // Longer than the answer needed that belongs to the old command.
    await page.waitForTimeout(700);
    await expect(page.getByRole("dialog")).toHaveCount(0);

    const review = await openReview(page, /^Run on 1 server\?$/);
    await review.getByRole("button", { name: "Run on 1 server" }).click();
    await expect(page).toHaveURL(/#\/job\//);
    expect(await submittedJobs(page)).toEqual([
      expect.objectContaining({
        argv: ["/usr/bin/id"],
        operation: { argv: ["/usr/bin/id"], pty: false, type: "shell" },
      }),
    ]);
  });

  test("a live tag change rechecks the matching servers even when fleet size is unchanged", async ({
    page,
  }) => {
    await openAt(page, "#/run");
    await page.getByLabel("Command", { exact: true }).fill("uptime");
    await chooseServers(page, "tag:country:US");
    const path = /\/bulk\/resolve$/;
    await expect.poll(() => requestCount(page, "POST", path)).toBeGreaterThan(0);
    const picker = page.getByRole("button", { name: "Servers", exact: true });
    await expect(picker).toContainText("2 servers");
    const snapshot = await fleetSnapshotEvent(page);
    const servers = (snapshot.agents as AgentView[]).map((agent) => ({
      ...agent,
      tags: agent.id === "agent-nyc-03" ? [] : agent.tags,
    }));
    const remaining = servers.filter((agent) =>
      agent.tags.includes("country:US"),
    );
    await answerWith(
      page,
      { method: "POST", path, times: 2 },
      { status: 200, body: { targets: remaining, target_count: 1 } },
    );
    await sendEvent(page, { ...snapshot, agents: servers });
    await expect
      .poll(() => answeredBodies(page))
      .toContainEqual({ selector_expression: "tag:country:US" });
    await expect(picker).toContainText("1 server");
    await expect(runButton(page)).toHaveText("Review run on 1 server");
    await runButton(page).click();
    await fillUnlockDialog(page);
    const review = page.getByRole("dialog", { name: "Run on 1 server?" });
    await expect(review).toContainText("edge-sfo-01");
    await expect(review).not.toContainText("backup-nyc-03");
  });

  test("the control plane says which servers match, not the list on screen", async ({
    page,
  }) => {
    await openAt(page, "#/run", { agentListOverride: [] });
    await unlockPrivilegeFromTop(page);
    await answerWith(
      page,
      { method: "POST", path: /^\/api\/v1\/bulk\/resolve$/, times: 9 },
      {
        body: {
          target_count: 1,
          targets: [
            {
              capabilities: {
                can_apply_process_limits: true,
                can_attempt_privileged_ops: true,
                can_manage_runtime_tunnels: true,
                effective_uid: 0,
                privilege_mode: "root",
                unprivileged_hint: null,
              },
              display_name: "edge-sfo-01",
              id: "agent-sfo-01",
              last_ip: "198.51.100.10",
              registration_ip: "198.51.100.9",
              status: "online",
              tags: [],
            },
          ],
        },
        status: 200,
      },
    );
    await page.getByLabel("Command", { exact: true }).fill("/usr/bin/uptime");
    await chooseServers(page, "id:agent-sfo-01");
    const review = await openReview(page, /^Run on 1 server\?$/);
    await expect(review).toContainText("edge-sfo-01");
    await review.getByRole("button", { name: "Run on 1 server" }).click();
    await expect(page).toHaveURL(/#\/job\//);
    expect((await submittedJobs(page))[0]).toMatchObject({
      selector_expression: "id:agent-sfo-01",
      target_client_ids: ["agent-sfo-01"],
    });
  });

  test("an outage is not blamed on the expression", async ({ page }) => {
    await openAt(page, "#/run", { bulkResolveFailure: true });
    await chooseServers(page, "id:agent-sfo-01");
    const where = page.getByRole("region", { name: "Where to run it" });
    await expect(where).toContainText("Target inventory could not be read");
    await expect(where.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(
      where.getByRole("button", { exact: true, name: "Servers" }),
    ).not.toHaveAttribute("aria-invalid", "true");

    // A mistake is one, and is said at the field.
    await where.getByRole("button", { exact: true, name: "Servers" }).click();
    await page.getByRole("button", { name: "Use an expression" }).click();
    await page.getByLabel("Server expression").fill("id:agent-sfo-01 &&");
    await expect(
      page.getByRole("button", { exact: true, name: "Servers" }),
    ).toContainText("Expression has a mistake");
  });

  test("a refused run is prepared again, an unanswered one is sent again", async ({
    page,
  }) => {
    await openAt(page, "#/run");
    await unlockPrivilegeFromTop(page);
    await page.getByLabel("Command", { exact: true }).fill("reboot");
    await chooseServers(page, "id:agent-sfo-01");
    const review = await openReview(page, /^Run on 1 server\?$/);
    const run = { method: "POST", path: /^\/api\/v1\/jobs$/ };

    // Refused: this id is used up, so checking again makes a new job.
    await answerWith(page, run, {
      body: {
        error: "fixed_target_unavailable",
        message: "One of the servers can no longer be reached.",
        status: 409,
      },
      status: 409,
    });
    await review.getByRole("button", { name: "Run on 1 server" }).click();
    await expect(review).toContainText("can no longer be reached");
    await review.getByRole("button", { name: "Check again" }).click();
    await expect(
      review.getByRole("button", { name: "Run on 1 server" }),
    ).toBeVisible();

    // Unanswered, however patiently: it may have started, so the same job is
    // sent once more on request.
    await answerWith(page, { ...run, times: 3 }, "no connection");
    await review.getByRole("button", { name: "Run on 1 server" }).click();
    await expect(review).toContainText("cannot start twice");
    await review.getByRole("button", { name: "Try again" }).click();
    await expect(page).toHaveURL(/#\/job\//);

    const [refused, ...unanswered] = await answeredBodies<SubmittedJob>(page);
    const [accepted] = await submittedJobs(page);
    expect(accepted.job_id).not.toBe(refused.job_id);
    // One job under one id, but the control plane takes each signature once.
    const unsigned = (job: SubmittedJob) => ({
      ...job,
      privilege_assertion: null,
    });
    expect(unanswered.map(unsigned)).toEqual(
      Array.from({ length: 3 }, () => unsigned(accepted)),
    );
    const signatures = [...unanswered, accepted].map(
      (job) => job.privilege_assertion.assertion_hex,
    );
    expect(new Set(signatures).size).toBe(4);
  });

  test("one bad moment of the control plane is not worth a question", async ({
    page,
  }) => {
    await openAt(page, "#/run");
    await unlockPrivilegeFromTop(page);
    await page.getByLabel("Command", { exact: true }).fill("reboot");
    await chooseServers(page, "id:agent-sfo-01");
    const review = await openReview(page, /^Run on 1 server\?$/);
    await answerWith(
      page,
      { method: "POST", path: /^\/api\/v1\/jobs$/ },
      { body: { error: "job_recording_failed", status: 500 }, status: 500 },
    );
    await review.getByRole("button", { name: "Run on 1 server" }).click();
    await expect(page).toHaveURL(/#\/job\//);
    const [failed] = await answeredBodies<SubmittedJob>(page);
    const [accepted] = await submittedJobs(page);
    expect(accepted.job_id).toBe(failed.job_id);
    expect(accepted.privilege_assertion).not.toEqual(failed.privilege_assertion);
  });

  test("a review that is older than its signature is checked again", async ({
    page,
  }) => {
    await page.clock.install({ time: new Date("2026-06-18T00:00:00Z") });
    await openAt(page, "#/run");
    await unlockPrivilegeFromTop(page);
    await page.getByLabel("Command", { exact: true }).fill("reboot");
    await chooseServers(page, "id:agent-sfo-01");
    const review = await openReview(page, /^Run on 1 server\?$/);
    await page.clock.fastForward(301_000);
    await expect(
      review.getByRole("button", { name: "Check again" }),
    ).toBeVisible();
    expect(await submittedJobs(page)).toHaveLength(0);
    await review.getByRole("button", { name: "Check again" }).click();
    await review.getByRole("button", { name: "Run on 1 server" }).click();
    await expect(page).toHaveURL(/#\/job\//);
    expect(await submittedJobs(page)).toHaveLength(1);
  });

  test("what only reads starts at once", async ({ page }) => {
    await openAt(page, "#/run");
    await unlockPrivilegeFromTop(page);
    await page.getByRole("button", { name: "Processes", exact: true }).click();
    await chooseServers(page, "id:agent-sfo-01");
    await expect(runButton(page)).toHaveText("Run on 1 server");
    await runButton(page).click();
    await expect(page).toHaveURL(/#\/job\//);
    expect(await submittedJobs(page)).toEqual([
      expect.objectContaining({
        command: "process_list",
        confirmed: false,
        destructive: false,
        operation: { limit: 50, type: "process_list" },
      }),
    ]);
  });

  test("starting a job reads the job and nothing else again", async ({
    page,
  }) => {
    await openAt(page, "#/run");
    await unlockPrivilegeFromTop(page);
    await page.getByLabel("Command", { exact: true }).fill("uptime");
    await chooseServers(page, "id:agent-sfo-01");
    const review = await openReview(page, /^Run on 1 server\?$/);
    const others =
      /^\/api\/v1\/(?:agent-update-releases|command-templates|file-transfer-sources|file-transfers|process-supervisor\/inventory|server-jobs|terminal-sessions)$/;
    const before = await requestCount(page, "GET", others);
    await review.getByRole("button", { name: "Run on 1 server" }).click();
    await expect(page).toHaveURL(/#\/job\//);
    await expect(page.getByRole("region", { name: /^Result on/ })).toBeVisible();
    expect(await requestCount(page, "GET", others)).toBe(before);
  });

  test("kinds, time limit, order and saved commands are in sight, not behind a menu", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openAt(page, "#/run");
    const run = page.getByRole("form", { name: "Run" });
    for (const kind of [
      "Command",
      "Script",
      "Backup",
      "Processes",
      "Users",
      "Managed process",
      "vnStat traffic",
      "Update",
      "Download build",
      "Switch build",
      "Roll back",
    ]) {
      await expect(
        run.getByRole("button", { exact: true, name: kind }),
      ).toBeInViewport({ ratio: 1 });
    }
    await expect(run.getByLabel("Time limit", { exact: true })).toHaveValue("1");
    await expect(
      run.getByRole("button", { name: "All at once" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(run.getByLabel("Give the command a terminal")).toBeInViewport();
    const saved = run.getByRole("region", { name: "Saved commands" });
    await expect(
      saved.getByRole("button", { name: /^edge-health-check/ }),
    ).toBeInViewport({ ratio: 1 });
    // One that waits for its next stage says so here as well.
    await expect(
      run
        .getByRole("region", { name: "Your recent runs" })
        .getByRole("link", { name: /Waiting for you/ }),
    ).toContainText("stage 1 of 2");
  });

  test("another kind keeps the servers, the order and the time limit that were set", async ({
    page,
  }) => {
    await openAt(page, "#/run");
    const run = page.getByRole("form", { name: "Run" });
    const kind = (name: string) =>
      run.getByRole("button", { exact: true, name }).click();
    const limit = run.getByLabel("Time limit", { exact: true });
    const command = run.getByLabel("Command", { exact: true });
    const script = run.getByLabel("Script", { exact: true });

    // A limit nobody touched is the usual one of each kind.
    await kind("Update");
    await expect(limit).toHaveValue("5");
    await kind("Command");
    await expect(limit).toHaveValue("1");

    await command.fill("uptime -p");
    await chooseServers(page, "id:*");
    await limit.fill("2");
    await kind("In stages");
    await run.getByLabel("Then at a time").fill("1");

    // The same text as a script; what is written there stays there.
    await kind("Script");
    await expect(script).toHaveValue("uptime -p");
    await script.fill("set -eu\nuptime -p | cut -d, -f1");
    for (const next of ["Backup", "Update", "Script"]) {
      await kind(next);
      await expect(limit).toHaveValue("2");
      await expect(
        run.getByRole("button", { exact: true, name: "In stages" }),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(run.getByLabel("Then at a time")).toHaveValue("1");
      await expect(runButton(page)).toHaveText("Review run on 3 servers");
    }
    await expect(script).toHaveValue("set -eu\nuptime -p | cut -d, -f1");
    await kind("Command");
    await expect(command).toHaveValue("uptime -p");
  });

  test("a draft waits while another area is open, and Back shows each step as it was", async ({
    page,
  }) => {
    await openAt(page, "#/run");
    const command = page.getByLabel("Command", { exact: true });
    const servers = page.getByRole("button", { exact: true, name: "Servers" });
    await command.fill("first");
    await chooseServers(page, "id:agent-sfo-01");
    await goTo(page, "#/jobs");
    await goTo(page, "#/run");
    await expect(command).toHaveValue("first");
    await expect(servers).toContainText("1 server");
    await command.fill("second");

    await page.goBack();
    await page.goBack();
    await expect(command).toHaveValue("first");
    await expect(servers).toContainText("1 server");
    await page.goForward();
    await page.goForward();
    await expect(command).toHaveValue("second");

    // What was sent is done. Back still finds it.
    await runButton(page).click();
    await fillUnlockDialog(page);
    await page
      .getByRole("dialog", { name: "Run on 1 server?" })
      .getByRole("button", { name: "Run on 1 server" })
      .click();
    await expect(page).toHaveURL(/#\/job\//);
    await goTo(page, "#/run");
    await expect(command).toHaveValue("");
    await page.goBack();
    await page.goBack();
    await expect(command).toHaveValue("second");
  });

  test("the drafts of Run and of Files wait while the other page is open", async ({
    page,
  }) => {
    await openAt(page, "#/run");
    const run = page.getByRole("form", { name: "Run" });
    const script = run.getByLabel("Script", { exact: true });
    const limit = run.getByLabel("Time limit", { exact: true });
    const staged = run.getByRole("button", { exact: true, name: "In stages" });
    await run.getByRole("button", { exact: true, name: "Script" }).click();
    await script.fill("set -eu\ngit pull");
    await limit.fill("2");
    await staged.click();

    await goTo(page, "#/run/files");
    const files = page.getByRole("form", { name: "Files on many servers" });
    const path = files.getByLabel("File or folder");
    await path.fill("/srv/app/config.toml");
    await chooseServers(page, "id:agent-sfo-01");

    await goTo(page, "#/run");
    await expect(script).toHaveValue("set -eu\ngit pull");
    await expect(limit).toHaveValue("2");
    await expect(staged).toHaveAttribute("aria-pressed", "true");
    // Servers belong to both. The last choice counts.
    await expect(runButton(page)).toHaveText("Review run on 1 server");
    await script.fill("set -eu\ngit pull --rebase");
    await goTo(page, "#/run/files");
    await expect(path).toHaveValue("/srv/app/config.toml");

    // Back shows every step as it was.
    await page.goBack();
    await expect(script).toHaveValue("set -eu\ngit pull --rebase");
    await page.goBack();
    await expect(path).toHaveValue("/srv/app/config.toml");
    await page.goBack();
    await expect(script).toHaveValue("set -eu\ngit pull");

    // Another area does not end them.
    await goTo(page, "#/jobs");
    await goTo(page, "#/run/files");
    await expect(path).toHaveValue("/srv/app/config.toml");
    await goTo(page, "#/run");
    await expect(script).toHaveValue("set -eu\ngit pull");
    await expect(staged).toHaveAttribute("aria-pressed", "true");
  });

  test("something asked for on a server starts afresh, and Back finds the draft before it", async ({
    page,
  }) => {
    await openAt(page, "#/run");
    const run = page.getByRole("form", { name: "Run" });
    const script = run.getByLabel("Script", { exact: true });
    const kind = (name: string) => run.getByRole("button", { exact: true, name });
    await kind("Script").click();
    await script.fill("set -eu\ngit pull");
    await kind("In stages").click();

    const askFor = async (server: string) => {
      await page.keyboard.press("ControlOrMeta+k");
      const palette = page.getByRole("dialog", { name: "Search and commands" });
      await palette.getByRole("combobox").fill(`run a command ${server}`);
      await palette
        .getByRole("option", { name: new RegExp(`^Run a command on ${server}`) })
        .click();
      await expect(run.getByLabel("Command", { exact: true })).toHaveValue("");
      await expect(runButton(page)).toHaveText("Review run on 1 server");
      await expect(kind("All at once")).toHaveAttribute("aria-pressed", "true");
      await kind("Script").click();
      await expect(script).toHaveValue("");
    };

    // On this very page it is a step of its own.
    await askFor("core-fra-02");
    await page.goBack();
    await expect(script).toHaveValue("set -eu\ngit pull");
    await expect(kind("In stages")).toHaveAttribute("aria-pressed", "true");

    // The same from the page beside it.
    await goTo(page, "#/run/files");
    await askFor("edge-sfo-01");
    await page.goBack();
    await expect(page).toHaveURL(/#\/run\/files$/);
    await page.goBack();
    await expect(script).toHaveValue("set -eu\ngit pull");
  });

  test("arguments are shown as they are sent, and shell syntax is pointed out", async ({
    page,
  }) => {
    await openAt(page, "#/run");
    const command = page.getByLabel("Command", { exact: true });
    await command.fill(`/usr/bin/printf '%s %s' 'hello world' tail`);
    const parts = page.getByRole("list", { name: "Arguments" });
    await expect(parts.getByRole("listitem")).toHaveText([
      "/usr/bin/printf",
      "%s %s",
      "hello world",
      "tail",
    ]);

    await command.fill("/usr/bin/printf 'unfinished");
    await runButton(page).click();
    await expect(command).toHaveAttribute("aria-invalid", "true");
    await expect(command).toBeFocused();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await command.fill("df -h | grep /data");
    await expect(page.getByText("has no special meaning here")).toBeVisible();
    await page.getByRole("button", { name: "Run it as a script" }).click();
    await expect(page.getByLabel("Script", { exact: true })).toHaveValue(
      "df -h | grep /data",
    );
  });

  test("nothing chosen never means every server", async ({ page }) => {
    await openAt(page, "#/run");
    await page.getByLabel("Command", { exact: true }).fill("reboot");
    await expect(runButton(page)).toHaveText("Review run");
    await runButton(page).click();
    const where = page.getByRole("region", { name: "Where to run it" });
    await expect(where.getByRole("alert")).toHaveText("Choose servers");
    expect(await requestCount(page, "POST", /^\/api\/v1\/jobs$/)).toBe(0);
  });

  test("a typed wait keeps its unit and every digit", async ({ page }) => {
    await openAt(page, "#/run");
    await unlockPrivilegeFromTop(page);
    await page.getByLabel("Command", { exact: true }).fill("uptime");
    await chooseServers(page, "id:*");
    await page.getByRole("button", { name: "In stages" }).click();
    await page
      .getByLabel("First server", { exact: true })
      .selectOption("agent-sfo-01");
    const wait = page.getByLabel("Wait in between", { exact: true });
    const unit = page
      .locator(".durationInput", { has: wait })
      .getByLabel("Unit");
    await unit.selectOption({ label: "minutes" });
    await wait.click();
    await page.keyboard.press("Backspace");
    await page.keyboard.type("5");
    await expect(wait).toHaveValue("5");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("0.5");
    await expect(wait).toHaveValue("0.5");
    await expect(unit).toHaveValue("minutes");
    await unit.selectOption({ label: "hours" });
    await wait.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("1.05");
    await expect(wait).toHaveValue("1.05");
    const review = await openReview(page, /^Run on 3 servers\?$/);
    await review.getByRole("button", { name: "Run on 3 servers" }).click();
    await expect(page).toHaveURL(/#\/job\//);
    expect((await submittedJobs(page))[0]).toMatchObject({
      rollout: { batch_delay_secs: 3780 },
    });
  });

  test("a backup plan opens with what was typed and says what is wrong with it", async ({
    page,
  }) => {
    await openAt(page, "#/run");
    await page.getByRole("button", { name: "Backup", exact: true }).click();
    await page.getByLabel("Files and folders").fill("etc/nginx");
    await page.getByRole("button", { name: "Create backup plan" }).click();
    const plan = page.getByRole("dialog", { name: "New backup plan" });
    await expect(plan.locator("textarea").first()).toHaveValue("etc/nginx");
    await plan.getByRole("button", { name: /^(Create|Review|Save)/ }).click();
    await expect(plan).toContainText("etc/nginx");
    await expect(plan.locator('[aria-invalid="true"]').first()).toBeVisible();
  });

  test("a server that cannot do it is skipped, unless it is told to try", async ({
    page,
  }) => {
    await openAt(page, "#/run");
    await unlockPrivilegeFromTop(page);
    await page
      .getByRole("button", { name: "Download build", exact: true })
      .click();
    await page
      .getByLabel("Download from")
      .fill("https://updates.example/vpsman-agent");
    await page.getByLabel("SHA-256").fill("a".repeat(64));
    await chooseServers(page, "id:agent-nyc-03 || id:agent-sfo-01");
    const where = page.getByRole("region", { name: "Where to run it" });
    await expect(where).toContainText("backup-nyc-03");
    await where.getByRole("button", { name: "Try anyway" }).click();
    await expect(
      where.getByRole("button", { name: "Skip them" }),
    ).toBeVisible();
    const review = await openReview(page, /^Download this agent build on/);
    await review.getByRole("button", { name: /^Download this agent/ }).click();
    await expect(page).toHaveURL(/#\/job\//);
    expect((await submittedJobs(page))[0]).toMatchObject({
      command: "agent_update",
      force_unprivileged: true,
      operation: {
        artifact_url: "https://updates.example/vpsman-agent",
        sha256_hex: "a".repeat(64),
        type: "agent_update",
      },
      target_client_ids: ["agent-nyc-03", "agent-sfo-01"],
    });
  });

  test("who takes part is said before, and left out when asked", async ({
    page,
  }) => {
    const fleet = fleetOf(24);
    await openAt(page, "#/run", { agentListOverride: fleet as never });
    await unlockPrivilegeFromTop(page);
    await page
      .getByLabel("Command", { exact: true })
      .fill("/usr/local/bin/check-edge --scope eu-west --json");
    await page.getByRole("button", { exact: true, name: "Servers" }).click();
    await page.getByRole("option", { name: /^payments/ }).click();
    await page.getByRole("button", { exact: true, name: "Done" }).click();
    const summary = page
      .getByRole("region", { name: "Where to run it" })
      .getByRole("list");
    await expect(summary.getByRole("listitem")).toHaveText([
      /^20 servers/,
      /edge-08.+edge-09.+ offline, so the job waits up to 1 h/,
      /edge-10.+ suspended, left out$/,
      /edge-11.+ never connected, left out$/,
    ]);
    // The job waits for them as long as it may take.
    await page.getByLabel("Time limit", { exact: true }).fill("2");
    await expect(summary).toContainText("so the job waits up to 2 h");
    await summary.getByRole("button", { name: "Leave out" }).click();
    await expect(runButton(page)).toHaveText("Review run on 20 servers");

    const review = await openReview(page, /^Run on 20 servers\?$/);
    await expect(review).toContainText("offline, left out");
    await review.getByRole("button", { name: "Run on 20 servers" }).click();
    await expect(page).toHaveURL(/#\/job\//);
    const [job] = await submittedJobs(page);
    expect(job).toMatchObject({
      argv: ["/usr/local/bin/check-edge", "--scope", "eu-west", "--json"],
      max_timeout_secs: 7200,
      selector_expression: "tag:payments",
    });
    const left = ["v-108", "v-109", "v-110", "v-111"];
    expect(job.target_client_ids).toEqual(
      fleet.map(({ id }) => id).filter((id) => !left.includes(id)),
    );
  });
});
