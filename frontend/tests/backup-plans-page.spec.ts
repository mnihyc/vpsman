import { expect, test, type Page } from "@playwright/test";
import {
  OTHER_PLAN_ID,
  PLAN_ID,
  plan,
  scheduleOf,
} from "./support/backupFixtures";
import { fillUnlockDialog } from "./support/consoleNavigation";
import { expectClosed, pageProblems } from "./support/pageChecks";
import {
  answeredBodies,
  answerWith,
  chooseServers,
  goTo,
  openAt,
} from "./support/runHelpers";
import { expectSigned, readsOf, sent, toast } from "./support/serverHelpers";

test.describe.configure({ timeout: 60_000 });

const SIGNED = expect.objectContaining({
  assertion_hex: expect.stringMatching(/^[0-9a-f]{64}$/),
});

test("creates a plan with the servers, files and times that were reviewed", async ({
  page,
}) => {
  await openAt(page, "#/backups/plans");
  await expect(page.getByText("No backup plans yet")).toBeVisible();
  await page.getByRole("button", { name: "New plan" }).first().click();
  await expect(page).toHaveURL(/#\/backups\/plans\/new$/);
  const form = page.getByRole("dialog", { name: "New backup plan" });
  const review = form.getByRole("button", { name: "Review plan" });
  await review.click();
  await expect(form).toContainText("Enter a name");
  await expect(form).toContainText("Choose at least one server");
  expect(await pageProblems(page)).toEqual([]);

  await form.getByLabel("Name", { exact: true }).fill("weekly web");
  await form.getByRole("checkbox", { name: /System settings/ }).click();
  await form.getByRole("checkbox", { name: /Web server/ }).click();
  await form.getByRole("checkbox", { name: /Agent settings/ }).click();
  await chooseServers(page, "country:US");
  await form.getByRole("button", { name: "Weekly" }).click();
  await form.getByLabel("Keep for").fill("0");
  await review.click();
  await expect(form).toContainText("Choose 1 to 3650 days");
  await form.getByLabel("Keep for").fill("90");
  await form.getByLabel("Always keep the newest").fill("4");
  await form.getByRole("checkbox", { name: "Turn on after saving" }).click();
  await review.click();
  await fillUnlockDialog(page);

  const dialog = page.getByRole("dialog", { name: "Create weekly web?" });
  await expect(dialog).toContainText(
    "Backs up 2 servers every Monday at 03:00 UTC. It is saved paused",
  );
  await expect(dialog).toContainText("/etc/nginx");
  await expect(dialog).toContainText("90 days, at least 4");
  await expect(dialog).toContainText("backup-nyc-03");
  expect(await sent(page, "backupPolicies")).toHaveLength(0);
  await dialog.getByRole("button", { name: "Create, paused" }).dblclick();
  await expect(form).toBeHidden();
  await expect(toast(page)).toContainText("Plan created");
  expect(await sent(page, "backupPolicies")).toEqual([
    {
      catch_up_limit: 1,
      catch_up_policy: "skip_missed",
      confirmed: true,
      cron_expr: "0 3 * * 1",
      enabled: false,
      follow_symlinks: false,
      include_config: false,
      keep_last: 4,
      max_failures: -1,
      missing_path_policy: "skip",
      name: "weekly web",
      paths: ["/etc/nginx", "/etc/caddy"],
      privilege_assertion: SIGNED,
      retention_days: 90,
      retry_delay_secs: 300,
      rotation_generation: null,
      selector_expression: "country:US",
      target_client_ids: ["agent-nyc-03", "agent-sfo-01"],
      timezone: "UTC",
    },
  ]);
});

test("repairs a plan whose time is broken without changing the rest", async ({
  page,
}) => {
  const broken = plan({
    cadence_error: "schedule_cron_invalid",
    cron_expr: "not a cron",
    next_run_at: "",
    next_runs: [],
  });
  await openAt(page, "#/backups/plans", {
    backupPoliciesOverride: [broken],
    schedulesOverride: [scheduleOf(broken)],
  });
  await expect(page.getByText("1 plan for 1 server, 1 needs attention")).toBeVisible();
  const list = page.getByRole("group", { name: "Backup plans data grid" });
  await expect(list).toContainText("Needs repair");
  await list.getByRole("link", { name: "nightly config" }).click();
  const sheet = page.getByRole("dialog", { name: "nightly config" });
  await expect(sheet).toContainText("Its time is not valid, so it does not run.");
  await sheet.getByRole("button", { exact: true, name: "Edit" }).click();
  const form = page.getByRole("dialog", { name: "Edit nightly config" });
  await form.getByLabel("Cron expression", { exact: true }).fill("30 2 * * *");
  await form.getByRole("button", { name: "Review changes" }).click();
  await fillUnlockDialog(page);
  await page
    .getByRole("dialog", { name: "Save changes to nightly config?" })
    .getByRole("button", { name: "Save changes" })
    .click();
  await expectClosed(
    page.getByRole("dialog", { name: "Save changes to nightly config?" }),
    form,
  );
  // What the form does not show, and what was not touched, is sent as it was.
  expect(await sent(page, "backupPolicyUpdates")).toEqual([
    {
      body: {
        catch_up_limit: 4,
        catch_up_policy: "run_all_limited",
        confirmed: true,
        cron_expr: "30 2 * * *",
        enabled: true,
        expected_definition_revision: 5,
        expected_selector_expression: "id:agent-sfo-01",
        expected_target_client_ids: ["agent-sfo-01"],
        follow_symlinks: false,
        include_config: true,
        keep_last: 7,
        max_failures: 9,
        missing_path_policy: "skip",
        name: "nightly config",
        paths: ["/etc/hostname", "/etc/ssh"],
        privilege_assertion: SIGNED,
        retention_days: 30,
        retry_delay_secs: 777,
        rotation_generation: "keys/v2",
        selector_expression: "id:agent-sfo-01",
        target_client_ids: ["agent-sfo-01"],
        timezone: "UTC",
      },
      schedule_id: PLAN_ID,
    },
  ]);
});

test("names every server of a plan and says why its last run failed", async ({
  page,
}) => {
  const wide = plan({
    failure_count: 2,
    last_error: "schedule_operation_invalid",
    selector_expression: "tag:backup",
    target_client_ids: [
      "agent-sfo-01",
      "agent-fra-02",
      "agent-nyc-03",
      "agent-lon-04",
      "agent-sin-05",
    ],
  });
  await openAt(page, `#/backups/plan/${PLAN_ID}`, {
    backupPoliciesOverride: [wide],
    schedulesOverride: [scheduleOf(wide)],
  });
  const sheet = page.getByRole("dialog", { name: "nightly config" });
  await expect(sheet).toContainText("2 failed runs in a row");
  await expect(sheet).toContainText("Last error: ");
  await expect(sheet).toContainText("2 of them no longer exist");
  await sheet.getByRole("button", { name: "5 servers" }).click();
  for (const name of ["edge-sfo-01", "core-fra-02", "backup-nyc-03"]) {
    await expect(page.getByText(name).last()).toBeVisible();
  }
});

test("a plan is paused, run and deleted like any schedule", async ({ page }) => {
  await openAt(page, `#/backups/plan/${PLAN_ID}`, {
    backupPoliciesOverride: [plan()],
    schedulesOverride: [scheduleOf(plan())],
  });
  const sheet = page.getByRole("dialog", { name: "nightly config" });
  await sheet.getByRole("button", { name: "Run now" }).click();
  await page
    .getByRole("dialog", { name: "Run nightly config now?" })
    .getByRole("button", { name: "Run on 1 server" })
    .click();
  await fillUnlockDialog(page);
  await expect(toast(page)).toContainText("nightly config started on 1 server");
  await sheet.getByRole("button", { exact: true, name: "Pause" }).click();
  await expect(sheet).toContainText("Paused");
  await expect(page.getByText(/^1 plan, paused/).first()).toBeAttached();
  await sheet.getByRole("button", { exact: true, name: "Delete" }).click();
  const question = page.getByRole("dialog", { name: "Delete nightly config?" });
  await expect(question).toContainText("Backups it already made stay");
  await question.getByRole("button", { name: "Delete plan" }).click();
  await expectClosed(question, sheet);
  await expect(page.getByText("No backup plans yet")).toBeVisible();
  const changes = await sent<{ body: unknown; method: string; path: string }>(
    page,
    "scheduleActions",
  );
  expect(changes.map(({ method, path }) => `${method} ${path}`)).toEqual([
    `POST /api/v1/schedules/${PLAN_ID}/apply-now`,
    `POST /api/v1/schedules/${PLAN_ID}/disable`,
    `DELETE /api/v1/schedules/${PLAN_ID}`,
  ]);
  for (const { body } of changes) expectSigned(body);
});

test("an account that may not read schedules still sees the plans", async ({
  page,
}) => {
  const wide = plan({ failure_count: 1, last_error: "job_partial_error" });
  await openAt(page, "#/settings/account", {
    backupPoliciesOverride: [wide],
    schedulesOverride: [scheduleOf(wide)],
  });
  await answerWith(
    page,
    { method: "GET", path: /\/schedules$/, times: 9 },
    { body: { error: "operator_scope_insufficient" }, status: 403 },
  );
  await goTo(page, "#/backups/plans");
  const list = page.getByRole("group", { name: "Backup plans data grid" });
  await expect(list).toContainText("nightly config");
  await expect(list).toContainText("1 failed run in a row");
  await expect(
    page.getByText("Cannot load the schedules of these plans"),
  ).toBeVisible();
  await list.getByRole("link", { name: "nightly config" }).click();
  await expect(
    page.getByRole("dialog", { name: "nightly config" }),
  ).toContainText("Every day at 03:00 UTC");
});

test("backup readers can open an older plan without reading schedule commands", async ({
  page,
}) => {
  const backupPoliciesOverride = Array.from({ length: 1_001 }, (_, index) =>
    plan({
      name: "Protected " + index,
      schedule_id: `52525252-6161-4717-8abc-${String(index).padStart(12, "0")}`,
      enabled: true,
      deferred_until: new Date(Date.now() + 48 * 60 * 60_000).toISOString(),
    }),
  );
  await openAt(
    page,
    `#/backups/plan/${backupPoliciesOverride[1000].schedule_id}`,
    {
      backupPoliciesOverride,
      operatorRoleOverride: "viewer",
      operatorScopesOverride: ["fleet:read", "backups:read"],
    },
  );
  await expect(
    page.getByRole("dialog", { name: "Protected 1000" }),
  ).toContainText("Every day at 03:00 UTC");
  await expect(
    page.getByRole("dialog", { name: "Protected 1000" }),
  ).toContainText("Paused until");
  expect(await readsOf(page, "/api/v1/schedules")).toEqual([]);
  expect(
    (await readsOf(page, "/api/v1/backup-policies")).map((q) =>
      new URLSearchParams(q).get("after_id"),
    ),
  ).toEqual([null, backupPoliciesOverride[999].schedule_id]);
  await page.keyboard.press("Escape");
  await expect(page.getByText(/Linked job details need/)).toBeVisible();
});

test("a timed backup command and a retention plan open different editors", async ({
  page,
}) => {
  const plain = plan({ schedule_id: OTHER_PLAN_ID, name: "Just the command" });
  const policy = plan();
  await openAt(page, `#/automation/schedule/${OTHER_PLAN_ID}`, {
    schedulesOverride: [
      scheduleOf(plain, { is_backup_policy: false }),
      scheduleOf(policy),
    ],
    backupPoliciesOverride: [policy],
  });
  await page
    .getByRole("dialog", { name: plain.name })
    .getByRole("button", { name: "Edit" })
    .click();
  const timer = page.getByRole("dialog", { name: "Edit " + plain.name });
  await expect(
    timer.getByRole("button", { name: "Keep as it is" }),
  ).toBeVisible();
  await expect(timer.getByLabel("Keep for")).toHaveCount(0);
  await timer.getByRole("button", { name: "Cancel" }).click();
  await goTo(page, `#/automation/schedule/${PLAN_ID}`);
  await page
    .getByRole("dialog", { name: policy.name })
    .getByRole("button", { name: "Edit" })
    .click();
  const editor = page.getByRole("dialog", { name: "Edit " + policy.name });
  await expect(editor.getByLabel("Keep for")).toHaveValue("30");
  await expect(page).toHaveURL(
    new RegExp("/backups/plan/" + PLAN_ID + "/edit"),
  );
});

test("a copy of a plan starts switched off", async ({ page }) => {
  await openAt(page, `#/backups/plan/${PLAN_ID}`, {
    backupPoliciesOverride: [plan()],
    schedulesOverride: [scheduleOf(plan())],
  });
  await chooseMore(page, "Duplicate");
  const form = page.getByRole("dialog", { name: "New backup plan" });
  await expect(form.getByLabel("Name", { exact: true })).toHaveValue(
    "nightly config copy",
  );
  await expect(form.getByLabel("Files and folders")).toHaveValue(
    "/etc/hostname\n/etc/ssh",
  );
  await expect(form.getByLabel("Turn on after saving")).not.toBeChecked();
  await form.getByRole("button", { name: "Review plan" }).click();
  await fillUnlockDialog(page);
  await page
    .getByRole("dialog", { name: "Create nightly config copy?" })
    .getByRole("button", { name: "Create, paused" })
    .click();
  await expectClosed(
    page.getByRole("dialog", { name: "Create nightly config copy?" }),
    form,
  );
  // It is in the list that opens, whatever that was narrowed to before.
  await expect(page).toHaveURL(/#\/backups\/plans$/);
  await expect(
    page.locator("[data-row-id]").filter({ hasText: "nightly config copy" }),
  ).toBeVisible();
  expect(await sent(page, "backupPolicies")).toMatchObject([
    { enabled: false, name: "nightly config copy", retention_days: 30 },
  ]);
});

test("deletes exactly the old backups that were counted last", async ({
  page,
}) => {
  const other = plan({ name: "web", schedule_id: OTHER_PLAN_ID });
  await openAt(page, "#/backups/plans", {
    backupPoliciesOverride: [plan(), other],
    schedulesOverride: [scheduleOf(plan()), scheduleOf(other)],
  });
  await page.getByRole("button", { exact: true, name: "Clean up" }).click();
  const sheet = page.getByRole("dialog", { name: "Clean up old backups" });
  await expect(sheet).toContainText("3 backups are older than the plan keeps");
  await sheet.getByLabel("Plan").selectOption(PLAN_ID);
  await expect(sheet).toContainText("30 days, at least 7");

  // The list may have grown meanwhile, so the question counts once more.
  await answerWith(
    page,
    { method: "POST", path: /\/backup-policies\/prune$/ },
    { body: prunePreview(4), status: 200 },
  );
  await sheet.getByRole("button", { name: "Delete 3 backups" }).click();
  const question = page.getByRole("dialog", { name: "Delete 4 backups?" });
  await expect(question).toContainText("They cannot be restored afterwards.");
  await question.getByRole("button", { name: "Delete 4 backups" }).dblclick();
  await expect(question).toBeHidden();
  await expect(sheet).toContainText("3 backups removed");

  const asked = [
    ...(await sent(page, "backupPolicyPrunes")),
    ...(await answeredBodies<Record<string, unknown>>(page)),
  ];
  const deleting = asked.filter((request) => request.dry_run === false);
  expect(deleting).toEqual([
    {
      confirmed: true,
      dry_run: false,
      metadata_only: false,
      preview_hash: "c".repeat(64),
      schedule_id: PLAN_ID,
    },
  ]);
  expect(asked[0]).toEqual({
    confirmed: false,
    dry_run: true,
    metadata_only: false,
    preview_hash: null,
    schedule_id: null,
  });
});

test("a clean-up says that it reaches beyond the servers in view", async ({
  page,
}) => {
  await page.addInitScript(() =>
    window.localStorage.setItem(
      "vpsman.fleetViews",
      JSON.stringify({ query: "id:agent-sfo-01" }),
    ),
  );
  await openAt(page, "#/backups/plans", {
    backupPoliciesOverride: [plan()],
    schedulesOverride: [scheduleOf(plan())],
  });
  await page
    .getByRole("button", { exact: true, name: "Clean up all plans" })
    .click();
  const sheet = page.getByRole("dialog", { name: "Clean up old backups" });
  await expect(sheet).toContainText("Also for servers outside of the filter");
  await sheet.getByLabel("Plan").selectOption(PLAN_ID);
  await expect(sheet).not.toContainText("outside of the filter");
});

/** What the control plane finds when more has become old in the meantime. */
function prunePreview(count: number) {
  return {
    dry_run: true,
    metadata_only_requested: false,
    policies: [
      {
        cutoff_unix: 1_780_000_000,
        enabled: true,
        keep_last: 7,
        matched_rows: count,
        metadata_only: false,
        name: "nightly config",
        object_delete_attempted: false,
        object_delete_errors: [],
        object_keys: [],
        pruned_rows: 0,
        retention_days: 30,
        schedule_id: PLAN_ID,
        status: "dry_run",
      },
    ],
    preview_hash: "c".repeat(64),
  };
}

async function chooseMore(page: Page, action: string) {
  await page
    .getByRole("dialog", { name: "nightly config" })
    .getByRole("button", { exact: true, name: "More" })
    .click();
  await page.getByRole("menuitem", { exact: true, name: action }).click();
}
