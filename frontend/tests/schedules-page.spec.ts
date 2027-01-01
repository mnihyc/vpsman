import { expect, test, type Locator, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import type { ScheduleRecord } from "../src/types";
import { fillUnlockDialog } from "./support/consoleNavigation";
import { expectClosed, pageProblems } from "./support/pageChecks";
import {
  answerWith,
  chooseServers,
  holdRequests,
  goTo,
  openAt,
  requestCount,
} from "./support/runHelpers";
import { expectSigned, readsOf, sent, toast } from "./support/serverHelpers";

const HOUR_MS = 3_600_000;
const HOURLY = "51515151-6161-4717-8abc-defdefdefdef";
const CAPACITY = "52525252-1111-4717-8abc-defdefdefdef";
/** The mock gives this ID to everything that is created. */
const CREATED = "52525252-6161-4717-8abc-defdefdefdef";
const SAVED_COMMAND = "46464646-5656-4789-8abc-defdefdefdef";

test.describe.configure({ timeout: 60_000 });

const at = (ms: number) => new Date(Date.now() + ms).toISOString();

function schedule(over: Partial<ScheduleRecord> = {}): Partial<ScheduleRecord> {
  return {
    cadence_error: null,
    catch_up_limit: 1,
    catch_up_policy: "run_once",
    command_type: "shell_argv",
    created_at: at(-900 * HOUR_MS),
    cron_expr: "0 * * * *",
    definition_revision: 4,
    enabled: true,
    failure_count: 0,
    id: HOURLY,
    last_error: null,
    last_run_at: at(-HOUR_MS / 2),
    max_failures: 3,
    name: "edge-health-hourly",
    next_run_at: at(HOUR_MS / 2),
    next_runs: [at(HOUR_MS / 2), at(1.5 * HOUR_MS)],
    operation: { argv: ["uptime"], pty: false, type: "shell" },
    retry_delay_secs: 300,
    selector_expression: "id:agent-sfo-01",
    target_client_ids: ["agent-sfo-01"],
    timezone: "UTC",
    ...over,
  };
}

test("Run now cannot adopt a new command and target set while confirmation is open", async ({page}) => {
  await page.clock.install();
  await openAt(page, "#/automation/schedules", { schedulesOverride: [schedule()] });
  await choose(page, "edge-health-hourly", "Run now");
  const prompt = page.getByRole("dialog", { name: "Run edge-health-hourly now?" });
  await expect(prompt).toContainText("1 server");
  await answerWith(page, { method: "GET", path: /\/schedules$/ }, {
    status: 200, body: [schedule({
      definition_revision: 5, name: "different-command",
      operation: {type:"shell", argv:["date"], pty:false},
      target_client_ids: ["agent-sfo-01", "agent-fra-02"],
    })],
  });
  await page.clock.fastForward(31000);
  await expect(row(page,"different-command")).toBeAttached();
  await prompt.getByRole("button", { name: "Run on 1 server" }).click();
  await fillUnlockDialog(page);
  await expect(prompt).toContainText("The schedule changed");
  expect(await changes(page)).toEqual([]);
});

test("copies the fixed IDs even after the filter matches a different server", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openAt(page, "#/automation/schedules", {
    schedulesOverride: [
      schedule({
        selector_expression: "id:agent-nyc-03",
        target_client_ids: ["agent-sfo-01", "agent-fra-02"],
      }),
    ],
  });
  await row(page, "edge-health-hourly").getByRole("checkbox").first().check();
  const bar = page.getByRole("toolbar", { name: "Selection" });
  const copy = bar.getByRole("button", { name: "Copy fixed target IDs" });
  if (await copy.count()) await copy.click();
  else {
    await bar.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "Copy fixed target IDs" }).click();
  }
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("agent-sfo-01\nagent-fra-02");
});

test("creates a schedule from what was reviewed", async ({ page }) => {
  await openAt(page, "#/automation/schedules", { schedulesOverride: [] });
  await expect(page.getByText("No schedules yet")).toBeVisible();
  await page.getByRole("button", { name: "New schedule" }).first().click();
  const form = page.getByRole("dialog", { name: "New schedule" });
  const review = form.getByRole("button", { name: "Review schedule" });
  await review.click();
  await expect(form).toContainText("Enter a name");
  await expect(form).toContainText("Choose at least one server");
  await expect(form.getByLabel("Name")).toBeFocused();
  expect(await pageProblems(page)).toEqual([]);

  await form.getByLabel("Name").fill("printf check");
  await form.getByRole("button", { name: "Weekly" }).click();
  await form.getByRole("button", { name: "Friday" }).click();
  await form.getByLabel("Time", { exact: true }).fill("04:30");
  await expect(form).toContainText("Next runs, your time:");
  const command = form.getByLabel("Command", { exact: true });
  await command.fill("/usr/bin/printf 'unfinished");
  await review.click();
  await expect(command).toHaveAttribute("aria-invalid", "true");
  await command.fill(`/usr/bin/printf '%s %s' 'hello cron' tail`);
  await expect(form.getByRole("list", { name: "Arguments" })).toContainText(
    "hello cron",
  );
  await chooseServers(page, "country:US");
  await expect(form).toContainText("Saves the 2 servers that match now.");
  await form.getByLabel("Missed runs", { exact: true }).selectOption("run_all_limited");
  await form.getByLabel("At most at once").fill("4");
  await form.getByLabel("Pause after failed runs", { exact: true }).selectOption("after");
  await form.getByLabel("Failed runs in a row").fill("3");

  await review.click();
  await fillUnlockDialog(page);
  const dialog = page.getByRole("dialog", { name: "Create printf check?" });
  await expect(dialog).toContainText(
    "Runs on 2 servers every Monday and Friday at 04:30 UTC.",
  );
  await expect(dialog).toContainText("The first run is");
  await expect(dialog).toContainText("/usr/bin/printf '%s %s' 'hello cron' tail");
  await expect(dialog).toContainText("edge-sfo-01");
  await expect(dialog).toContainText("backup-nyc-03");
  await expect(dialog).toContainText(
    "Catches up on up to 4 missed runs at once, retries after 5 min, pauses after 3 failures in a row",
  );
  expect(await sent(page, "schedules")).toHaveLength(0);
  await dialog.getByRole("button", { name: "Create and turn on" }).dblclick();
  await expect(form).toBeHidden();
  await expect(toast(page)).toContainText("Schedule created");
  await expect(page).toHaveURL(/#\/automation\/schedules$/);
  await expect(grid(page)).toContainText("printf check");
  expect(await sent(page, "schedules")).toEqual([
    {
      catch_up_limit: 4,
      catch_up_policy: "run_all_limited",
      confirmed: true,
      cron_expr: "30 4 * * 1,5",
      enabled: true,
      event_argv_template: null,
      event_expression: null,
      max_failures: 2,
      max_timeout_secs: null,
      name: "printf check",
      operation: {
        argv: ["/usr/bin/printf", "%s %s", "hello cron", "tail"],
        pty: false,
        type: "shell",
      },
      privilege_assertion: expect.objectContaining({
        assertion_hex: expect.stringMatching(/^[0-9a-f]{64}$/),
      }),
      retry_delay_secs: 300,
      run_on: "all_at_once",
      selector_expression: "country:US",
      target_client_ids: ["agent-nyc-03", "agent-sfo-01"],
      timezone: "UTC",
      trigger_kind: "cron",
    },
  ]);
});

test("a script moves from Run into a timed job with its exact text, list and time limit", async ({
  page,
}) => {
  await openAt(page, "#/run");
  const run = page.getByRole("form", { name: "Run" });
  await run.getByRole("button", { name: "Script", exact: true }).click();
  const script = "  set -eu\nprintf '%s' 'preserve this text ' | wc -c\n";
  await run.getByLabel("Script", { exact: true }).fill(script);
  await chooseServers(page, "id:agent-sfo-01");
  await run.getByLabel("Time limit", { exact: true }).fill("2");
  await run.getByRole("button", { name: "Schedule", exact: true }).click();
  const form = page.getByRole("dialog", { name: "New schedule" });
  await expect(form.getByLabel("Script", { exact: true })).toHaveValue(script);
  await form.getByLabel("Name", { exact: true }).fill("Daily quota");
  await form.getByRole("button", { name: "Daily", exact: true }).click();
  await form.getByRole("button", { name: "Review schedule" }).click();
  await fillUnlockDialog(page);
  const review = page.getByRole("dialog", { name: "Create Daily quota?" });
  await expect(review).toContainText("preserve this text");
  await expect(review).toContainText("edge-sfo-01");
  expect(await sent(page, "schedules")).toHaveLength(0);
  await review.getByRole("button", { name: "Create and turn on" }).click();
  // The form is inert while the review is saving.
  await expect(review).toBeHidden();
  await expect(form).toBeHidden();
  const [submitted] = await sent<Record<string, unknown>>(page, "schedules");
  expect(submitted).toMatchObject({
    operation: { type: "shell_script", script },
    max_timeout_secs: 7200,
    selector_expression: "id:agent-sfo-01",
    target_client_ids: ["agent-sfo-01"],
  });
  expectSigned(submitted);
  await expect(run.getByLabel("Script", { exact: true })).toHaveValue(script);
});

test("a timed script stays editable and an alert still takes only arguments", async ({
  page,
}) => {
  const script = "# report\nset -eu\nuptime\n";
  await openAt(page, `#/automation/schedule/${HOURLY}`, {
    schedulesOverride: [
      schedule({
        command_type: "shell_script",
        operation: { type: "shell_script", script },
      }),
    ],
  });
  const sheet = page.getByRole("dialog", { name: "edge-health-hourly" });
  await expect(sheet).toContainText("# report");
  await expect(
    sheet.getByRole("button", { name: "Copy script" }),
  ).toBeAttached();
  await sheet.getByRole("button", { name: "Edit" }).click();
  const form = page.getByRole("dialog", { name: "Edit edge-health-hourly" });
  await expect(form.getByLabel("Script", { exact: true })).toHaveValue(script);
  await form.getByRole("button", { name: "When an alert changes" }).click();
  await expect(form.getByLabel("Script", { exact: true })).toHaveCount(0);
  await expect(form.getByLabel("Command", { exact: true })).toHaveValue("");
  await form.getByRole("button", { name: "At set times" }).click();
  await form.getByRole("button", { name: "Script", exact: true }).click();
  await expect(form.getByLabel("Script", { exact: true })).toHaveValue(script);
  expect(await pageProblems(page)).toEqual([]);
});

test("runs a saved command, at times only cron can express", async ({
  page,
}) => {
  await openAt(page, "#/automation/schedules");
  await page.getByRole("button", { name: "New schedule" }).click();
  const form = page.getByRole("dialog", { name: "New schedule" });
  await form.getByRole("button", { name: "Saved command" }).click();
  await form.getByLabel("Saved command", { exact: true }).selectOption(SAVED_COMMAND);
  await expect(form.getByLabel("Name")).toHaveValue("edge-health-check");
  await expect(form).toContainText("Runs uptime.");
  await chooseServers(page, "id:agent-sfo-01");
  await form.getByRole("button", { name: "Custom" }).click();
  const cron = form.getByLabel("Cron expression", { exact: true });
  await cron.fill("0 0 31 2 *");
  await expect(form).toContainText("so it would never run");
  await cron.fill("0 9 L * *");
  await expect(form).not.toContainText("so it would never run");
  await form.getByRole("button", { name: "Review schedule" }).click();
  await fillUnlockDialog(page);
  await page
    .getByRole("dialog", { name: "Create edge-health-check?" })
    .getByRole("button", { name: "Create and turn on" })
    .click();
  await expectClosed(
    page.getByRole("dialog", { name: "Create edge-health-check?" }),
    form,
  );
  expect(await sent(page, "schedules")).toMatchObject([
    {
      cron_expr: "0 9 L * *",
      name: "edge-health-check",
      operation: { argv: ["uptime"], pty: false, type: "shell" },
    },
  ]);
});

test("an edit keeps the saved servers until its filter is changed", async ({
  page,
}) => {
  await openAt(page, `#/automation/schedule/${HOURLY}`, {
    schedulesOverride: [
      // Another server has joined the tag since it was saved.
      schedule({ selector_expression: "country:US" }),
    ],
  });
  const sheet = page.getByRole("dialog", { name: "edge-health-hourly" });
  await sheet.getByRole("button", { exact: true, name: "Edit" }).click();
  const form = page.getByRole("dialog", { name: "Edit edge-health-hourly" });
  await expect(form).toContainText("Runs on the saved list of 1 server.");
  await expect(form).toContainText("The same filter now matches 2 servers.");
  await form.getByLabel("Name").fill("edge-health");

  // A review of older values never opens, however late its answer is.
  const review = form.getByRole("button", { name: "Review changes" });
  await review.click();
  await fillUnlockDialog(page);
  const dialog = page.getByRole("dialog", {
    name: "Save changes to edge-health-hourly?",
  });
  await expect(dialog).toContainText("edge-sfo-01");
  await expect(dialog).not.toContainText("backup-nyc-03");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await chooseServers(page, "country:DE");
  const release = await holdRequests(page, {
    method: "POST",
    path: /\/bulk\/resolve$/,
  });
  await review.click();
  await form.getByLabel("Name").fill("edge-health-2");
  await release();
  await expect(review).toBeEnabled();
  await page.waitForTimeout(300);
  await expect(dialog).toBeHidden();
  // Neither does the message of one that has failed.
  await answerWith(
    page,
    { method: "POST", path: /\/bulk\/resolve$/ },
    { body: { error: "x", message: "An older problem" }, status: 503 },
  );
  const releaseFailure = await holdRequests(page, {
    method: "POST",
    path: /\/bulk\/resolve$/,
  });
  await review.click();
  await form.getByLabel("Name").fill("edge-health-2 ");
  await releaseFailure();
  await page.waitForTimeout(300);
  await expect(form).not.toContainText("An older problem");

  await review.click();
  await expect(dialog).toContainText("New: core-fra-02");
  await expect(dialog).toContainText("No longer: edge-sfo-01");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expectClosed(dialog, form);
  const [change] = await changes(page);
  expect(change).toMatchObject({
    body: {
      confirmed: true,
      expected_definition_revision: 4,
      name: "edge-health-2",
      selector_expression: "country:DE",
      target_client_ids: ["agent-fra-02"],
    },
    method: "PUT",
    path: `/api/v1/schedules/${HOURLY}`,
  });
  expectSigned(change.body);
});

test("explains why a review or a save did not work", async ({ page }) => {
  await openAt(page, "#/automation/schedules", {
    schedulesOverride: [schedule()],
  });
  await choose(page, "edge-health-hourly", "Edit");
  const form = page.getByRole("dialog", { name: "Edit edge-health-hourly" });
  await chooseServers(page, "country:US");
  // The form asks which servers match, too. The refusal is for the review.
  await expect
    .poll(async () => (await sent(page, "bulkResolve")).at(-1))
    .toMatchObject({ selector_expression: "country:US" });
  await answerWith(
    page,
    { method: "POST", path: /\/bulk\/resolve$/ },
    {
      body: { error: "x", message: "Target inventory could not be read" },
      status: 503,
    },
  );
  const review = form.getByRole("button", { name: "Review changes" });
  await review.click();
  await fillUnlockDialog(page);
  await expect(form.getByRole("alert").last()).toContainText(
    "Target inventory could not be read",
  );

  await review.click();
  await answerWith(
    page,
    { method: "PUT", path: /\/schedules\// },
    { body: { error: "schedule_snapshot_stale" }, status: 409 },
  );
  const dialog = page.getByRole("dialog", { name: /^Save changes to/ });
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(
    page.getByRole("dialog", { name: "Discard your changes?" }),
  ).toBeVisible();
});

test("a copy of a schedule starts switched off", async ({ page }) => {
  await openAt(page, "#/automation/schedules", {
    schedulesOverride: [schedule()],
  });
  await choose(page, "edge-health-hourly", "Duplicate");
  const form = page.getByRole("dialog", { name: "New schedule" });
  await expect(form.getByLabel("Name")).toHaveValue("edge-health-hourly copy");
  await expect(form.getByLabel("Command", { exact: true })).toHaveValue(
    "uptime",
  );
  await expect(form.getByLabel("Turn on after saving")).not.toBeChecked();
  await form.getByRole("button", { name: "Review schedule" }).click();
  await fillUnlockDialog(page);
  await page
    .getByRole("dialog", { name: "Create edge-health-hourly copy?" })
    .getByRole("button", { name: "Create, paused" })
    .click();
  await expectClosed(
    page.getByRole("dialog", { name: "Create edge-health-hourly copy?" }),
    form,
  );
  expect(await sent(page, "schedules")).toMatchObject([
    { cron_expr: "0 * * * *", enabled: false, name: "edge-health-hourly copy" },
  ]);
});

test("brings saved server lists up to date with their filters", async ({
  page,
}) => {
  await openAt(page, "#/automation/schedules", {
    schedulesOverride: [
      schedule({
        selector_expression: "id:agent-sfo-01 || provider:alpha",
        target_client_ids: ["agent-sfo-01", "agent-fra-02"],
      }),
      schedule({
        enabled: false,
        id: CAPACITY,
        name: "us-capacity-hourly",
        selector_expression: "country:US",
        target_client_ids: ["agent-fra-02"],
      }),
    ],
  });
  const notice = page.getByText(
    "2 schedules still run on the servers saved with them.",
  );
  await expect(notice).toBeVisible();
  await page.getByRole("button", { exact: true, name: "Review" }).click();
  const dialog = page.getByRole("dialog", {
    name: "Update the servers of 2 schedules?",
  });
  const items = dialog.getByRole("listitem");
  await expect(items.filter({ hasText: "edge-health-hourly" })).toContainText(
    /2 servers now, 1 after.*Leaves: core-fra-02/s,
  );
  await expect(items.filter({ hasText: "us-capacity-hourly" })).toContainText(
    /1 server now, 2 after.*Joins: .*Leaves: core-fra-02/s,
  );
  // Every filter is resolved by the control plane, all in one request.
  expect(await requestCount(page, "POST", /\/bulk\/resolve-many$/)).toBe(1);
  const read = (await readsOf(page, "/api/v1/schedules")).length;
  await dialog.getByRole("button", { name: "Update 2 schedules" }).click();
  await fillUnlockDialog(page);
  await expect(dialog).toBeHidden();
  await expect(toast(page)).toContainText("Servers of 2 schedules updated");
  await expect(notice).toBeHidden();
  // The answer has the changed schedules, so the list is not read again.
  expect((await readsOf(page, "/api/v1/schedules")).length).toBe(read);
  const [change, ...more] = await changes(page);
  expect(more).toEqual([]);
  const signed = expect.objectContaining({
    assertion_hex: expect.stringMatching(/^[0-9a-f]{64}$/),
  });
  // Nothing but the server lists can change on this way.
  expect(change).toEqual({
    body: {
      confirmed: true,
      items: [
        {
          expected_definition_revision: expect.any(Number),
          privilege_assertion: signed,
          schedule_id: HOURLY,
        },
        {
          expected_definition_revision: expect.any(Number),
          privilege_assertion: signed,
          schedule_id: CAPACITY,
        },
      ],
    },
    method: "POST",
    path: "/api/v1/schedules/update-targets",
  });
});

test("keeps the schedules in the dialog that were refused an update", async ({
  page,
}) => {
  await openAt(page, "#/automation/schedules", {
    schedulesOverride: [
      schedule({ selector_expression: "country:US" }),
      schedule({
        id: CAPACITY,
        name: "us-capacity-hourly",
        selector_expression: "country:DE",
      }),
    ],
  });
  await page.getByRole("button", { exact: true, name: "Review" }).click();
  const dialog = page.getByRole("dialog", { name: /Update the servers of/ });
  await answerWith(
    page,
    { method: "POST", path: /\/schedules\/update-targets$/ },
    {
      body: {
        outcomes: [
          {
            error_code: "schedule_snapshot_stale",
            schedule_id: HOURLY,
            status: "rejected",
          },
          {
            schedule: {
              ...schedule({
                id: CAPACITY,
                name: "us-capacity-hourly",
                selector_expression: "country:DE",
                target_client_ids: ["agent-fra-02"],
              }),
              trigger_kind: "cron",
            },
            schedule_id: CAPACITY,
            status: "updated",
          },
        ],
      },
      status: 200,
    },
  );
  await dialog.getByRole("button", { name: "Update 2 schedules" }).click();
  await fillUnlockDialog(page);
  await expect(dialog).toContainText("1 of 2 updated. edge-health-hourly:");
  await expect(dialog.getByRole("listitem")).toHaveCount(1);
  await dialog.getByRole("button", { name: "Try again" }).click();
  await expect(dialog).toBeHidden();
  expect((await changes(page)).at(-1)?.body.items).toHaveLength(1);
});

test("pauses, resumes, runs and deletes a schedule", async ({ page }) => {
  await openAt(page, "#/automation/schedules", {
    schedulesOverride: [schedule()],
  });
  await choose(page, "edge-health-hourly", "Pause");
  await fillUnlockDialog(page);
  await expect(toast(page)).toContainText("edge-health-hourly paused");
  await expect(row(page, "edge-health-hourly")).toContainText("Paused");
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expect(row(page, "edge-health-hourly")).toContainText("On");

  await choose(page, "edge-health-hourly", "Pause until");
  const pause = page.getByRole("dialog", { name: "Pause edge-health-hourly" });
  await pause.getByLabel("Until").fill("2031-06-04T09:30");
  await pause.getByLabel("Reason").fill("Customer maintenance");
  await pause.getByRole("button", { name: /^Pause until/ }).click();
  await expect(pause).toBeHidden();
  await expect(row(page, "edge-health-hourly")).toContainText("Paused until");

  await choose(page, "edge-health-hourly", "Run now");
  const run = page.getByRole("dialog", { name: "Run edge-health-hourly now?" });
  await expect(run).toContainText("Its usual times stay as they are.");
  await run.getByRole("button", { name: "Run on 1 server" }).dblclick();
  await expect(run).toBeHidden();
  await expect(toast(page)).toContainText(
    "edge-health-hourly started on 1 server",
  );

  await choose(page, "edge-health-hourly", "Delete");
  const remove = page.getByRole("dialog", {
    name: "Delete edge-health-hourly?",
  });
  await remove.getByRole("button", { name: "Delete schedule" }).click();
  await expect(page.getByText("No schedules yet")).toBeVisible();

  const all = await changes(page);
  const path = `/api/v1/schedules/${HOURLY}`;
  expect(all.map((change) => `${change.method} ${change.path}`)).toEqual([
    `POST ${path}/disable`,
    `POST ${path}/enable`,
    `POST ${path}/defer`,
    `POST ${path}/apply-now`,
    `DELETE ${path}`,
  ]);
  for (const { body } of all) {
    expect(body.confirmed).toBe(true);
    expectSigned(body);
  }
  // Each change is made to the revision the one before has left.
  expect(all.map(({ body }) => body.expected_definition_revision)).toEqual([
    4, 5, 6, 7, 7,
  ]);
  expect(all[2].body).toMatchObject({
    deferred_until: expect.stringMatching(/^2031-06-0[345]T/),
    reason: "Customer maintenance",
  });
  expect(JSON.stringify(all)).not.toContain("local-super-password");
});

test("asks before a resume that starts a missed run at once", async ({
  page,
}) => {
  await openAt(page, `#/automation/schedule/${HOURLY}`, {
    schedulesOverride: [
      schedule({ enabled: false, next_run_at: at(-2 * HOUR_MS) }),
    ],
  });
  const sheet = page.getByRole("dialog", { name: "edge-health-hourly" });
  await sheet.getByRole("button", { exact: true, name: "Resume" }).click();
  const question = page.getByRole("dialog", {
    name: "Resume edge-health-hourly?",
  });
  await expect(question).toContainText(
    "A run was due 2 h ago and has not happened, so it starts on 1 server right away.",
  );
  expect(await changes(page)).toEqual([]);
  await question.getByRole("button", { name: "Resume and run" }).click();
  await fillUnlockDialog(page);
  await expect(question).toBeHidden();
  expect(await changes(page)).toMatchObject([
    { path: `/api/v1/schedules/${HOURLY}/enable` },
  ]);
});

test("reacts to alerts, with a command the control plane has filled in", async ({
  page,
}) => {
  await openAt(page, "#/automation/schedules/new", { schedulesOverride: [] });
  const form = page.getByRole("dialog", { name: "New schedule" });
  await form.getByLabel("Name").fill("traffic mitigation");
  await form.getByRole("button", { name: "When an alert changes" }).click();
  await form.getByRole("button", { name: "Use an example" }).click();
  await page.getByRole("menuitem", { name: /Traffic alert triggered/ }).click();
  await expect(form.getByRole("textbox", { name: "Which alerts" })).toContainText(
    "alert.triggered && alert.category:traffic",
  );
  await chooseServers(page, "country:US");
  const command = form.getByLabel("Command", { exact: true });
  const review = form.getByRole("button", { name: "Review schedule" });
  await command.fill("[IF alert.triggered]");
  await review.click();
  await expect(form).toContainText(/program/i);
  await expect(command).toHaveAttribute("aria-invalid", "true");
  await form.getByRole("button", { name: "Use an alert summary" }).click();
  await form.getByLabel("Time limit").fill("2");
  await review.click();
  await fillUnlockDialog(page);

  const dialog = page.getByRole("dialog", {
    name: "Create traffic mitigation?",
  });
  await expect(dialog).toContainText(
    "Runs when an alert changes, on the server that raised it",
  );
  await expect(dialog).toContainText("It starts listening right away.");
  await expect(dialog).toContainText("When it starts");
  await expect(dialog).toContainText("Traffic policy threshold reached");
  await expect(dialog).toContainText("Never pauses, time limit 2 min");
  await dialog.getByRole("button", { name: "Create and turn on" }).click();
  await expectClosed(dialog, form);

  const [request] = await sent(page, "schedules");
  expect(request).toMatchObject({
    catch_up_limit: null,
    catch_up_policy: null,
    cron_expr: null,
    enabled: true,
    event_expression: "alert.triggered && alert.category:traffic",
    max_failures: -1,
    max_timeout_secs: 120,
    operation: null,
    retry_delay_secs: null,
    run_on: "triggered_only",
    selector_expression: "country:US",
    timezone: null,
    trigger_kind: "event",
  });
  expect(request.event_argv_template).toEqual([
    "/usr/bin/printf",
    "%s\\n",
    "[{event.kind}] {alert.title} · {alert.category}/{alert.severity} · episode {alert.id} generation {alert.trigger_generation}",
  ]);
  expect((await sent(page, "scheduleEventPreviews")).at(-1)).toMatchObject({
    event_argv_template: request.event_argv_template,
    event_expression: request.event_expression,
  });
  // The mock rebuilds the signed text by itself, as the control plane does.
  expect((await sent(page, "schedulePrivilegeChecks")).at(-1)).toMatchObject({
    approved: true,
    intent: {
      action: "schedule.create",
      max_timeout_secs: 120,
      operation_payload_hash: hashOf(request.event_argv_template),
    },
  });

  // It runs by itself only, so "Run now" is not offered.
  await expect(row(page, "traffic mitigation")).toContainText(
    "Waiting for an alert",
  );
  await openMenu(page, "traffic mitigation");
  await expect(
    page.getByRole("menuitem", { exact: true, name: "Run now" }),
  ).toHaveCount(0);
  await page.getByRole("menuitem", { exact: true, name: "Edit" }).click();

  // A script keeps its line breaks on the way to the server.
  const edit = page.getByRole("dialog", { name: "Edit traffic mitigation" });
  const script = '# quota\n/usr/local/bin/quota-limit "$1"\n';
  await edit
    .getByLabel("Command", { exact: true })
    .fill(`/bin/sh -eu -c '${script}' -- '{event.kind}'`);
  await edit.getByRole("button", { name: "Review changes" }).click();
  const save = page.getByRole("dialog", { name: /^Save changes to/ });
  await save.getByRole("button", { name: "Save changes" }).click();
  await expectClosed(save, edit);
  const argv = ["/bin/sh", "-eu", "-c", script, "--", "{event.kind}"];
  expect((await changes(page)).at(-1)?.body.event_argv_template).toEqual(argv);
  expect((await sent(page, "schedulePrivilegeChecks")).at(-1)).toMatchObject({
    approved: true,
    intent: { operation_payload_hash: hashOf(argv) },
  });

  // Without a command it still tells when it would have run.
  await choose(page, "traffic mitigation", "Edit");
  await edit.getByRole("button", { name: "Nothing (test)" }).click();
  await edit.getByLabel("Time limit").fill("");
  await edit.getByRole("button", { name: "Review changes" }).click();
  await expect(save).toContainText("Nothing (test)");
  await save.getByRole("button", { name: "Save changes" }).click();
  await expectClosed(save, edit);
  expect((await changes(page)).at(-1)?.body).toMatchObject({
    event_argv_template: null,
    max_timeout_secs: null,
  });
  const check = (await sent(page, "schedulePrivilegeChecks")).at(-1) as {
    approved: boolean;
    intent: Record<string, unknown>;
  };
  expect(check).toMatchObject({
    approved: true,
    intent: {
      action: "schedule.update",
      operation_payload_hash: hashOf(["/bin/true"]),
      schedule_id: CREATED,
    },
  });
  expect(check.intent).not.toHaveProperty("max_timeout_secs");
});

test("an alert schedule needs to see all alerts", async ({ page }) => {
  await openAt(page, "#/automation/schedules/new", {
    operatorRoleOverride: "operator",
    operatorScopesOverride: [
      "fleet:read",
      "jobs:write",
      "schedules:read",
      "schedules:write",
      "templates:read",
    ],
  });
  const form = page.getByRole("dialog", { name: "New schedule" });
  await expect(
    form.getByRole("button", { name: "When an alert changes" }),
  ).toBeDisabled();
  await expect(form).toContainText(
    "It needs permission to read servers and backups",
  );
});

test("what cannot run anymore can still be paused, repaired and deleted", async ({
  page,
}) => {
  await openAt(page, "#/automation/schedules", {
    schedulesOverride: [
      schedule({
        command_type: "invalid_operation",
        last_error: "schedule_operation_invalid",
        name: "broken command",
        operation: null,
        operation_error: "schedule_operation_invalid",
        operation_payload_hash: "a".repeat(64),
      }),
      schedule({
        cadence_error: "schedule_cron_no_future_occurrence",
        cron_expr: "0 0 31 2 *",
        id: CAPACITY,
        name: "impossible date",
        next_run_at: "",
        next_runs: [],
      }),
    ],
  });
  await expect(page.getByText("2 schedules, 2 need attention")).toBeVisible();
  await expect(row(page, "broken command")).toContainText("Needs repair");
  await expect(row(page, "impossible date")).toContainText("Never runs");
  const expectOffered = async (offered: Record<string, boolean>) => {
    for (const [name, possible] of Object.entries(offered)) {
      // Behind the name of an entry that is off comes the reason.
      const item = page.getByRole("menuitem", {
        name: new RegExp(`^${name}(?! until)`),
      });
      await (possible
        ? expect(item).not.toHaveAttribute("aria-disabled", "true")
        : expect(item).toHaveAttribute("aria-disabled", "true"));
    }
  };
  await openMenu(page, "broken command");
  await expectOffered({
    Delete: true,
    Edit: true,
    Pause: true,
    "Pause until": false,
    "Run now": false,
  });
  await page.keyboard.press("Escape");
  // Its time is wrong, but the command itself is fine.
  await openMenu(page, "impossible date");
  await expectOffered({ Edit: true, Pause: true, "Run now": true });
  await page.keyboard.press("Escape");

  await choose(page, "broken command", "Pause");
  await fillUnlockDialog(page);
  await expect(toast(page)).toContainText("broken command paused");
  await expect(row(page, "broken command")).toContainText("Needs repair");
});

test("shows how the last run ended, also without a set time", async ({
  page,
}) => {
  const ends = {
    completed: null,
    failed: "Failed",
    running: "Running",
    skipped: "Skipped",
  };
  await openAt(page, "#/automation/schedules", {
    schedulesOverride: Object.keys(ends).map((status) =>
      schedule({
        event_argv_template: ["/bin/true"],
        event_armed_at: at(-HOUR_MS),
        event_expression: "alert.triggered",
        failure_count: status === "failed" ? 3 : 0,
        id: `51515151-0000-4717-8abc-${status.padEnd(12, "0").replace(/[^0-9a-f]/g, "0")}`,
        last_job_completed_at: status === "running" ? null : at(-HOUR_MS),
        last_job_created_at: at(-HOUR_MS),
        last_job_id: "55555555-aaaa-4bbb-8ccc-dddddddddddd",
        last_job_status: status,
        last_run_at: null,
        max_failures: -1,
        name: `event ${status}`,
        operation: null,
        trigger_kind: "event",
      } as Partial<ScheduleRecord>),
    ),
  });
  for (const [status, label] of Object.entries(ends)) {
    const line = row(page, `event ${status}`);
    await expect(line).toContainText("1 h ago");
    await expect(line).not.toContainText(/never/i);
    if (label) await expect(line).toContainText(label);
  }
  await expect(row(page, "event failed")).toContainText(
    "3 failed runs in a row",
  );
});

test("the list says when, what, how it ended and where, and runs it from the row", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "a phone shows the same as cards");
  await page.setViewportSize({ width: 1440, height: 900 });
  await openAt(page, "#/automation/schedules", {
    schedulesOverride: [
      schedule({
        last_job_completed_at: at(-HOUR_MS),
        last_job_created_at: at(-HOUR_MS),
        last_job_id: "55555555-aaaa-4bbb-8ccc-dddddddddddd",
        last_job_status: "completed",
        selector_expression: "country:US",
        target_client_ids: ["agent-nyc-03", "agent-sfo-01"],
      } as Partial<ScheduleRecord>),
      schedule({
        enabled: false,
        event_argv_template: ["/bin/true"],
        event_armed_at: at(-HOUR_MS),
        event_expression: "alert.triggered",
        id: CAPACITY,
        name: "on an alert",
        operation: null,
        trigger_kind: "event",
      } as Partial<ScheduleRecord>),
    ],
  });
  const line = row(page, "edge-health-hourly");
  for (const text of ["0 * * * *", "uptime", "Command", "Succeeded", "1 h ago"]) {
    await expect(line).toContainText(text);
  }
  await expect(line).toContainText("2 servers");
  await expect(line).toContainText("edge-sfo-01");
  await expect(row(page, "on an alert")).toContainText("alert.triggered");

  // How many there are behind each filter is known before choosing it.
  const filters = page.getByRole("group", { name: "Show" });
  await expect(filters.getByRole("button")).toHaveText([
    "All2",
    "On1",
    "Paused1",
    "Needs attention0",
  ]);
  await page.getByLabel("Trigger", { exact: true }).selectOption("event");
  await expect(row(page, "edge-health-hourly")).toHaveCount(0);
  await expect(filters.getByRole("button")).toHaveText([
    "All1",
    "On0",
    "Paused1",
    "Needs attention0",
  ]);
  await page.getByLabel("Trigger", { exact: true }).selectOption("");

  await line.getByRole("button", { name: /^Run now/ }).click();
  await expect(
    page.getByRole("dialog", { name: "Run edge-health-hourly now?" }),
  ).toBeVisible();
});

test("search and filters outlast an opened schedule and a look at another page", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the rules do not depend on the width");
  await openAt(page, "#/automation/schedules", {
    schedulesOverride: [
      schedule(),
      schedule({ id: CAPACITY, name: "capacity-daily" }),
    ],
  });
  const search = page.getByPlaceholder("Filter by name, command or server");
  await search.fill("health");
  await page.getByLabel("Trigger", { exact: true }).selectOption("cron");
  await expect(row(page, "capacity-daily")).toHaveCount(0);
  const kept = async () => {
    await expect(search).toHaveValue("health");
    await expect(page.getByLabel("Trigger", { exact: true })).toHaveValue(
      "cron",
    );
    await expect(row(page, "capacity-daily")).toHaveCount(0);
  };
  await row(page, "edge-health-hourly").getByRole("link").first().click();
  await expect(
    page.getByRole("dialog", { name: "edge-health-hourly" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await kept();
  await goTo(page, "#/automation/os-updates");
  await goTo(page, "#/automation/schedules");
  await kept();
});

test("a new schedule is there whatever was listed, and closing the form changes nothing", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the rules do not depend on the width");
  await openAt(page, "#/automation/schedules/paused");
  await expect(row(page, "edge-health-hourly")).toHaveCount(0);
  const form = page.getByRole("dialog", { name: "New schedule" });
  const start = () =>
    page.getByRole("button", { name: "New schedule" }).first().click();
  await start();
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(form).toHaveCount(0);
  await expect(page).toHaveURL(/#\/automation\/schedules\/paused$/);

  await start();
  await form.getByLabel("Name").fill("clock check");
  await form.getByLabel("Command", { exact: true }).fill("/usr/bin/date");
  await chooseServers(page, "country:US");
  await form.getByRole("button", { name: "Review schedule" }).click();
  await fillUnlockDialog(page);
  await page
    .getByRole("dialog", { name: "Create clock check?" })
    .getByRole("button", { name: "Create and turn on" })
    .click();
  await expect(form).toHaveCount(0);
  await expect(row(page, "clock check")).toBeVisible();
  await expect(page).toHaveURL(/#\/automation\/schedules$/);

  // An editor opened from a row leads back to the same part of the list.
  await page.getByRole("button", { name: /^On/ }).click();
  await expect(page).toHaveURL(/#\/automation\/schedules\/on$/);
  await choose(page, "clock check", "Edit");
  const editor = page.getByRole("dialog", { name: "Edit clock check" });
  await editor.getByRole("button", { name: "Cancel" }).click();
  await expect(editor).toHaveCount(0);
  await expect(page).toHaveURL(/#\/automation\/schedules\/on$/);

  // A copy starts paused, so it is not in this part, and was not searched for.
  const search = page.getByPlaceholder("Filter by name, command or server");
  await search.fill("clock check");
  await choose(page, "clock check", "Duplicate");
  await form.getByRole("button", { name: "Review schedule" }).click();
  await page
    .getByRole("dialog", { name: "Create clock check copy?" })
    .getByRole("button", { name: "Create, paused" })
    .click();
  await expect(form).toHaveCount(0);
  await expect(row(page, "clock check copy")).toBeVisible();
  await expect(search).toHaveValue("");
  await expect(page).toHaveURL(/#\/automation\/schedules$/);
});

test("a look at another timing, trigger or kind of command loses nothing", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the rules do not depend on the width");
  await openAt(page, "#/automation/schedules/new", { schedulesOverride: [] });
  const form = page.getByRole("dialog", { name: "New schedule" });
  const pick = (name: string) =>
    form.getByRole("button", { exact: true, name }).click();
  const time = form.getByLabel("Time", { exact: true });
  const cron = form.getByLabel("Cron expression", { exact: true });
  const command = form.getByLabel("Command", { exact: true });
  const script = form.getByLabel("Script", { exact: true });

  // The days belong to the week, the time of day to all of them.
  await pick("Weekly");
  await pick("Friday");
  await time.fill("04:30");
  await pick("Monthly");
  await expect(time).toHaveValue("04:30");
  await form.getByLabel("Day of the month").selectOption("15");
  await pick("Weekly");
  await expect(
    form.getByRole("button", { exact: true, name: "Friday" }),
  ).toHaveAttribute("aria-pressed", "true");
  await pick("Monthly");
  await expect(form.getByLabel("Day of the month")).toHaveValue("15");
  await pick("Custom");
  await cron.fill("0 9 L * *");
  await pick("Interval");
  await pick("Daily");
  await pick("Custom");
  await expect(cron).toHaveValue("0 9 L * *");

  // The command is taken along into the script; what is written stays apart.
  await command.fill("uptime -p");
  await pick("Script");
  await expect(script).toHaveValue("uptime -p");
  await script.fill("set -eu\nuptime -p");
  await pick("When an alert changes");
  await expect(command).toHaveValue("uptime -p");
  await pick("Nothing (test)");
  await pick("At set times");
  await expect(script).toHaveValue("set -eu\nuptime -p");
  await expect(cron).toHaveValue("0 9 L * *");
  await pick("When an alert changes");
  await expect(
    form.getByRole("button", { exact: true, name: "Nothing (test)" }),
  ).toHaveAttribute("aria-pressed", "true");
  await pick("At set times");

  // A saved command is a good start for one of its own.
  await pick("Command");
  await command.fill("");
  await pick("Saved command");
  await form
    .getByLabel("Saved command", { exact: true })
    .selectOption(SAVED_COMMAND);
  await pick("Command");
  await expect(command).toHaveValue("uptime");
  await pick("Saved command");
  await expect(form.getByLabel("Saved command", { exact: true })).toHaveValue(
    SAVED_COMMAND,
  );
});

test("looking around in the form is nothing to discard", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the rules do not depend on the width");
  await openAt(page, `#/automation/schedule/${HOURLY}/edit`, {
    schedulesOverride: [schedule()],
  });
  const form = page.getByRole("dialog", { name: "Edit edge-health-hourly" });
  for (const name of ["Script", "When an alert changes", "At set times", "Command"]) {
    await form.getByRole("button", { exact: true, name }).click();
  }
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByText("Discard your changes?")).toHaveCount(0);
});

const manySchedules = () =>
  Array.from({ length: 1_001 }, (_, index) =>
    schedule({
      enabled: false,
      id: `51515151-6161-4717-8abc-${String(index).padStart(12, "0")}`,
      name: `bounded ${index}`,
    }),
  );

test("a link to a paused schedule beyond the first thousand opens it", async ({
  page,
}) => {
  const schedulesOverride = manySchedules();
  await openAt(page, `#/automation/schedule/${schedulesOverride[1000].id}`, {
    schedulesOverride,
  });
  const sheet = page.getByRole("dialog", { name: "bounded 1000" });
  await expect(sheet).toBeVisible();
  expect(
    (await readsOf(page, "/api/v1/schedules")).map((q) =>
      new URLSearchParams(q).get("after_id"),
    ),
  ).toEqual([null, schedulesOverride[999].id]);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(page.getByText(/^1001 schedules/).first()).toBeVisible();
});

test("a full last page counts exactly and an unavailable link offers recovery", async ({
  page,
}) => {
  await openAt(page, `#/automation/schedule/${HOURLY}`, {
    schedulesOverride: manySchedules().slice(0, 1000),
  });
  await expect(page.getByText("Schedule not found")).toBeVisible();
  await answerWith(
    page,
    { method: "GET", path: /\/schedules$/ },
    { status: 200, body: [schedule()] },
  );
  await page.getByRole("button", { name: "Refresh schedules" }).click();
  await expect(
    page.getByRole("dialog", { name: "edge-health-hourly" }),
  ).toBeVisible();
});

test("a failed continuation never replaces the complete list with only the first page", async ({
  page,
}) => {
  const schedulesOverride = manySchedules();
  await openAt(page, "#/settings/account", { schedulesOverride });
  const get = { method: "GET", path: /\/schedules$/ };
  await answerWith(page, get, {
    status: 503,
    body: { error: "unavailable", message: "Busy" },
  });
  await answerWith(page, get, {
    status: 200,
    body: schedulesOverride.slice(0, 1000),
  });
  await goTo(page, "#/automation/schedules");
  await expect(page.getByText("Cannot load the schedules")).toBeVisible();
  await expect(grid(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText(/^1001 schedules/).first()).toBeVisible();
});

test("a write-only scheduler can create without reading other schedules", async ({
  page,
}) => {
  await openAt(page, "#/automation/schedules", {
    operatorRoleOverride: "operator",
    operatorScopesOverride: ["fleet:read", "schedules:write"],
  });
  await expect(
    page.getByText("Your account may not read schedules"),
  ).toBeVisible();
  await page.getByRole("button", { name: "New schedule" }).click();
  await expect(
    page.getByRole("dialog", { name: "New schedule" }),
  ).toBeVisible();
  expect(await readsOf(page, "/api/v1/schedules")).toEqual([]);
});

/* Helpers ------------------------------------------------------------------- */

type Change = { body: Record<string, unknown>; method: string; path: string };

/** Everything that was changed about existing schedules, in order. */
function changes(page: Page): Promise<Change[]> {
  return sent<Change>(page, "scheduleActions");
}

function grid(page: Page): Locator {
  return page.getByRole("group", { name: "Schedules data grid" });
}

function row(page: Page, name: string): Locator {
  return grid(page).locator("[data-row-id]").filter({ hasText: name });
}

async function openMenu(page: Page, name: string) {
  await row(page, name)
    .getByRole("button", { name: /^Actions for / })
    .click();
}

async function choose(page: Page, name: string, action: string) {
  await openMenu(page, name);
  await page.getByRole("menuitem", { exact: true, name: action }).click();
}

function hashOf(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
