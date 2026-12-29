import { expect, test, type Page } from "@playwright/test";
import {
  answerWith,
  goTo,
  openAt,
  postedBodies,
  recordPosts,
  runButton,
} from "./support/runHelpers";

const SAVED_ID = "46464646-5656-4789-8abc-defdefdefdef";
const SAVE = /^\/api\/v1\/command-templates$/;

const sheet = (page: Page) =>
  page.getByRole("dialog", { name: "Saved commands" });

async function choose(page: Page, action: string) {
  await sheet(page)
    .getByRole("button", { name: "Actions for edge-health-check" })
    .click();
  await page.getByRole("menuitem", { name: action }).click();
}

test("a saved command fills in the form and its servers", async ({ page }) => {
  // The former page of saved commands leads here.
  await openAt(page, "#/automation/runbooks");
  await expect(page).toHaveURL(/#\/run\/saved$/);
  const own = sheet(page).getByRole("button", { name: /^edge-health-check/ });
  await expect(own).toContainText("provider:alpha");
  await expect(own).toContainText("uptime");
  await own.click();
  await expect(sheet(page)).toBeHidden();
  await expect(page.getByLabel("Command", { exact: true })).toHaveValue(
    "uptime",
  );
  await expect(
    page.getByRole("button", { exact: true, name: "Servers" }),
  ).toContainText("1 server");
  await expect(page.getByText(/^Options/)).toContainText("Stops after 30 s");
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
  await expect(editor).toContainText("time limit 30 s");
  await editor.getByText(/^More options/).click();
  const limit = editor.getByRole("spinbutton", {
    name: "Time limit (optional)",
  });
  await expect(limit).toHaveValue("30");
  await limit.fill("45");
  await expect(editor).toContainText("time limit 45 s");
});

test("looking at the saved commands keeps what was typed", async ({ page }) => {
  await openAt(page, "#/run");
  const command = page.getByLabel("Command", { exact: true });
  await command.fill("systemctl status nginx");
  await page.getByRole("button", { name: "Saved commands" }).click();
  await expect(sheet(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toBeHidden();
  await expect(command).toHaveValue("systemctl status nginx");

  // Using one replaces the draft, and Back brings the draft back.
  await page.getByRole("button", { name: "Saved commands" }).click();
  await sheet(page)
    .getByRole("button", { name: /^edge-health-check/ })
    .click();
  await expect(command).toHaveValue("uptime");
  await page.goBack();
  await expect(command).toHaveValue("systemctl status nginx");
});

test("saving keeps the command with its time limit and servers", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "saving does not depend on the width");
  await openAt(page, "#/run/saved");
  await sheet(page)
    .getByRole("button", { name: /^edge-health-check/ })
    .click();
  await recordPosts(page, SAVE);
  await page.getByLabel("Command", { exact: true }).fill("uptime --pretty");
  await page.getByRole("button", { name: "Save changes" }).click();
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

test("a new name replaces the old one, and deleting names what goes", async ({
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
  // The API keeps commands by name, so the old one has to go.
  expect(await postedBodies(page)).toEqual([
    expect.objectContaining({
      name: "edge-check",
      scope_value: "provider:alpha",
    }),
  ]);
  expect(await deletes(page)).toEqual([
    {
      body: { confirmed: true, reviewed_name: "edge-health-check" },
      path: `/api/v1/command-templates/${SAVED_ID}`,
    },
  ]);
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
    name: 'Delete "edge-health-check"?',
  });
  await question.getByRole("button", { name: "Delete saved command" }).click();
  await expect(question).toContainText("changed meanwhile");
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet(page)).toContainText("edge-health-check");
});

test("built-in commands can only be used, scheduled and copied", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the menu does not depend on the width");
  await openAt(page, "#/run/saved");
  await sheet(page)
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
    sheet(page).getByRole("button", { name: /^Apply it all/ }),
  ).toBeDisabled();
  await sheet(page)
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
