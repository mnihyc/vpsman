import { expect, test, type Page } from "@playwright/test";
import type { CommandTemplateRecord } from "../src/types";
import {
  answerWith,
  chooseServers,
  goTo,
  openAt,
  postedBodies,
  recordPosts,
  requestCount,
  runButton,
} from "./support/runHelpers";

const SAVED_ID = "46464646-5656-4789-8abc-defdefdefdef";
const SAVE = /^\/api\/v1\/command-templates$/;

/** Beside the form, or alone on its page on a small screen. */
const savedList = (page: Page) =>
  page.getByRole("region", { name: "Saved commands" });

async function choose(page: Page, action: string) {
  await savedList(page)
    .getByRole("button", { name: "Actions for edge-health-check" })
    .click();
  await page.getByRole("menuitem", { name: action }).click();
}

test("a saved command fills in the form and its servers", async ({
  isMobile,
  page,
}) => {
  // The former page of saved commands leads here.
  await openAt(page, "#/automation/runbooks");
  await expect(page).toHaveURL(/#\/run\/saved$/);
  const own = savedList(page).getByRole("button", {
    name: /^edge-health-check/,
  });
  await expect(own).toContainText("provider:alpha");
  await expect(own).toContainText("uptime");
  await own.click();
  if (isMobile) await expect(savedList(page)).toBeHidden();
  else await expect(own).toHaveAttribute("aria-current", "true");
  await expect(page.getByLabel("Command", { exact: true })).toHaveValue(
    "uptime",
  );
  await expect(
    page.getByRole("button", { exact: true, name: "Servers" }),
  ).toContainText("1 server");
  const limit = page.getByLabel("Time limit", { exact: true });
  await expect(limit).toHaveValue("30");
  await expect(
    page.locator(".durationInput", { has: limit }).getByLabel("Unit"),
  ).toHaveValue("seconds");
  await expect(runButton(page)).toHaveText("Review run on 1 server");
});

test("scheduling a saved command carries the server filter and time limit, both editable", async ({
  page,
}) => {
  await openAt(page, "#/run/saved");
  await choose(page, "Schedule");
  const editor = page.getByRole("dialog", { name: "New schedule" });
  await expect(editor.getByLabel("Name", { exact: true })).toHaveValue(
    "edge-health-check",
  );
  await expect(
    editor.getByRole("button", { name: "Servers", exact: true }),
  ).toContainText("1 server");
  await expect(editor.locator(".serverPickerChips")).toContainText(
    "provider:alpha",
  );
  const limit = editor.getByRole("spinbutton", {
    name: "Time limit (optional)",
  });
  await expect(limit).toHaveValue("30");
  await limit.fill("45");
  // Folded, the part still says what is set in it.
  const options = editor.getByText(/^Missed and failed runs/);
  await options.click();
  await expect(options).toContainText("time limit 45 s");
});

test("looking for a saved command keeps what was typed", async ({
  isMobile,
  page,
}) => {
  await openAt(page, "#/run");
  const command = page.getByLabel("Command", { exact: true });
  await command.fill("systemctl status nginx");
  const visit = (name: string) =>
    page
      .getByRole("navigation", { exact: true, name: isMobile ? "Run" : "Main" })
      .getByRole("link", { exact: true, name })
      .click();
  await visit("Saved commands");
  await expect(page).toHaveURL(/#\/run\/saved$/);
  const list = savedList(page);
  const search = list.getByLabel("Find a saved command");
  if (isMobile) await expect(command).toHaveCount(0);
  else {
    // The form stands beside the list, with everything in it.
    await expect(search).toBeFocused();
    await expect(command).toHaveValue("systemctl status nginx");
  }
  // Enter there searches and runs nothing.
  await search.fill("edge-health");
  await search.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    list.getByRole("button", { name: /^Default shell command/ }),
  ).toHaveCount(0);
  await visit("Command");
  await expect(command).toHaveValue("systemctl status nginx");

  // Using one replaces the draft, and Back brings the draft back.
  await visit("Saved commands");
  await expect(search).toHaveValue("edge-health");
  await list.getByRole("button", { name: /^edge-health-check/ }).click();
  await expect(command).toHaveValue("uptime");
  await page.goBack();
  if (isMobile) {
    await expect(list).toBeVisible();
    await page.goBack();
  }
  await expect(command).toHaveValue("systemctl status nginx");
});

test("the page of the saved commands says what each one is and for whom", async ({
  page,
}) => {
  await openAt(page, "#/run/saved");
  const list = savedList(page);
  const own = list.getByRole("button", { name: /^edge-health-check/ });
  await expect(own).toContainText("Command, at most 30 s, changed");
  await list.getByRole("button", { name: "Built in 1" }).click();
  await expect(own).toHaveCount(0);
  await expect(
    list.getByRole("button", { name: /^Default shell command/ }),
  ).toBeVisible();
  await list.getByRole("button", { name: "Own 1" }).click();
  // A schedule for it is one click away.
  await list
    .getByRole("button", { name: "Schedule edge-health-check" })
    .click();
  await expect(
    page
      .getByRole("dialog", { name: "New schedule" })
      .getByLabel("Name", { exact: true }),
  ).toHaveValue("edge-health-check");
});

test("a saved command is still in use after a look at another kind of job", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the rules do not depend on the width");
  await openAt(page, "#/run");
  const run = page.getByRole("form", { name: "Run" });
  await savedList(page)
    .getByRole("button", { name: /^edge-health-check/ })
    .click();
  await expect(
    page.getByRole("button", { name: "Save changes" }),
  ).toBeVisible();
  const limit = run.getByLabel("Time limit", { exact: true });
  await run.getByRole("button", { exact: true, name: "Backup" }).click();
  // Its limit was meant for that command only, and it is not a backup.
  await expect(limit).toHaveValue("1");
  await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(
    0,
  );
  await run.getByRole("button", { exact: true, name: "Command" }).click();
  await expect(run.getByLabel("Command", { exact: true })).toHaveValue(
    "uptime",
  );
  await expect(limit).toHaveValue("30");
  await expect(
    page.getByRole("button", { name: "Save changes" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Save as new" })).toBeVisible();
});

test("a saved command takes the order chosen for it, and nothing of a draft typed before", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the rules do not depend on width");
  await openAt(page, "#/run/saved");
  const run = page.getByRole("form", { name: "Run" });
  const command = run.getByLabel("Command", { exact: true });
  const button = (name: string) =>
    run.getByRole("button", { exact: true, name });
  const use = (name: string) =>
    savedList(page)
      .getByRole("button", { name: new RegExp(`^${name}`) })
      .click();
  // Nothing was typed yet: servers and order are for what comes now.
  await chooseServers(page, "id:agent-sfo-01 || id:agent-fra-02");
  await button("In stages").click();
  await use("Default shell command");
  await expect(command).toHaveValue("/usr/bin/uptime");
  await expect(button("In stages")).toHaveAttribute("aria-pressed", "true");
  await expect(runButton(page)).toHaveText("Review run on 2 servers");

  // A script of one's own is another draft. It waits in the step before.
  await button("Script").click();
  await run.getByLabel("Script", { exact: true }).fill("set -eu\ngit pull");
  await use("Default shell command");
  await expect(command).toHaveValue("/usr/bin/uptime");
  await expect(button("All at once")).toHaveAttribute("aria-pressed", "true");
  await expect(runButton(page)).toHaveText("Review run on 2 servers");
  await button("Script").click();
  await expect(run.getByLabel("Script", { exact: true })).not.toHaveValue(
    /git pull/,
  );
  await page.goBack();
  await expect(run.getByLabel("Script", { exact: true })).toHaveValue(
    "set -eu\ngit pull",
  );
  await expect(button("In stages")).toHaveAttribute("aria-pressed", "true");
});

test("saving keeps the command with its time limit and servers", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "saving does not depend on the width");
  await openAt(page, "#/run/saved");
  await savedList(page)
    .getByRole("button", { name: /^edge-health-check/ })
    .click();
  await recordPosts(page, SAVE);
  const command = page.getByLabel("Command", { exact: true });
  const save = page.getByRole("button", { name: "Save changes" });
  const limit = page.getByLabel("Time limit", { exact: true });
  await expect(save).toBeDisabled();
  await save.hover();
  const why = page.locator(".tooltip");
  await expect(why).toHaveText("Nothing has changed");
  await limit.fill("45");
  await expect(save).toBeEnabled();
  await expect(why).toHaveCount(0);
  // Nobody points at it any more when it is off again.
  await page.mouse.move(0, 0);
  await limit.fill("30");
  await expect(save).toBeDisabled();
  await expect(why).toHaveCount(0);
  await command.fill("uptime --pretty");
  await save.click();
  await expect
    .poll(() => postedBodies(page))
    .toEqual([
      expect.objectContaining({
        defaults: expect.objectContaining({ max_timeout_secs: 30 }),
        name: "edge-health-check",
        operation: { argv: ["uptime", "--pretty"], pty: false, type: "shell" },
        scope_kind: "tag",
        scope_value: "provider:alpha",
      }),
    ]);
});

test("a rename moves the exact version in one request", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the rules do not depend on the width");
  await openAt(page, "#/run/saved");
  await recordPosts(page, SAVE);
  await recordDeletes(page);
  await choose(page, "Rename");
  const rename = page.getByRole("dialog", { name: /^Rename/ });
  await rename.getByLabel("Name").fill("edge-check");
  await rename.getByRole("button", { name: "Save" }).click();
  await expect(rename).toBeHidden();
  // The operation and ID stay in place. No independent delete can fail.
  expect(await postedBodies(page)).toEqual([
    expect.objectContaining({
      name: "edge-check",
      scope_value: "provider:alpha",
    }),
  ]);
  expect((await postedBodies(page))[0]).toMatchObject({
    review: { rename: { id: SAVED_ID, updated_at: "2026-05-31T10:04:00Z" } },
  });
  expect(await deletes(page)).toEqual([]);
  await expect(
    savedList(page).getByRole("button", { name: /^edge-check/ }),
  ).toBeVisible();
  await expect(
    savedList(page).getByRole("button", { name: /^edge-health-check/ }),
  ).toHaveCount(0);
});

test("a failed deletion stays in the question", async ({ isMobile, page }) => {
  test.skip(isMobile, "the rules do not depend on the width");
  await openAt(page, "#/run/saved");
  await answerWith(
    page,
    { method: "DELETE", path: /\/command-templates\// },
    {
      body: { error: "changed", message: "The command was changed meanwhile." },
      status: 409,
    },
  );
  await choose(page, "Delete");
  const question = page.getByRole("dialog", {
    name: "Delete edge-health-check?",
  });
  await question.getByRole("button", { name: "Delete saved command" }).click();
  await expect(question).toContainText("changed meanwhile");
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(savedList(page)).toContainText("edge-health-check");
});

test("built-in commands can only be used, scheduled and copied", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the menu does not depend on the width");
  await openAt(page, "#/run/saved");
  await savedList(page)
    .getByRole("button", { name: "Actions for Default shell command" })
    .click();
  await expect(page.getByRole("menuitem")).toHaveText([
    /^Schedule/,
    "Duplicate",
  ]);
});

test("a command for another page leads there", async ({ isMobile, page }) => {
  test.skip(isMobile, "the way does not depend on the width");
  await openAt(page, "#/jobs");
  const builtIn = (name: string, operation: { type: string }) => ({
    actor_id: null,
    built_in: true,
    command_type: operation.type,
    created_at: "builtin",
    defaults: {},
    display_group: null,
    id: operation.type,
    name,
    operation,
    scope_kind: "global",
    scope_value: null,
    updated_at: "builtin",
  });
  await answerWith(
    page,
    { method: "GET", path: SAVE, times: 9 },
    {
      body: [
        builtIn("Default terminal shell", { type: "terminal_open" }),
        builtIn("Apply it all", { type: "runtime_config_sync" }),
      ],
      status: 200,
    },
  );
  await goTo(page, "#/run/saved");
  await expect(
    savedList(page).getByRole("button", { name: /^Apply it all/ }),
  ).toBeDisabled();
  await savedList(page)
    .getByRole("button", { name: /^Default terminal shell/ })
    .click();
  await expect(page).toHaveURL(/#\/remote\/terminal/);
});

/* Deletions with their bodies ---------------------------------------------------- */

type Deletion = { body: unknown; path: string };

async function recordDeletes(page: Page) {
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    const seen: Array<{ body: unknown; path: string }> = [];
    Object.assign(window, { __vpsmanDeletes: seen });
    window.fetch = (input, init) => {
      if (init?.method === "DELETE") {
        seen.push({
          body: typeof init.body === "string" ? JSON.parse(init.body) : null,
          path: new URL(String(input), window.location.href).pathname,
        });
      }
      return original(input, init);
    };
  });
}

function deletes(page: Page): Promise<Deletion[]> {
  return page.evaluate(
    () =>
      (window as unknown as { __vpsmanDeletes: Deletion[] }).__vpsmanDeletes,
  );
}

const library: CommandTemplateRecord[] = Array.from(
  { length: 205 },
  (_, index) => ({
    actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
    built_in: false,
    command_type: "shell_argv",
    created_at: "2026-03-01T04:30:00Z",
    defaults: { max_timeout_secs: 135 },
    display_group: "shell",
    id: `aa456746-5656-4789-8abc-${String(index + 1).padStart(12, "0")}`,
    name: index === 204 ? "Original clock" : "Check " + index,
    operation: {
      type: "shell",
      pty: false,
      argv: index === 204 ? ["date", "-u"] : ["uptime"],
    },
    scope_kind: "client",
    scope_value: "agent-sfo-01",
    updated_at: "2026-03-01T04:30:00Z",
  }),
);

test("opening, scheduling and editing an older command keep its exact ID and scope", async ({
  page,
}) => {
  await openAt(page, "#/run/saved", { commandTemplatesOverride: library });
  const list = savedList(page);
  const old = list.getByRole("button", { name: /^Original clock/ });
  await expect(
    list.getByRole("button", { name: "Load more saved commands" }),
  ).toBeAttached();
  await expect(old).toHaveCount(0);
  await list.getByLabel("Find a saved command").fill("clock");
  await list
    .getByRole("button", { name: "Actions for Original clock" })
    .click();
  await page.getByRole("menuitem", { name: "Schedule" }).click();
  const schedule = page.getByRole("dialog", { name: "New schedule" });
  await expect(schedule).toContainText("Runs date -u");
  await expect(schedule.getByLabel("Name", { exact: true })).toHaveValue(
    "Original clock",
  );
  await expect(schedule).toContainText("edge-sfo-01");
  await schedule.getByRole("button", { name: "Cancel" }).click();
  await expect(schedule).toBeHidden();
  await old.click();
  const command = page.getByLabel("Command", { exact: true });
  await expect(command).toHaveValue("date -u");
  await expect(page.getByRole("form", { name: "Run" })).toContainText(
    "Original clock",
  );
  await recordPosts(page, SAVE);
  await command.fill("date -u +%s");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect
    .poll(() => postedBodies(page))
    .toMatchObject([
      {
        name: "Original clock",
        operation: { argv: ["date", "-u", "+%s"] },
        scope_kind: "client",
        scope_value: "agent-sfo-01",
        review: {
          replace: { id: library[204].id, updated_at: library[204].updated_at },
        },
      },
    ]);
});

test("an unseen destination is shown before a replacement and keeps the original scope spelling", async ({
  page,
}) => {
  const choices = [
    { ...library[0], scope_value: "id:agent-sfo-01" },
    ...library.slice(1, 204),
    { ...library[204], scope_value: "id:agent-sfo-01" },
  ];
  await openAt(page, "#/run/saved", { commandTemplatesOverride: choices });
  const list = savedList(page);
  await list
    .getByRole("button", { name: "Actions for Check 0", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  const rename = page.getByRole("dialog", { name: /^Rename/ });
  await rename.getByLabel("Name", { exact: true }).fill("Original clock");
  await answerWith(
    page,
    { method: "POST", path: SAVE, times: 1 },
    {
      status: 409,
      body: {
        error: "command_template_review_stale",
        message: "Destination changed",
      },
    },
  );
  await recordPosts(page, SAVE);
  await rename.getByRole("button", { name: "Save", exact: true }).click();
  await expect(rename).toContainText("date -u");
  expect(await postedBodies(page)).toMatchObject([
    { review: { rename: { id: choices[0].id } } },
  ]);
  expect((await postedBodies(page))[0]).not.toHaveProperty("review.replace");
  await rename.getByRole("button", { name: "Replace", exact: true }).click();
  await expect(rename).toBeHidden();
  expect((await postedBodies(page))[1]).toMatchObject({
    name: "Original clock",
    scope_value: "id:agent-sfo-01",
    review: {
      rename: { id: choices[0].id },
      replace: { id: choices[204].id, updated_at: choices[204].updated_at },
    },
  });
});

test("make a retention plan from a saved or edited backup while keeping the plain timer available", async ({
  page,
}) => {
  const command: CommandTemplateRecord = {
    ...library[0],
    name: "Weekly web",
    command_type: "backup",
    operation: {
      type: "backup",
      paths: ["/srv/site"],
      include_config: true,
      follow_symlinks: false,
      missing_path_policy: "skip",
    },
  };
  await openAt(page, "#/run/saved", { commandTemplatesOverride: [command] });
  const list = savedList(page);
  await list.getByRole("button", { name: "Actions for Weekly web" }).click();
  await expect(page.getByRole("menuitem", { name: /^Schedule/ })).toBeVisible();
  await page.getByRole("menuitem", { name: /^Create backup plan/ }).click();
  const form = page.getByRole("dialog", { name: "New backup plan" });
  await expect(form.getByLabel("Name", { exact: true })).toHaveValue(
    command.name,
  );
  await expect(form.getByLabel("Files and folders")).toHaveValue("/srv/site");
  await expect(form.getByLabel("Agent settings")).toBeChecked();
  await expect(form.locator(".serverPickerChips")).toContainText("edge-sfo-01");
  await form.getByRole("button", { name: "Cancel" }).click();
  await list.getByRole("button", { name: /^Weekly web/ }).click();
  const run = page.getByRole("form", { name: "Run" });
  await run.getByLabel("Files and folders").fill("/srv/site\n/srv/data");
  await run.getByRole("button", { name: "Create backup plan" }).click();
  await expect(form.getByLabel("Files and folders")).toHaveValue(
    "/srv/site\n/srv/data",
  );
  await expect(form.locator(".serverPickerChips")).toContainText("edge-sfo-01");
  expect(
    await requestCount(page, "POST", /\/(jobs|schedules|backup-policies)$/),
  ).toBe(0);
});

test("a new schedule can use a command outside the recent list", async ({
  page,
}) => {
  await openAt(page, "#/automation/schedules/new", {
    commandTemplatesOverride: library,
  });
  const form = page.getByRole("dialog", { name: "New schedule" });
  await form
    .getByRole("button", { name: "Saved command", exact: true })
    .click();
  await form.getByLabel("Search saved commands").fill("original");
  const choice = form.getByLabel("Saved command", { exact: true });
  await choice.selectOption({ label: "Original clock" });
  await expect(form).toContainText("Runs date -u");
  await form.getByLabel("Search saved commands").fill("other");
  await expect(choice).toHaveValue(library[204].id);
  await expect(form).toContainText("Runs date -u");
  await expect(form).toContainText("edge-sfo-01");
});

test("switching saved commands updates the suggestions and keeps deliberate overrides", async ({
  page,
}) => {
  const choices = [
    library[0],
    {
      ...library[1],
      scope_value: "agent-fra-02",
      defaults: { max_timeout_secs: 240 },
    },
    {
      ...library[2],
      scope_value: "agent-sfo-01",
      defaults: { max_timeout_secs: 50 },
    },
  ];
  await openAt(page, "#/automation/schedules/new", {
    commandTemplatesOverride: choices,
  });
  const form = page.getByRole("dialog", { name: "New schedule" });
  await form
    .getByRole("button", { name: "Saved command", exact: true })
    .click();
  const choice = form.getByLabel("Saved command", { exact: true });
  const name = form.getByLabel("Name", { exact: true });
  const time = form.getByRole("spinbutton", { name: "Time limit (optional)" });
  const units = time.locator("..").getByRole("combobox");
  await expect(units).toHaveValue("minutes");
  await choice.selectOption(choices[0].id);
  await expect(name).toHaveValue("Check 0");
  await expect(time).toHaveValue("135");
  await expect(units).toHaveValue("seconds");
  await choice.selectOption(choices[1].id);
  await expect(name).toHaveValue("Check 1");
  await expect(form.locator(".serverPickerChips")).toContainText("core-fra-02");
  await expect(time).toHaveValue("4");
  await expect(units).toHaveValue("minutes");
  await units.selectOption("seconds");
  await time.fill("60");
  await name.fill("Hourly status");
  await choice.selectOption(choices[2].id);
  await expect(time).toHaveValue("60");
  await expect(units).toHaveValue("seconds");
  await expect(name).toHaveValue("Hourly status");
  await expect(form.locator(".serverPickerChips")).toContainText("edge-sfo-01");
});

test("paging the command list advances beyond the first two hundred", async ({
  page,
}) => {
  await openAt(page, "#/run/saved", { commandTemplatesOverride: library });
  const list = savedList(page);
  const more = list.getByRole("button", { name: "Load more saved commands" });
  await more.click();
  await expect(
    list.getByRole("button", { name: /^Original clock/ }),
  ).toHaveCount(1);
  await expect(more).toHaveCount(0);
});

test("a viewer without template access can still enter a one-off command", async ({
  page,
}) => {
  await openAt(page, "#/run", {
    operatorRoleOverride: "viewer",
    operatorScopesOverride: ["fleet:read"],
  });
  await expect(page.getByLabel("Command", { exact: true })).toBeEditable();
  await expect(
    page.getByRole("button", { name: "Saved commands" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Save", exact: true }),
  ).toHaveCount(0);
  expect(await requestCount(page, "GET", SAVE)).toBe(0);

  // Their own page says why there are none.
  await page.evaluate(() => {
    window.location.hash = "#/run/saved";
  });
  await expect(
    page.getByText("Your account may not read saved commands"),
  ).toBeVisible();
});
