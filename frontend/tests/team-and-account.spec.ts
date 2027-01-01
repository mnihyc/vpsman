import { expect, type Page, test } from "@playwright/test";
import {
  answerWith,
  expectPrivilegeAssertion,
  problemsAtRest,
  reads,
  received,
} from "./support/accessHelpers";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import {
  fillUnlockDialog,
  goTo,
  rowBox,
  waitForConsoleShell,
  waitForPageReady,
} from "./support/consoleNavigation";

const ADMIN = "99999999-aaaa-4bbb-8ccc-000000000001";
const NOC = "99999999-aaaa-4bbb-8ccc-000000000002";
const SESSIONS = [1, 2, 3].map(
  (index) => `88888888-aaaa-4bbb-8ccc-00000000000${index}`,
);
const TEAM = "#/settings/team";
const DAY = 86_400;

type Action = {
  action: string;
  body: Record<string, unknown> & {
    items?: Array<{ operator_id: string; session_id: string }>;
  };
  operator_id?: string;
};

/** Anchor relative expiry and sign-in times during a review. */
async function open(
  page: Page,
  address: string,
  options: Parameters<typeof installConsoleApiMock>[1] = {},
  /** Runs after the mock is installed and before the page is opened. */
  prepare?: () => Promise<unknown>,
) {
  await page.clock.setFixedTime(new Date("2026-01-03T00:00:00Z"));
  await installConsoleApiMock(page, { storedAuthSession: true, ...options });
  await prepare?.();
  await page.goto(`/${address}`);
  await waitForConsoleShell(page);
  await waitForPageReady(page);
}

const main = (page: Page) => page.getByRole("main");
const dialog = (page: Page, name: RegExp | string) =>
  page.getByRole("dialog", { name });
/** A row of the table, which is a card on a phone. */
const person = (page: Page, name: string) =>
  main(page).locator("[data-row-id]").filter({ hasText: name });
const actions = (page: Page) => received<Action>(page, "operatorActions");

/* Team ---------------------------------------------------------------------- */

test("the team shows who can do what and what needs attention", async ({
  page,
}) => {
  await open(page, TEAM);
  await expect(main(page)).toContainText("2 people");
  await expect(person(page, "console-admin")).toContainText("you");
  await expect(person(page, "console-admin")).toContainText(
    "Off, recommended for admins",
  );
  await expect(person(page, "noc-operator")).toContainText("own permissions");
  await expect(person(page, "noc-operator")).toContainText("On");
  expect(await problemsAtRest(page)).toEqual([]);

  await main(page).getByRole("link", { name: "noc-operator" }).click();
  await expect(page).toHaveURL(new RegExp(`#/settings/operator/${NOC}$`));
  const sheet = dialog(page, "noc-operator");
  await expect(sheet.getByLabel("Choose permissions one by one")).toBeChecked();
  await expect(sheet.getByLabel("Jobs, output and files: change")).toBeChecked();
  await expect(sheet.getByLabel("Backups: view")).not.toBeChecked();
  expect(await problemsAtRest(page)).toEqual([]);
  await page.goBack();
  await expect(sheet).toBeHidden();
});

test("a change to an account is shown with the old values, then signed", async ({
  page,
}) => {
  await open(page, `#/settings/operator/${NOC}`);
  const sheet = dialog(page, "noc-operator");
  await expect(
    sheet.getByRole("button", { name: "Save changes" }),
  ).toHaveAttribute("aria-disabled", "true");
  await sheet.getByText("Admin", { exact: true }).click();
  await sheet.getByRole("button", { name: "Save changes" }).click();
  const review = dialog(page, "Save the changes to noc-operator?");
  await expect(review).toContainText("can then do everything here");
  await expect(review).toContainText("Admin (was Operator)");
  expect(await problemsAtRest(page)).toEqual([]);
  // Not unlocking leaves the question as it was.
  await review.getByRole("button", { name: "Save changes" }).click();
  await dialog(page, "Unlock").getByRole("button", { name: "Cancel" }).click();
  await expect(review.getByRole("button", { name: "Save changes" })).toBeEnabled();
  await review.getByRole("button", { name: "Cancel" }).click();
  expect(await actions(page)).toEqual([]);

  await sheet.getByRole("button", { name: "Cancel" }).click();
  await dialog(page, "Discard your changes to noc-operator?")
    .getByRole("button", { name: "Discard" })
    .click();
  await goTo(page, `#/settings/operator/${NOC}`);
  await sheet.getByLabel("Backups: change").check();
  // Changing backups includes seeing them.
  await expect(sheet.getByLabel("Backups: view")).toBeChecked();
  await sheet.getByLabel("Stay signed in for").fill("30");
  await sheet.getByRole("button", { name: "Save changes" }).click();
  await expect(review).toContainText("backups:read, backups:write");
  await expect(review).toContainText("30 days (was 90 days)");
  await review.getByRole("button", { name: "Save changes" }).click();
  await fillUnlockDialog(page);
  await expect(page.getByText("noc-operator changed")).toBeVisible();

  const [update, ...others] = await actions(page);
  expect(others).toEqual([]);
  expect(update).toMatchObject({
    action: "update",
    body: {
      admin_risk_acknowledged: false,
      confirmed: true,
      role: "operator",
      session_refresh_ttl_secs: 30 * DAY,
    },
    operator_id: NOC,
  });
  expect([...(update.body.scopes as string[])].sort()).toEqual([
    "backups:read",
    "backups:write",
    "fleet:read",
    "jobs:write",
  ]);
  expect(JSON.stringify(update)).not.toContain("password");
  expectPrivilegeAssertion(update.body);
});

test("unsaved changes to an account are not lost by leaving", async ({
  page,
}) => {
  await open(page, `#/settings/operator/${NOC}`);
  const sheet = dialog(page, "noc-operator");
  await sheet.getByLabel("Stay signed in for").fill("7");
  await sheet.getByRole("button", { name: "Close" }).click();
  const question = dialog(page, "Discard your changes to noc-operator?");
  await question.getByRole("button", { name: "Keep editing" }).click();
  await expect(sheet.getByLabel("Stay signed in for")).toHaveValue("7");
});

test("Esc closes one layer at a time and returns to where one was", async ({
  page,
}) => {
  await open(page, TEAM);
  const name = main(page).getByRole("link", { name: "noc-operator" });
  await name.focus();
  await page.keyboard.press("Enter");
  const sheet = dialog(page, "noc-operator");
  const reset = sheet.getByRole("button", { name: "Reset password" });
  await reset.focus();
  await page.keyboard.press("Enter");
  const question = dialog(page, "Reset the password of noc-operator?");
  await expect(question).toBeVisible();
  // The only field can be typed into at once.
  await expect(
    question.getByLabel("New password", { exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await expect(reset).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(name).toBeFocused();
});

test("opening a form by tapping keeps the keyboard closed until requested", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "touch activation");
  await open(page, TEAM);
  await main(page).getByRole("link", { name: "noc-operator" }).tap();
  const sheet = dialog(page, "noc-operator");
  await sheet.getByRole("button", { name: "Reset password" }).tap();
  const question = dialog(page, "Reset the password of noc-operator?");
  const field = question.getByLabel("New password", { exact: true });
  await expect(question.locator(":focus")).toHaveCount(1);
  await expect(field).not.toBeFocused();
  await field.tap();
  await expect(field).toBeFocused();
});

test("permissions ticked one by one outlive a look at those of the role", async ({
  page,
}) => {
  await open(page, TEAM);
  await main(page).getByRole("button", { name: "Add operator" }).click();
  const form = dialog(page, "Add operator");
  const own = form.getByLabel("Choose permissions one by one");
  await own.check();
  await form.getByLabel("Backups: change").uncheck();
  await own.uncheck();
  await expect(form.getByLabel("Backups: view")).toHaveCount(0);
  await form.getByText("Viewer", { exact: true }).click();
  await own.check();
  await expect(form.getByLabel("Backups: view")).toBeChecked();
  await expect(form.getByLabel("Backups: change")).not.toBeChecked();
});

test("a new operator starts with what the role is meant for", async ({
  page,
}) => {
  await open(page, TEAM);
  await main(page).getByRole("button", { name: "Add operator" }).click();
  const form = dialog(page, "Add operator");
  const days = form.getByLabel("Stay signed in for");
  await expect(days).toHaveValue("365");
  await form.getByText("Admin", { exact: true }).click();
  await expect(days).toHaveValue("30");
  await days.fill("31");
  await expect(form).toContainText(
    "Longer than 30 days is not recommended for admins.",
  );
  await form.getByText("Operator", { exact: true }).click();
  // A length somebody typed is not replaced by a default.
  await expect(days).toHaveValue("31");

  await form.getByRole("button", { name: "Add operator" }).click();
  await expect(form).toContainText("Enter a username.");
  await expect(form).toContainText("Use at least 12 characters.");
  await expect(form.getByLabel("Username")).toBeFocused();
  await form.getByLabel("Username").fill("release-operator");
  await form.getByRole("button", { name: "Make one up" }).click();
  const password = await form.getByLabel("Password", { exact: true }).inputValue();
  expect(password.length).toBeGreaterThanOrEqual(20);
  expect(await problemsAtRest(page)).toEqual([]);
  await form.getByRole("button", { name: "Add operator" }).click();
  await fillUnlockDialog(page);

  await expect(page.getByText("release-operator added")).toBeVisible();
  await expect(main(page)).toContainText("3 people");
  await expect(person(page, "release-operator")).toBeVisible();
  const [created] = await actions(page);
  expect(created).toMatchObject({
    action: "create",
    body: {
      admin_risk_acknowledged: false,
      confirmed: true,
      password,
      role: "operator",
      scopes: [],
      session_refresh_ttl_secs: 31 * DAY,
      username: "release-operator",
    },
  });
  expectPrivilegeAssertion(created.body);
  await expect(page.locator("body")).not.toContainText(password);
});

test("a password reset says what else it ends", async ({ page }) => {
  await open(page, `#/settings/operator/${NOC}`);
  await dialog(page, "noc-operator")
    .getByRole("button", { name: "Reset password" })
    .click();
  const question = dialog(page, "Reset the password of noc-operator?");
  await expect(question).toContainText("All their sessions end now");
  await expect(question).toContainText("Two-step sign-in is turned off");
  const confirm = question.getByRole("button", { name: "Reset password" });
  const field = question.getByLabel("New password", { exact: true });
  await field.fill("too-short");
  await expect(confirm).toBeDisabled();
  await field.fill("replacement-password-123");
  expect(await problemsAtRest(page)).toEqual([]);
  await confirm.click();
  await fillUnlockDialog(page);
  await expect(
    page.getByText("Password of noc-operator reset"),
  ).toBeVisible();
  const [reset] = await actions(page);
  expect(reset).toMatchObject({
    action: "password-reset",
    body: { confirmed: true, password: "replacement-password-123" },
    operator_id: NOC,
  });
  expectPrivilegeAssertion(reset.body);
  await expect(page.locator("body")).not.toContainText(
    "replacement-password-123",
  );
});

test("several accounts are changed in one request, and refusals stay selected", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the request does not depend on the width");
  await open(page, TEAM, { accessBulkCoverage: true });
  await rowBox(main(page), ADMIN).check();
  await rowBox(main(page), NOC).check();
  const selection = page.getByRole("toolbar", { name: "Selection" });
  await selection.getByRole("button", { name: "Disable" }).click();
  const question = dialog(page, "Disable console-admin and noc-operator?");
  // Locking yourself out is said before, not found out afterwards.
  await expect(question).toContainText("Your own account is included");
  await question.getByRole("button", { name: "Disable" }).click();
  await fillUnlockDialog(page);

  await expect(main(page)).toContainText("1 of 2 could not be disabled");
  await expect(main(page)).toContainText("console-admin: At least one active");
  await expect(person(page, "noc-operator")).toContainText("Disabled");
  await expect(rowBox(main(page), ADMIN)).toBeChecked();
  await expect(rowBox(main(page), NOC)).not.toBeChecked();

  await rowBox(main(page), NOC).check();
  await selection
    .getByRole("button", { name: "Reset two-step sign-in" })
    .click();
  await dialog(page, /^Reset the two-step sign-in of/)
    .getByRole("button", { name: "Reset two-step sign-in" })
    .click();
  await expect(
    page.getByText("Two-step sign-in of console-admin and noc-operator reset"),
  ).toBeVisible();

  const sent = await actions(page);
  expect(sent.map(({ action }) => action)).toEqual([
    "status-bulk",
    "totp-clear-bulk",
  ]);
  for (const { body } of sent) {
    expect(body).toMatchObject({ admin_risk_acknowledged: true, confirmed: true });
    expect(body.items?.map((item) => item.operator_id)).toEqual([ADMIN, NOC]);
    body.items?.forEach((item) => expectPrivilegeAssertion(item));
  }
});

test("a second try after an error is signed again", async ({ page }) => {
  await open(page, `#/settings/operator/${NOC}`);
  // The control plane accepts a signature only once, also if the request it
  // came with has failed.
  await page.evaluate(() => {
    const store = window as unknown as { __failed: unknown[] };
    store.__failed = [];
    const mocked = window.fetch;
    window.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (
        !url.includes("/api/v1/operators/statuses") ||
        store.__failed.length > 0
      ) {
        return mocked(input, init);
      }
      store.__failed.push(JSON.parse(String(init?.body)));
      return new Response(
        JSON.stringify({
          error: "operator_store_unavailable",
          message: "The operator store does not answer",
        }),
        { headers: { "content-type": "application/json" }, status: 503 },
      );
    };
  });
  await dialog(page, "noc-operator")
    .getByRole("button", { exact: true, name: "Disable" })
    .click();
  const question = dialog(page, "Disable noc-operator?");
  const confirm = question.getByRole("button", { name: "Disable" });
  await confirm.click();
  await fillUnlockDialog(page);
  await expect(question).toContainText("The operator store does not answer");
  expect(await actions(page)).toEqual([]);
  await confirm.click();
  await expect(page.getByText("noc-operator disabled")).toBeVisible();

  const [first] = await page.evaluate(
    () => (window as unknown as { __failed: Action["body"][] }).__failed,
  );
  const [{ body: second }] = await actions(page);
  const change = ({ items, ...rest }: Action["body"]) => ({
    ...rest,
    people: items?.map((item) => item.operator_id),
  });
  expect(change(second)).toEqual(change(first));
  const signatures = [first, second].map((body) => {
    expectPrivilegeAssertion(body.items?.[0]);
    return JSON.stringify(body.items);
  });
  expect(signatures[1]).not.toEqual(signatures[0]);
});

test("sessions are ended in one request, but never the one in use", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the request does not depend on the width");
  await open(page, `${TEAM}/sessions`, { accessBulkCoverage: true });
  await expect(main(page)).toContainText("3 open");
  await expect(main(page)).toContainText("This browser");
  expect(await problemsAtRest(page)).toEqual([]);

  // One click away in every row, but not for the browser in use.
  const end = (id: string) =>
    main(page)
      .locator(`[data-row-id="${id}"]`)
      .getByRole("button", { name: /^End session/ });
  await expect(end(SESSIONS[0])).toHaveAttribute("aria-disabled", "true");
  await expect(end(SESSIONS[1])).toBeEnabled();

  // Everything can be selected: the session in use is simply left out.
  for (const id of SESSIONS) {
    await rowBox(main(page), id).check();
  }
  await page
    .getByRole("toolbar", { name: "Selection" })
    .getByRole("button", { name: "End sessions" })
    .click();
  await dialog(page, /^End 2 sessions of/)
    .getByRole("button", { name: "End sessions" })
    .click();
  await fillUnlockDialog(page);
  await expect(main(page)).toContainText("1 open");
  await main(page).getByLabel("Show ended").check();
  await expect(main(page)).toContainText("Ended");

  const sent = await actions(page);
  expect(sent.map(({ action }) => action)).toEqual(["session-revoke-bulk"]);
  const items = sent[0].body.items ?? [];
  expect(items.map((item) => item.session_id)).toEqual([
    SESSIONS[1],
    SESSIONS[2],
  ]);
  items.forEach((item) => expectPrivilegeAssertion(item));
});

test("a session that began after the page was opened can be ended", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the request does not depend on the width");
  await open(page, `${TEAM}/sessions`, { accessBulkCoverage: true }, () =>
    // The open sessions as they are before the third one begins.
    page.addInitScript((late) => {
      const mocked = window.fetch;
      window.fetch = async (input, init) => {
        const answer = await mocked(input, init);
        const { pathname } = new URL(
          input instanceof Request ? input.url : String(input),
          window.location.href,
        );
        if (pathname !== "/api/v1/operator-sessions" || "began" in window) {
          return answer;
        }
        const rows = (await answer.json()) as Array<{ id: string }>;
        return Response.json(rows.filter((row) => row.id !== late));
      };
    }, SESSIONS[2]),
  );
  await expect(main(page)).toContainText("2 open");
  await page.evaluate(() => Object.assign(window, { began: true }));
  await main(page).getByLabel("Show ended").check();
  const late = main(page).locator(`[data-row-id="${SESSIONS[2]}"]`);
  await late.getByRole("button", { name: /^End session/ }).click();
  await dialog(page, "End the session of noc-operator?")
    .getByRole("button", { name: "End session" })
    .click();
  await fillUnlockDialog(page);
  await expect(late).toContainText("Ended");
  const sent = await actions(page);
  expect(sent.map(({ action }) => action)).toEqual(["session-revoke-bulk"]);
  expect(sent[0].body.items?.map((item) => item.session_id)).toEqual([
    SESSIONS[2],
  ]);
});

test("a cut-off sign-in history is not taken for the whole truth", async ({
  page,
}) => {
  await open(page, TEAM, {
    operatorAuthEventsOverride: Array.from({ length: 200 }, (_, index) => ({
      created_at: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
      id: `wrong-${String(index).padStart(3, "0")}`,
      operator_id: ADMIN,
      reason: "bad_password",
      remote_ip: "127.0.0.1",
      result: "failure",
      session_id: null,
      user_agent: "Playwright",
      username: "console-admin",
    })),
  });
  // A missing success means no retained sign-in. Older records can expire.
  await expect(person(page, "noc-operator")).toContainText("No sign-in on record");
  await expect(person(page, "noc-operator")).not.toContainText("Never");
  await main(page).getByRole("link", { name: /^console-admin/ }).click();
  await expect(dialog(page, "console-admin")).toContainText(
    "Wrong password, 200 times",
  );
});

test("a saved change survives an older answer and a failed reload", async ({
  page,
}) => {
  await open(page, TEAM);
  await expect(
    main(page).getByRole("button", { name: "Refresh" }),
  ).toBeEnabled();
  await page.evaluate(() => {
    const mocked = window.fetch;
    const state = { failNext: false, held: 0, release: () => {} };
    const waiting = new Promise<void>((resolve) => {
      state.release = resolve;
    });
    Object.assign(window, { __race: state });
    window.fetch = async (input, init) => {
      const url = new URL(
        input instanceof Request ? input.url : String(input),
        window.location.href,
      );
      if (
        (init?.method ?? "GET") !== "GET" ||
        url.pathname !== "/api/v1/operators"
      ) {
        return mocked(input, init);
      }
      if (state.failNext) {
        state.failNext = false;
        return new Response(
          JSON.stringify({
            error: "operator_source_unavailable",
            message: "Operator source unavailable",
          }),
          { headers: { "Content-Type": "application/json" }, status: 503 },
        );
      }
      if (state.held > 0) return mocked(input, init);
      // The old list is on its way while the change below is made.
      const response = await mocked(input, init);
      const body = await response.text();
      state.held += 1;
      await waiting;
      return new Response(body, { headers: response.headers });
    };
  });
  await main(page).getByRole("button", { name: "Refresh" }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { __race: { held: number } }).__race.held,
      ),
    )
    .toBe(1);

  await person(page, "noc-operator").hover();
  await person(page, "noc-operator")
    .getByRole("button", { name: /^Actions for/ })
    .click();
  await page.getByRole("menuitem", { name: "Disable" }).click();
  await dialog(page, "Disable noc-operator?")
    .getByRole("button", { name: "Disable" })
    .click();
  await fillUnlockDialog(page);
  await expect(person(page, "noc-operator")).toContainText("Disabled");
  await page.evaluate(() =>
    (window as unknown as { __race: { release: () => void } }).__race.release(),
  );
  await expect(
    main(page).getByRole("button", { name: "Refresh" }),
  ).toBeEnabled();
  await expect(person(page, "noc-operator")).toContainText("Disabled");

  await page.evaluate(() => {
    (window as unknown as { __race: { failNext: boolean } }).__race.failNext =
      true;
  });
  await main(page).getByRole("button", { name: "Refresh" }).click();
  await expect(main(page)).toContainText("Operator source unavailable");
  await expect(person(page, "noc-operator")).toContainText("Disabled");
});

test("the team is closed to everybody else, and nothing is asked for", async ({
  page,
}) => {
  await open(page, TEAM, { operatorRoleOverride: "operator" });
  await expect(main(page)).toContainText("Only admins can see the team");
  for (const path of [
    "/api/v1/operators",
    "/api/v1/operator-sessions",
    "/api/v1/operator-auth-events",
  ]) {
    expect(await reads(page, path), path).toEqual([]);
  }
});

/* My account ---------------------------------------------------------------- */

const ACCOUNT = "#/settings/account";

async function startSetup(page: Page, password = "valid-password-123") {
  await main(page).getByRole("button", { name: "Set up" }).click();
  const setup = dialog(page, "Set up two-step sign-in");
  await setup.getByLabel("Your password").fill(password);
  await setup.getByRole("button", { name: "Continue" }).click();
  return setup;
}

const fixtureCode = (page: Page) =>
  page.evaluate(() =>
    (
      window as unknown as { __vpsmanFixtureTotpCode: () => Promise<string> }
    ).__vpsmanFixtureTotpCode(),
  );

test("two-step sign-in is set up with a code drawn in this browser", async ({
  page,
}) => {
  await open(page, ACCOUNT);
  await expect(main(page)).toContainText("Recommended for admins");
  expect(await problemsAtRest(page)).toEqual([]);
  const setup = await startSetup(page);
  await expect(
    setup.getByRole("img", { name: "QR code for your authenticator app" }),
  ).toHaveAttribute("src", /^data:image\/svg\+xml,/);
  await expect(setup).toContainText("JBSWY3DPEHPK3PXP");
  await expect(setup).toContainText("6 digits, every 30 seconds, SHA1");
  expect(await problemsAtRest(page)).toEqual([]);
  // The address inside the QR code holds the secret; it is written nowhere.
  expect(await page.content()).not.toContain("otpauth:");

  // A wrong code keeps the QR code: the app is already set up with it.
  await setup.getByLabel("Code from the app").fill("000000");
  await setup.getByRole("button", { name: "Turn on" }).click();
  await expect(setup).toContainText("The code is wrong.");
  await expect(setup.getByRole("img")).toBeVisible();
  await expect(setup.getByLabel("Code from the app")).toBeFocused();

  await setup.getByLabel("Code from the app").fill(await fixtureCode(page));
  await setup.getByRole("button", { name: "Turn on" }).click();
  await expect(page.getByText("Two-step sign-in is on")).toBeVisible();
  await expect(setup).toBeHidden();
  await expect(main(page)).toContainText(
    "Signing in needs your password and a code from your phone.",
  );

  await main(page).getByRole("button", { name: "Turn off" }).click();
  const off = dialog(page, "Turn off two-step sign-in?");
  await expect(off).toContainText("Anyone who knows your password");
  expect(await problemsAtRest(page)).toEqual([]);
  await off.getByLabel("Your password").fill("valid-password-123");
  await off.getByLabel("Code from the app").fill(await fixtureCode(page));
  await off.getByRole("button", { name: "Turn off" }).click();
  await expect(page.getByText("Two-step sign-in is off")).toBeVisible();
});

test("a wrong password starts no setup", async ({ page }) => {
  await open(page, ACCOUNT);
  const setup = await startSetup(page, "short");
  await expect(setup).toContainText("The password is wrong.");
  await expect(setup.getByRole("img")).toHaveCount(0);
});

test("a wrong password is not put down to a code nobody was asked for", async ({
  page,
}) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  await answerWith(page, "POST", "/api/v1/auth/totp/setup", [
    {
      json: {
        error: "invalid_totp_credentials",
        message: "The current password is incorrect.",
      },
      status: 400,
    },
  ]);
  await page.goto(`/${ACCOUNT}`);
  await waitForConsoleShell(page);
  const setup = await startSetup(page);
  await expect(setup).toContainText("The password is wrong.");
  await expect(setup).not.toContainText("code is wrong");
  await expect(setup.getByLabel("Your password")).toBeFocused();
});

test("going back discards the code that belonged to the password", async ({
  page,
}) => {
  await open(page, ACCOUNT);
  const setup = await startSetup(page);
  await setup.getByLabel("Code from the app").fill("000000");
  await setup.getByRole("button", { name: "Back" }).click();
  await expect(setup.getByRole("img")).toHaveCount(0);
  await setup.getByRole("button", { name: "Continue" }).click();
  await expect(setup.getByLabel("Code from the app")).toHaveValue("");
});

test("a setup answered for another account is not used", async ({ page }) => {
  await open(page, ACCOUNT, { totpSetupOperatorIdOverride: NOC });
  const setup = await startSetup(page);
  await expect(setup).toContainText("The answer was for another account");
  await expect(setup.getByRole("img")).toHaveCount(0);
});

test("an answer that comes too late shows no secret", async ({ page }) => {
  await open(page, ACCOUNT, {
    totpSetupDelayMs: 400,
    totpSetupSwitchSession: true,
  });
  const setup = await startSetup(page);
  await expect.poll(() => received(page, "totpSetups")).toHaveLength(1);
  await setup.getByRole("button", { name: "Cancel" }).click();
  await page.waitForTimeout(600);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("JBSWY3DPEHPK3PXP");
});

test("an account without the admin role asks for nothing it may not read", async ({
  page,
}) => {
  await open(page, ACCOUNT, { operatorRoleOverride: "operator" });
  await expect(main(page)).toContainText("You are an operator");
  await expect(main(page)).toContainText("noc-operator, Operator");
  await expect(main(page)).toContainText(
    "Admins can see and end your other sessions.",
  );
  expect(await problemsAtRest(page)).toEqual([]);
  for (const path of [
    "/api/v1/operators",
    "/api/v1/operator-sessions",
    "/api/v1/operator-auth-events",
  ]) {
    expect(await reads(page, path), path).toEqual([]);
  }
});
