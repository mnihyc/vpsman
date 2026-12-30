import { expect, test, type Page } from "@playwright/test";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import { waitForConsoleShell } from "./support/consoleNavigation";

const files = "#/run/files";

async function interrupt(
  page: Page,
  name: string,
  options: { once?: boolean; hold?: Promise<void> } = {},
) {
  await installConsoleApiMock(page, { storedAuthSession: true });
  let attempts = 0;
  let navigations = 0;
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame())
      navigations += 1;
  });
  // Source modules on the development server and content-hashed production assets.
  const path = new RegExp("/" + name + "(?:-[^/]+)?[.](?:tsx|js)$");
  await page.route(
    (url) => path.test(url.pathname),
    async (route) => {
      attempts++;
      await options.hold;
      if (options.once && attempts > 1) await route.continue();
      else await route.abort("connectionreset");
    },
  );
  return { attempts: () => attempts, navigations: () => navigations };
}

test("an interrupted first page gets a fresh request and preserves the address", async ({
  page,
}) => {
  const requests = await interrupt(page, "RemotePages", { once: true });
  await page.goto("/" + files);
  // Querying a locator via Chromium can set userActivation. Observe only
  // the network until the fresh request so this is a genuinely idle visit.
  await expect.poll(requests.attempts, { timeout: 16000 }).toBe(2);
  await expect(page.getByLabel("File or folder")).toBeVisible({
    timeout: 20000,
  });
  expect(requests.attempts()).toBe(2);
  expect(requests.navigations()).toBeLessThanOrEqual(2);
  await expect(page).toHaveURL(/#\/run\/files$/);
});

test("typing in the palette prevents an automatic reload while the first page loads", async ({
  page,
}) => {
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const requests = await interrupt(page, "RemotePages", { hold });
  await page.goto("/" + files);
  await waitForConsoleShell(page);
  await expect.poll(requests.attempts).toBe(1);
  const search = page
    .getByRole("dialog", { name: "Search and commands" })
    .getByRole("combobox");
  try {
    await page.keyboard.press("ControlOrMeta+k");
    await search.fill("terminal sfo");
  } finally {
    release();
  }
  await expect(page.locator(".pageError")).toContainText(
    "This page could not be loaded",
  );
  await expect(search).toHaveValue("terminal sfo");
  expect(requests.navigations()).toBe(1);
});

test("a missing first page stops retrying and offers recovery", async ({
  page,
}) => {
  const requests = await interrupt(page, "RemotePages");
  await page.goto("/" + files);
  await expect.poll(requests.navigations, { timeout: 16000 }).toBe(2);
  const failure = page.locator(".pageError");
  await expect(failure).toContainText("This page could not be loaded");
  await expect(
    failure.getByRole("button", { name: "Reload the console" }),
  ).toBeVisible();
  expect(requests.navigations()).toBe(2);
});

test("a broken link to another section keeps the live console in this tab", async ({
  page,
}) => {
  const requests = await interrupt(page, "BackupsPages");
  const terminal = "#/server/agent-sfo-01/terminal";
  await page.goto("/" + terminal);
  await waitForConsoleShell(page);
  await expect(page.locator(".xterm-rows")).toContainText("ready", {
    timeout: 15000,
  });
  await page.evaluate(() => (location.hash = "#/backups"));
  const fallback = page.getByRole("link", { name: "Open in a new tab" });
  await expect(fallback).toHaveAttribute("href", /#\/backups$/);
  await expect(fallback).toHaveAttribute("target", "_blank");
  await page.goBack();
  await expect(page).toHaveURL(/#\/server\/agent-sfo-01\/terminal$/);
  await expect(page.locator(".xterm-rows")).toContainText("ready");
  expect(requests.navigations()).toBe(1);
});

test("losing the enrollment form leaves the key list usable", async ({
  page,
}) => {
  const requests = await interrupt(page, "AddServerSheet");
  await page.goto("/#/settings/server-keys");
  const button = page
    .getByRole("main")
    .getByRole("button", { name: "Add server" });
  await button.click();
  const sheet = page.getByRole("dialog", { name: "Add server" });
  await expect(sheet).toContainText("This page could not be loaded");
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(button).toBeVisible();
  expect(requests.navigations()).toBe(1);
});
