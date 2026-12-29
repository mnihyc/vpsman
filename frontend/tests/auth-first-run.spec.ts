import { expect, test, type Page } from "@playwright/test";
import { problemsAtRest } from "./support/accessHelpers";

const USERNAME = "operator";
const PASSWORD = "correct-horse-battery-staple";
const LOGIN = "**/api/v1/auth/login";

async function answerFirstRunCheck(page: Page, bootstrapRequired: boolean) {
  await page.route("**/api/v1/auth/bootstrap-status", (route) =>
    route.fulfill({ json: { bootstrap_required: bootstrapRequired } }),
  );
}

async function fillIn(page: Page, code = "") {
  await page.getByLabel("Username").fill(USERNAME);
  await page.getByLabel("Password").fill(PASSWORD);
  if (code) await page.getByLabel("Authentication code").fill(code);
}

/** Records what is posted to one path and answers every post the same way. */
async function recordPosts(
  page: Page,
  path: RegExp | string,
  answer: { json: unknown; status: number },
) {
  const posts: unknown[] = [];
  await page.route(path, (route) => {
    posts.push(route.request().postDataJSON());
    return route.fulfill(answer);
  });
  return posts;
}

for (const firstRun of [false, true]) {
  test(`an unsuitable browser posts no credentials on ${firstRun ? "first run" : "sign-in"}`, async ({
    page,
  }) => {
    const posts = await recordPosts(
      page,
      /\/api\/v1\/auth\/(?:login|bootstrap)$/,
      { json: { error: "unexpected_credentials_post" }, status: 400 },
    );
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "locks", {
        configurable: true,
        value: undefined,
      });
    });
    await answerFirstRunCheck(page, firstRun);
    await page.goto("/");

    await expect(page.getByRole("alert")).toContainText(
      "This page needs HTTPS (or localhost) and a current browser.",
    );
    await fillIn(page);
    await expect(
      page.getByRole("button", { name: firstRun ? "Create account" : "Sign in" }),
    ).toBeDisabled();
    // Enter or a scripted submit must not get past the button either.
    await page.getByRole("form").evaluate((form) => {
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          window.requestAnimationFrame(() => resolve()),
        ),
    );
    expect(posts).toEqual([]);
  });
}

test("a new control plane asks for the first admin account only", async ({
  page,
}) => {
  await answerFirstRunCheck(page, true);
  const posts = await recordPosts(page, "**/api/v1/auth/bootstrap", {
    json: { error: "operator_already_exists" },
    status: 409,
  });
  await page.goto("/");

  await expect(
    page.getByRole("heading", { name: "Create the first admin account" }),
  ).toBeVisible();
  await expect(page.getByLabel("Authentication code")).toHaveCount(0);
  await expect(page.getByLabel("Password")).toHaveAttribute(
    "autocomplete",
    "new-password",
  );
  expect(await problemsAtRest(page)).toEqual([]);

  // Somebody else was faster: the page goes on to sign-in by itself.
  await fillIn(page);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.getByRole("main")).toContainText(
    "Somebody has already created the first account. Sign in with it.",
  );
  expect(posts).toEqual([{ password: PASSWORD, username: USERNAME }]);
});

test("sign-in starts in the first field and is ready for password managers", async ({
  page,
}) => {
  await answerFirstRunCheck(page, false);
  await page.goto("/");

  await expect(page).toHaveTitle("Sign in · vpsman");
  await expect(page.getByLabel("Username")).toBeFocused();
  await expect(page.getByLabel("Username")).toHaveAttribute(
    "autocomplete",
    "username",
  );
  await expect(page.getByLabel("Password")).toHaveAttribute(
    "autocomplete",
    "current-password",
  );
  await expect(page.getByLabel("Authentication code")).toHaveAttribute(
    "autocomplete",
    "one-time-code",
  );
  expect(await problemsAtRest(page)).toEqual([]);

  const password = page.getByLabel("Password");
  await password.fill(PASSWORD);
  await expect(password).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Show what I typed" }).click();
  await expect(password).toHaveAttribute("type", "text");
});

test("missing and impossible values are named without asking the control plane", async ({
  page,
}) => {
  await answerFirstRunCheck(page, false);
  const posts = await recordPosts(page, LOGIN, {
    json: { error: "unexpected" },
    status: 500,
  });
  await page.goto("/");

  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Enter your username.")).toBeVisible();
  await expect(page.getByText("Enter your password.")).toBeVisible();
  await expect(page.getByLabel("Username")).toBeFocused();

  await page.getByLabel("Username").fill(USERNAME);
  await page.getByLabel("Password").fill("too-short");
  await page.getByLabel("Password").press("Enter");
  await expect(
    page.getByText("Passwords have at least 12 characters."),
  ).toBeVisible();
  await expect(page.getByLabel("Password")).toBeFocused();
  expect(posts).toEqual([]);
});

test("a refused sign-in says so and is ready for the next try", async ({
  page,
}) => {
  await answerFirstRunCheck(page, false);
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const posts: unknown[] = [];
  await page.route(LOGIN, async (route) => {
    posts.push(route.request().postDataJSON());
    await held;
    await route.fulfill({ json: { error: "invalid_credentials" }, status: 401 });
  });
  await page.goto("/");

  // Authenticator apps show the code in two groups.
  await fillIn(page, "123 456");
  await expect(page.getByLabel("Authentication code")).toHaveValue("123456");
  await page.getByLabel("Authentication code").press("Enter");
  await page.getByRole("form").evaluate((form) => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  release();

  await expect(page.getByRole("alert")).toContainText(
    "Username, password or code is wrong.",
  );
  // The second submit while the first was running is not a second attempt.
  expect(posts).toEqual([
    { password: PASSWORD, totp_code: "123456", username: USERNAME },
  ]);
  const password = page.getByLabel("Password");
  await expect(password).toBeFocused();
  expect(
    await password.evaluate((input: HTMLInputElement) => [
      input.selectionStart,
      input.selectionEnd,
    ]),
  ).toEqual([0, PASSWORD.length]);
  // The code is used up; the name is still right.
  await expect(page.getByLabel("Authentication code")).toHaveValue("");
  await expect(page.getByLabel("Username")).toHaveValue(USERNAME);
});

test("a failed first-run check explains itself and can be repeated", async ({
  page,
}) => {
  let working = false;
  await page.route("**/api/v1/auth/bootstrap-status", (route) =>
    working
      ? route.fulfill({ json: { bootstrap_required: true } })
      : route.fulfill({
          json: {
            error: "bootstrap_status_store_unavailable",
            message: "Operator store could not be read",
            recovery:
              "Restore control-plane storage access, then refresh first-run state.",
          },
          status: 503,
        }),
  );
  await page.goto("/");

  const notice = page.getByRole("main");
  await expect(notice).toContainText("Signing in may not work right now");
  await expect(notice).toContainText("Operator store could not be read");
  await expect(notice).toContainText("Restore control-plane storage access");
  // Signing in is still possible: the account may well exist.
  await expect(page.getByRole("button", { name: "Sign in" })).toBeEnabled();

  working = true;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.getByRole("heading", { name: "Create the first admin account" }),
  ).toBeVisible();
});

test("an error page of a proxy is not shown to people", async ({ page }) => {
  await page.route("**/api/v1/auth/bootstrap-status", (route) =>
    route.fulfill({
      body: "<html><head><title>502 Bad Gateway</title></head><body><!-- proxy padding --><h1>502 Bad Gateway</h1></body></html>",
      contentType: "text/html",
      status: 502,
    }),
  );
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  const main = page.getByRole("main");
  await expect(main).toContainText("Signing in may not work right now");
  await expect(main).not.toContainText("<html>");
  await expect(main).not.toContainText("proxy padding");
});

test("an unreadable answer is not taken for a state", async ({ page }) => {
  await page.route("**/api/v1/auth/bootstrap-status", (route) =>
    route.fulfill({ body: "{", contentType: "application/json", status: 200 }),
  );
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.getByRole("main")).toContainText(
    "Signing in may not work right now",
  );
});

test("a broken sign-in passes on what the control plane reports", async ({
  page,
}) => {
  await answerFirstRunCheck(page, false);
  await page.route(LOGIN, (route) =>
    route.fulfill({
      json: {
        error: "operator_store_unavailable",
        message: "Operator records could not be loaded",
      },
      status: 500,
    }),
  );
  await page.goto("/");
  await fillIn(page);
  await page.getByRole("button", { name: "Sign in" }).click();

  const alert = page.getByRole("alert");
  await expect(alert).toContainText("Operator records could not be loaded");
  await expect(alert).toContainText("Nothing is assumed to have worked");
});
