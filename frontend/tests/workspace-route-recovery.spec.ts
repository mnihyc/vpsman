import { expect, test } from "@playwright/test";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import { waitForConsoleShell } from "./support/consoleNavigation";

test.beforeEach(async ({ page }) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
});

test("console shell recovers from two interrupted entry-module loads", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name.includes("mobile"),
    "the shared shell recovery is exercised once on desktop",
  );

  let mainModuleRequests = 0;
  await page.route("**/src/main.tsx", async (route) => {
    mainModuleRequests += 1;
    if (mainModuleRequests <= 2) {
      await route.abort("connectionreset");
      return;
    }
    await route.continue();
  });

  await page.goto("/");
  await waitForConsoleShell(page);

  await expect(page.locator(".app")).toBeVisible();
  expect(mainModuleRequests).toBe(3);
});

test("console startup presents recovery after its bounded retries", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name.includes("mobile"),
    "the shared startup recovery is exercised once on desktop",
  );

  let mainModuleRequests = 0;
  await page.route("**/src/main.tsx", async (route) => {
    mainModuleRequests += 1;
    if (mainModuleRequests <= 3) {
      await route.abort("connectionreset");
      return;
    }
    await route.continue();
  });

  await page.goto("/#/system/preferences");

  const recovery = page.getByRole("alert");
  await expect(
    recovery.getByRole("heading", { name: "The console could not start" }),
  ).toBeVisible({ timeout: 10_000 });
  await expect(recovery).toContainText("two automatic retries");
  await expect(recovery).toContainText("Nothing was sent");
  expect(mainModuleRequests).toBe(3);

  await waitForConsoleShell(page);
  await expect(recovery).toHaveCount(0);
  // The former address of the preferences opens the page that has them now.
  await expect(page).toHaveURL(/#\/settings$/);
  expect(mainModuleRequests).toBe(4);
});

test("console checks do not hide non-transient startup defects", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name.includes("mobile"),
    "the shared startup failure classification is exercised once on desktop",
  );

  let mainModuleRequests = 0;
  await page.route("**/src/main.tsx", async (route) => {
    mainModuleRequests += 1;
    await route.fulfill({
      body: 'throw new Error("synthetic non-transient startup defect");',
      contentType: "text/javascript",
    });
  });

  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "The console could not start" }),
  ).toBeVisible({ timeout: 10_000 });
  await expect(waitForConsoleShell(page, 500)).rejects.toThrow(
    "synthetic non-transient startup defect",
  );
  expect(mainModuleRequests).toBe(3);
});

test("a page that never finishes loading can be recovered", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name.includes("mobile"),
    "the shared page boundary is exercised once on desktop",
  );

  let requests = 0;
  let release: (() => void) | undefined;
  await page.route("**/BackupsPages*", async (route) => {
    requests += 1;
    if (requests === 1) {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      await route.abort("timedout").catch(() => undefined);
      return;
    }
    await route.continue();
  });

  await page.goto("/#/home");
  await waitForConsoleShell(page);
  const sidebar = page.getByRole("navigation", { name: "Main" });
  await sidebar.getByRole("link", { name: "Backups" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Backups" }),
  ).toBeVisible();
  await expect(
    page.getByRole("status", { name: "Loading the page" }),
  ).toBeVisible();

  const failure = page.getByRole("alert").filter({
    hasText: "This page could not be loaded",
  });
  await expect(failure).toBeVisible({ timeout: 20_000 });
  // Only this page is affected; the rest of the console goes on.
  await sidebar.getByRole("link", { name: "Home" }).click();
  await expect(failure).toHaveCount(0);
  await expect(page.locator(".home")).toBeVisible();
  await sidebar.getByRole("link", { name: "Backups" }).click();
  await expect(failure.or(page.locator(".pageBody > *").first())).toBeVisible();

  release?.();
  if (await failure.isVisible()) {
    await failure.getByRole("button", { name: "Reload the console" }).click();
    await waitForConsoleShell(page);
  }
  await expect(
    page.getByRole("status", { name: "Loading the page" }),
  ).toHaveCount(0, { timeout: 20_000 });
  await expect(failure).toHaveCount(0);
  await expect(page).toHaveURL(/#\/backups$/);
  expect(requests).toBeGreaterThanOrEqual(2);
});

test.describe("without bootstrap JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("console startup still exposes a working reload action", async ({
    page,
  }, testInfo) => {
    test.skip(
      testInfo.project.name.includes("mobile"),
      "the shared static startup fallback is exercised once on desktop",
    );

    await page.goto("/");

    const recovery = page.getByRole("alert");
    await expect(
      recovery.getByRole("heading", { name: "The console could not start" }),
    ).toBeVisible({ timeout: 12_000 });
    await expect(recovery).toContainText(
      "Loading was interrupted. Nothing was sent.",
    );
    await expect(
      recovery.getByRole("link", { name: "Reload" }),
    ).toHaveAttribute("href", "./");
  });
});
