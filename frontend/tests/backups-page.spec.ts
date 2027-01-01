import { expect, test, type Page } from "@playwright/test";
import {
  backup,
  backupId,
  backupWithoutFile,
  file,
  fileId,
  hoursAgo,
  plan,
  scheduleOf,
} from "./support/backupFixtures";
import { fillUnlockDialog } from "./support/consoleNavigation";
import { expectClosed, pageProblems } from "./support/pageChecks";
import {
  answeredBodies,
  answerWith,
  chooseServers,
  openAt,
  submittedJobs,
  type SubmittedJob,
} from "./support/runHelpers";
import { sent, toast } from "./support/serverHelpers";

test.describe.configure({ timeout: 60_000 });

const FRA = { client_id: "agent-fra-02" };
const NYC = { client_id: "agent-nyc-03" };

/** One server is fine, one is late, and one has never been backed up. */
const FLEET = {
  backupArtifactsOverride: [file(2), file(240, FRA)],
  backupPoliciesOverride: [plan()],
  backupsOverride: [
    backup(2, { source_schedule_id: plan().schedule_id }),
    backup(240, FRA),
    backupWithoutFile(1, { ...NYC, status: "execution_failed" }),
  ],
  schedulesOverride: [scheduleOf(plan())],
};

test("backup coverage and history link a plain timer to its schedule without inventing retention", async ({
  page,
}) => {
  const timer = plan({ name: "Hourly snapshots" });
  const data = {
    ...FLEET,
    backupPoliciesOverride: [],
    schedulesOverride: [scheduleOf(timer, { is_backup_policy: false })],
  };
  await openAt(page, "#/backups", data);
  const list = page.getByRole("group", { name: "Backups by server data grid" });
  const link = list.getByRole("link", { name: timer.name });
  await expect(link).toHaveAttribute(
    "href",
    new RegExp("automation/schedule/" + timer.schedule_id),
  );
  await link.click();
  await expect(page.getByRole("dialog", { name: timer.name })).toBeVisible();
  await page.goto("/#/backups/run/" + backup(2).id);
  await expect(
    page
      .getByRole("dialog", { name: /^Backup of/ })
      .getByRole("link", { name: timer.name }),
  ).toHaveAttribute(
    "href",
    new RegExp("automation/schedule/" + timer.schedule_id),
  );
});

test("says which servers are protected and what to do about the others", async ({
  page,
}) => {
  await openAt(page, "#/backups", FLEET);
  await expect(
    page.getByText("1 of 3 servers protected, 1 late, 1 without a good backup"),
  ).toBeVisible();
  const list = page.getByRole("group", { name: "Backups by server data grid" });
  const row = (id: string) => list.locator(`[data-row-id="${id}"]`);
  await expect(row("agent-sfo-01")).toContainText("Protected");
  await expect(row("agent-sfo-01")).toContainText("nightly config");
  await expect(row("agent-fra-02")).toContainText("Late");
  await expect(row("agent-nyc-03")).toContainText("No good backup");
  // The worst comes first.
  await expect(list.locator("[data-row-id]").first()).toContainText(
    "backup-nyc-03",
  );
  await page.getByRole("button", { name: /^Needs attention/ }).click();
  await expect(page).toHaveURL(/#\/backups\/attention$/);
  await expect(list.locator("[data-row-id]")).toHaveCount(2);

  await list.getByRole("link", { name: /core-fra-02/ }).click();
  const sheet = page.getByRole("dialog", { name: /core-fra-02/ });
  await expect(sheet).toContainText("No active plan includes this server.");
  await expect(
    sheet.getByRole("group", { name: "Backups of this server data grid" }),
  ).toContainText("Ready");
  expect(await pageProblems(page)).toEqual([]);

  // A new plan starts with the server it was asked for.
  await sheet.getByRole("button", { name: "New plan" }).click();
  const form = page.getByRole("dialog", { name: "New backup plan" });
  await expect(form).toContainText("core-fra-02");
  await expect(form).toContainText("Saves the 1 server that matches now.");
  await page.keyboard.press("Escape");
  await expect(form).toBeHidden();
  await expect(sheet).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/#\/backups\/attention$/);
});

test("backs up the chosen servers with one job", async ({ page }) => {
  await openAt(page, "#/backups/new", FLEET);
  const form = page.getByRole("dialog", { name: "Back up now" });
  await expect(page).toHaveURL(/#\/backups$/);
  await expect(form.getByRole("checkbox", { name: /System settings/ })).toBeChecked();
  await expect(form).toContainText("At most 1 MiB per server by default");
  await expect(form).toContainText("with the host keys");
  expect(await pageProblems(page)).toEqual([]);
  await form.getByRole("button", { name: "Back up now" }).click();
  await expect(form).toContainText("Choose at least one server");

  await chooseServers(page, "country:US");
  const paths = form.getByLabel("Files and folders");
  await form.getByRole("checkbox", { name: /System settings/ }).click();
  await form.getByRole("checkbox", { name: /Docker/ }).click();
  await expect(paths).toHaveValue("/etc/docker");
  await paths.fill("/etc/docker\nsrv/app\n/etc/docker");
  const start = form.getByRole("button", { name: "Back up 2 servers" });
  await start.click();
  await expect(form).toContainText('"srv/app" must start with /');
  await paths.fill("/etc/docker\n/srv/app\n/etc/docker");
  await start.dblclick();
  await fillUnlockDialog(page);
  await expect(form).toBeHidden();
  const jobs = await submittedJobs(page);
  expect(jobs).toHaveLength(1);
  expect(jobs[0]).toMatchObject({
    argv: [],
    command: "backup",
    confirmed: true,
    max_timeout_secs: 3600,
    operation: {
      follow_symlinks: false,
      include_config: true,
      missing_path_policy: "skip",
      paths: ["/etc/docker", "/srv/app"],
      type: "backup",
    },
    privilege_assertion: {
      assertion_hex: expect.stringMatching(/^[0-9a-f]+$/),
    },
    privileged: true,
    selector_expression: "country:US",
    target_client_ids: ["agent-nyc-03", "agent-sfo-01"],
  });
  expect(JSON.stringify(jobs)).not.toContain("local-super-password");
});

test("a refused backup keeps the form, and leaving asks first", async ({
  page,
}) => {
  await openAt(page, "#/backups/history", FLEET);
  await page.getByRole("button", { name: "Back up now" }).click();
  const form = page.getByRole("dialog", { name: "Back up now" });
  await chooseServers(page, "id:agent-sfo-01");
  await answerWith(
    page,
    { method: "POST", path: /\/jobs$/ },
    { body: { error: "x", message: "The queue is full" }, status: 503 },
  );
  await form.getByRole("button", { name: "Back up 1 server" }).click();
  await fillUnlockDialog(page);
  await expect(form.getByRole("alert").last()).toContainText(
    "The queue is full",
  );
  await expect(form).toContainText("edge-sfo-01");

  // Another page would throw the form away, so that is asked for as well.
  await page.evaluate(() => {
    window.location.hash = "#/backups/plans";
  });
  const question = page.getByRole("dialog", { name: /discard|leave/i });
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: /Keep|Stay/ }).click();
  await expect(form).toBeVisible();
  await form.getByRole("button", { name: "Cancel" }).click();
  await page
    .getByRole("dialog", { name: "Discard this backup?" })
    .getByRole("button", { name: "Discard" })
    .click();
  await expectClosed(
    page.getByRole("dialog", { name: "Discard this backup?" }),
    form,
  );
});

test("a second click after a lost answer never starts a second backup", async ({
  page,
}) => {
  await openAt(page, "#/backups/history", FLEET);
  await page.getByRole("button", { name: "Back up now" }).click();
  const form = page.getByRole("dialog", { name: "Back up now" });
  await chooseServers(page, "id:agent-sfo-01");
  const start = form.getByRole("button", { name: "Back up 1 server" });
  const loseAnswer = () =>
    answerWith(page, { method: "POST", path: /\/jobs$/ }, "no connection");
  const lost = () => answeredBodies<SubmittedJob>(page);
  await loseAnswer();
  await start.click();
  await fillUnlockDialog(page);
  await expect(form.getByRole("alert").last()).toContainText(
    "No answer from the control plane",
  );
  await loseAnswer();
  await start.click();
  await expect.poll(async () => (await lost()).length).toBe(2);
  const [first, second] = await lost();
  // The control plane answers a repeated id with the job it has started. A
  // signature counts only once, so that one is new.
  expect(second.job_id).toBe(first.job_id);
  expect(second.privilege_assertion.assertion_hex).not.toBe(
    first.privilege_assertion.assertion_hex,
  );

  // Another request is another job.
  await expect(start).not.toHaveAttribute("aria-busy", "true");
  await form.getByLabel("Files and folders").fill("/etc/hostname");
  await start.click();
  await expect(form).toBeHidden();
  const [accepted] = await submittedJobs(page);
  expect(accepted.job_id).not.toBe(first.job_id);
  expect(accepted.operation).toMatchObject({ paths: ["/etc/hostname"] });
});

test("lists every backup with what became of it and its file", async ({
  isMobile,
  page,
}) => {
  const PLAN = plan();
  const made = { source_schedule_id: PLAN.schedule_id };
  const running = backupWithoutFile(1);
  await openAt(page, "#/backups/history", {
    backupArtifactsOverride: [
      file(2),
      file(3, { content_available: false, status: "missing" }),
      file(900),
    ],
    backupPoliciesOverride: [PLAN],
    backupsOverride: [
      running,
      backup(2, made),
      backup(3),
      backupWithoutFile(4, { status: "execution_failed" }),
      backupWithoutFile(5, { source_job_id: null }),
      backupWithoutFile(800, {...made,artifact_pruned_at:hoursAgo(12)}),
    ],
    jobsOverride: [
      {
        command_type: "backup",
        completed_at: null,
        created_at: hoursAgo(1),
        id: running.source_job_id,
        status: "running",
        target_count: 1,
      } as never,
    ],
    schedulesOverride: [scheduleOf(PLAN)],
  });
  const list = page.getByRole("group", { name: "Backups data grid" });
  const row = (id: string) => list.locator(`[data-row-id="${id}"]`);
  await expect(row(backupId(1))).toContainText("Running");
  await expect(row(backupId(2))).toContainText("Ready");
  await expect(row(backupId(2))).toContainText("2.0 KB");
  await expect(row(backupId(3))).toContainText("File missing");
  await expect(row(backupId(4))).toContainText("Failed");
  await expect(row(backupId(5))).toContainText("No file");
  await expect(row(backupId(800))).toContainText("Cleaned up");
  await expect(row(fileId(900))).toContainText("File only");
  if (!isMobile) {
    await expect(row(backupId(2))).toContainText("nightly config");
  }

  // Only what can be read is offered.
  const offered = async (id: string) => {
    await row(id)
      .getByRole("button", { name: /^Actions for/ })
      .click();
    const names = await page.getByRole("menuitem").allInnerTexts();
    await page.keyboard.press("Escape");
    return names;
  };
  expect(await offered(backupId(2))).toEqual([
    "Restore",
    "Download",
    "Back up again",
  ]);
  expect(await offered(backupId(3))).toEqual(["Back up again"]);

  if (!isMobile) {
    // What people do with a backup day after day stands in its row.
    for (const action of ["Restore", "Download"]) {
      const daily = new RegExp(`^${action}: `);
      await expect(
        row(backupId(2)).getByRole("button", { name: daily }),
      ).toBeVisible();
      await expect(
        row(backupId(3)).getByRole("button", { name: daily }),
      ).toHaveCount(0);
    }
  }

  await page.getByRole("button", { name: /^No file/ }).click();
  await expect(list.locator("[data-row-id]")).toHaveCount(2);
  const ready = page.getByRole("button", { name: /^Ready/ });
  await ready.click();
  await expect(list.locator("[data-row-id]")).toHaveCount(1);
  await expect(ready).toHaveText(/^Ready\s*1$/);
  await list.getByRole("link", { name: /edge-sfo-01/ }).click();
  await expect(page).toHaveURL(new RegExp(`#/backups/run/${backupId(2)}$`));
  const sheet = page.getByRole("dialog", { name: /Backup of edge-sfo-01/ });
  await expect(sheet).toContainText("/etc/ssh");
  await expect(sheet).toContainText("Missing paths were skipped");
  await expect(sheet).not.toContainText("b".repeat(64));
  await sheet.getByText("Technical details").click();
  await expect(sheet).toContainText("b".repeat(64));

  const saved = page.waitForEvent("download");
  await answerWith(
    page,
    { method: "GET", path: /\/artifact$/ },
    { body: "contents", status: 200 },
  );
  await sheet.getByRole("button", { name: "Download" }).click();
  expect((await saved).suggestedFilename()).toBe(
    `agent-sfo-01-${backupId(2).slice(0, 8)}-${fileId(2).slice(0, 8)}.tar`,
  );

  // The same again starts from what this one contained.
  await sheet.getByRole("button", { name: "Back up again" }).click();
  const form = page.getByRole("dialog", { name: "Back up now" });
  await expect(form.getByLabel("Files and folders")).toHaveValue(
    "/etc/hostname\n/etc/ssh",
  );
  await expect(
    form.getByRole("button", { name: "Back up 1 server" }),
  ).toBeVisible();
});

test("an explicit recovery job stays distinct from the original backup order", async ({
  page,
}) => {
  await openAt(page, `#/backups/run/${backupId(5)}`, {
    backupArtifactsOverride: [],
    backupsOverride: [backupWithoutFile(5), backup(6)],
    jobsOverride: [],
  });
  const sheet = page.getByRole("dialog", { name: /Backup of edge-sfo-01/ });
  await expect(sheet).toContainText("No file is stored for this backup.");
  await choose(page, "Recover the file");
  const recover = page.getByRole("dialog", { name: "Recover the file?" });
  await recover
    .getByLabel(/^Job to read from/)
    .fill(" 99999999-2222-4333-8444-555555555555 ");
  await recover.getByRole("button", { name: "Recover file" }).dblclick();
  await expect(recover).toBeHidden();
  await expect(toast(page)).toContainText("File recovered");
  expect(await sent(page, "backupArtifactHandoffs")).toEqual([
    { confirmed: true, job_id: "99999999-2222-4333-8444-555555555555" },
  ]);

  await expect(sheet).toContainText("Ready");
  await expect(
    sheet.getByRole("link", { name: "Open source job" }),
  ).toHaveAttribute("href", /99999999-2222-4333-8444-555555555555/);
  await expect(
    sheet.getByRole("link", { name: "Open job", exact: true }),
  ).toHaveAttribute("href", new RegExp(backupWithoutFile(5).source_job_id!));
  await sheet.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: /^Restore edge/ }),
  ).toContainText("Recovered from another job");
});

test("a missing archive can be supplied from a copy", async ({ page }) => {
  await openAt(page, `#/backups/run/${backupId(5)}`, {
    backupArtifactsOverride: [],
    backupsOverride: [backupWithoutFile(5)],
    jobsOverride: [],
  });
  await choose(page, "Upload the file");
  const upload = page.getByRole("dialog", { name: "Upload the file" });
  const button = upload.getByRole("button", { name: "Upload file" });
  await button.click();
  await expect(upload).toContainText("Choose the file");
  await upload.getByLabel("Backup file").setInputFiles({
    buffer: Buffer.from("tar"),
    mimeType: "application/x-tar",
    name: "copy.tar",
  });
  await answerWith(
    page,
    { method: "POST", path: /\/artifact$/ },
    { body: { error: "x", message: "The hash does not match" }, status: 409 },
  );
  await button.click();
  await expect(upload.getByRole("alert").last()).toContainText(
    "The hash does not match",
  );
  expect(await answeredBodies(page)).toEqual([
    {
      artifact_base64: Buffer.from("tar").toString("base64"),
      confirmed: true,
      object_key: `backups/agent-sfo-01/${backupId(5)}.tar`,
    },
  ]);
});

async function choose(page: Page, action: string) {
  await page
    .getByRole("dialog", { name: /Backup of/ })
    .getByRole("button", { name: action })
    .click();
}

test("recovery after a cleanup uses the original job, while an older unconfirmed request stays a missing file", async ({
  page,
}) => {
  const made = { source_schedule_id: plan().schedule_id };
  const removed = backupWithoutFile(800, {
    ...made,
    artifact_pruned_at: hoursAgo(1),
  });
  const old = backupWithoutFile(900, made);
  await openAt(page, "#/backups/history", {
    backupArtifactsOverride: [],
    backupPoliciesOverride: [plan()],
    backupsOverride: [removed, old],
    jobsOverride: [],
  });
  await expect(page.locator(`[data-row-id="${old.id}"]`)).toContainText(
    "No file",
  );
  const row = page.locator(`[data-row-id="${removed.id}"]`);
  await expect(row).toContainText("Cleaned up");
  await row.getByRole("link", { name: /edge-sfo/ }).click();
  await choose(page, "Upload the file");
  const upload = page.getByRole("dialog", { name: "Upload the file" });
  await expect(upload.getByLabel("Path in storage")).toHaveValue(
    /-replacement-/,
  );
  await upload.getByRole("button", { name: "Cancel" }).click();
  await choose(page, "Recover the file");
  const recover = page.getByRole("dialog", { name: "Recover the file?" });
  await expect(recover).toContainText("same retention rules");
  await recover.getByRole("button", { name: "Recover file" }).click();
  await expect(
    page.getByRole("dialog", { name: /Backup of edge/ }),
  ).toContainText("Ready");
  expect(await sent(page, "backupArtifactHandoffs")).toEqual([
    { confirmed: true, job_id: removed.source_job_id },
  ]);
});

test("coverage, history and restore find a quiet server past a thousand recent backups", async ({
  page,
}) => {
  const quiet = backup(72, { paths: ["/srv/site.conf"] });
  const busy = Array.from({ length: 1001 }, (_, i) =>
    backupWithoutFile(1, {
      ...FRA,
      id: `11111111-2222-4333-8444-${String(i + 1).padStart(12, "0")}`,
      source_job_id: null,
      status: i === 0 ? "execution_canceled" : "execution_failed",
      note: quiet.client_id,
    }),
  );
  await openAt(page, "#/backups", {
    backupArtifactsOverride: [file(72, { created_at: hoursAgo(1) })],
    backupsOverride: [...busy, quiet],
  });
  const own = page.locator('[data-row-id="agent-sfo-01"]');
  await expect(own).toContainText("Protected");
  await own.getByRole("link", { name: /^edge/ }).first().click();
  const server = page.getByRole("dialog", { name: /edge-sfo/ });
  await expect(server).toContainText("Ready");
  await expect(server.locator("[data-row-id]")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "History", exact: true }).click();
  const grid = page.getByRole("group", { name: "Backups data grid" });
  await expect(grid.getByRole("button", { name: /^Failed/ })).toContainText(
    "1000",
  );
  await grid.getByRole("button", { name: /^Stopped/ }).click();
  await expect(grid.locator("[data-row-id]")).toHaveCount(1);
  await expect(grid.locator("[data-row-id]").first()).toContainText("Stopped");
  await grid.getByRole("button", { name: /^Ready/ }).click();
  await grid
    .getByPlaceholder("Filter by server, path or plan")
    .fill("/srv/site.conf");
  await expect(grid.locator(`[data-row-id="${quiet.id}"]`)).toHaveCount(1);
  await grid.getByRole("link", { name: /^edge/ }).first().click();
  const detail = page.getByRole("dialog", { name: /Backup of edge/ });
  await expect(detail).toContainText("/srv/site.conf");
  await detail.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: /^Restore edge/ }),
  ).toContainText("/srv/site.conf");
});
