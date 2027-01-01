import { expect, type Locator, type Page } from "@playwright/test";
import {
  resolveRoute,
  routeHash,
  sectionForPage,
  shownPage,
  showsOwnPage,
} from "../../src/console/routes";
import type { ActiveView } from "../../src/types";

const PAGE_READY_TIMEOUT_MS = 60_000;
const SHELL_LOAD_ATTEMPTS = 3;
const SIGN_IN_HEADING = /^(Sign in|Create )/;

async function activate(locator: Locator) {
  await expect(locator).toBeVisible({ timeout: 10_000 });
  await expect(locator).toBeEnabled({ timeout: 10_000 });
  await locator.evaluate((element) => (element as HTMLElement).click());
}

/** Waits for the signed-in console, signing in to the mock when asked. */
export async function waitForConsoleShell(page: Page, timeout = 10_000) {
  if (page.url() === "about:blank") await reloadConsole(page);
  const ready = page
    .locator(".app:visible, #boot-recovery[data-state=error]:visible")
    .or(page.getByRole("heading", { name: SIGN_IN_HEADING }))
    .first();
  let lastError: unknown;
  for (let attempt = 0; attempt < SHELL_LOAD_ATTEMPTS; attempt += 1) {
    try {
      await expect(ready).toBeVisible({ timeout });
      if (await page.locator(".app").isVisible()) return;
      if (await retryFailedStartup(page, attempt === 0)) continue;
      if (await signInToMock(page)) return;
      throw new Error("The console asks for a sign-in the mock cannot do");
    } catch (error) {
      lastError = error;
      if (attempt + 1 < SHELL_LOAD_ATTEMPTS && (await isBlank(page))) {
        await reloadConsole(page);
        continue;
      }
      throw error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/** Another page of the open area: in the sidebar, on a phone under the title. */
export async function openListedPage(page: Page, name: string) {
  await page
    .locator('nav[aria-label="Main"], .pageHead > .tabs')
    .getByRole("link", { exact: true, name })
    .click();
}

/**
 * Opens a page by its area and its internal id, and waits until it has
 * rendered. An id no page has opens the first page of the area, as in the
 * console. Clicking through the sidebar is covered by console-shell.spec.ts.
 */
export async function openConsoleSubpage(
  page: Page,
  view: string,
  subpage: string,
) {
  await waitForConsoleShell(page);
  const route = resolveRoute(view as ActiveView, subpage);
  await setAddress(page, routeHash(route));
  const target = shownPage(route);
  const section = sectionForPage(target);
  const heading =
    showsOwnPage(route) || section.pages.length === 1
      ? section.label
      : target.label;
  await expect(page.getByRole("heading", { level: 1 })).toContainText(heading, {
    timeout: 10_000,
  });
  await waitForPageReady(page);
}

/** Opens an address the way a pasted one does, without loading the console. */
export async function setAddress(page: Page, address: string) {
  await page.evaluate((hash) => {
    window.location.hash = hash;
  }, address);
}

/** The same, and waits until its page is there. */
export async function goTo(page: Page, address: string) {
  await setAddress(page, address);
  await waitForPageReady(page);
}

/** The page module has loaded and its first data is on screen. */
export async function waitForPageReady(page: Page) {
  // On a busy machine it may not even have begun to load. Each has a title.
  await expect(page.locator("h1, .pageError").first()).toBeAttached({
    timeout: PAGE_READY_TIMEOUT_MS,
  });
  await expect(
    page.getByRole("status", { name: "Loading the page" }),
  ).toHaveCount(0, { timeout: PAGE_READY_TIMEOUT_MS });
  const failure = page.locator(".pageError");
  if (await failure.isVisible()) {
    throw new Error(`Page failed to render: ${await failure.innerText()}`);
  }
}

/**
 * Closes the sheet of an object through its button. Esc right after a question
 * was answered may still reach that question while it fades out.
 */
export async function closeSheet(page: Page, name: string | RegExp) {
  const sheet = page.getByRole("dialog", { name });
  await sheet.getByRole("button", { exact: true, name: "Close" }).click();
  await expect(sheet).toBeHidden();
}

export async function unlockPrivilegeFromTop(page: Page) {
  await waitForConsoleShell(page);
  if (await isUnlocked(page)) return;
  await withSidebar(page, (sidebar) =>
    activate(sidebar.getByRole("button", { name: /^Locked/ })),
  );
  await fillUnlockDialog(page);
  await expectPrivilegeVerifiedForViewport(page);
}

/** Completes the unlock dialog, wherever it was opened from. */
export async function fillUnlockDialog(page: Page) {
  const dialog = page.getByRole("dialog", { name: /unlock/i });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel(/super password/i).fill("local-super-password");
  await dialog.getByLabel(/salt/i).fill("00112233445566778899aabbccddeeff");
  await activate(dialog.getByRole("button", { exact: true, name: "Unlock" }));
  await expect(dialog).toBeHidden();
}

export async function expectPrivilegeVerifiedForViewport(page: Page) {
  await withSidebar(page, (sidebar) =>
    expect(sidebar.getByRole("button", { name: /^Unlocked/ })).toBeVisible(),
  );
}

export async function lockPrivilegeFromVault(page: Page) {
  await withSidebar(page, (sidebar) =>
    activate(sidebar.getByRole("button", { name: /^Unlocked/ })),
  );
  const prompt = page.getByRole("dialog", { name: "Lock sensitive actions?" });
  await activate(prompt.getByRole("button", { exact: true, name: "Lock" }));
  await expect(prompt).toBeHidden();
  await withSidebar(page, (sidebar) =>
    expect(sidebar.getByRole("button", { name: /^Locked/ })).toBeVisible(),
  );
}

async function isUnlocked(page: Page) {
  return withSidebar(page, (sidebar) =>
    sidebar.getByRole("button", { name: /^Unlocked/ }).isVisible(),
  );
}

/** On a phone the sidebar is behind "More"; open it for the check. */
async function withSidebar<T>(
  page: Page,
  use: (sidebar: Locator) => Promise<T>,
): Promise<T> {
  const docked = page.locator(".app > .sidebar");
  if (await docked.isVisible()) return use(docked);
  await page
    .getByRole("navigation", { name: "Shortcuts" })
    .getByRole("button", { name: "More" })
    .click();
  const menu = page.locator(".mobileMenu");
  await expect(menu).toBeVisible();
  const result = await use(menu.locator(".sidebar"));
  // Choosing something closes the menu by itself; only looking does not.
  const chose = await expect(menu)
    .toBeHidden({ timeout: 400 })
    .then(() => true)
    .catch(() => false);
  if (!chose) {
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  }
  return result;
}

async function retryFailedStartup(page: Page, allowed: boolean) {
  const recovery = page.locator("#boot-recovery[data-state=error]");
  if (!(await recovery.isVisible().catch(() => false))) return false;
  const detail =
    (await recovery.locator("#boot-error").textContent())?.trim() ?? "";
  const transient =
    /dynamically imported module|importing a module script|unable to preload|startup timed out|^load failed$/i.test(
      detail,
    );
  if (!transient || !allowed) {
    throw new Error(`The console did not start: ${detail || "no details"}`);
  }
  await recovery.getByRole("link", { name: "Reload" }).click();
  await page.waitForLoadState("domcontentloaded").catch(() => undefined);
  return true;
}

async function signInToMock(page: Page) {
  const mocked = await page
    .evaluate(() =>
      Boolean(
        (window as typeof window & { __vpsmanTestRequests?: unknown })
          .__vpsmanTestRequests,
      ),
    )
    .catch(() => false);
  if (!mocked) return false;
  await page.getByLabel("Username").fill("console-admin");
  await page.getByLabel("Password").fill("local-super-password");
  await activate(page.getByRole("button", { name: "Sign in" }));
  await expect(page.locator(".app")).toBeVisible({ timeout: 10_000 });
  return true;
}

async function isBlank(page: Page) {
  return page
    .evaluate(
      () =>
        !document.querySelector(".app, h1") &&
        document.body.innerText.trim().length === 0,
    )
    .catch(() => false);
}

async function reloadConsole(page: Page) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      if (page.url() === "about:blank") {
        await page.goto("/", { waitUntil: "domcontentloaded" });
      } else {
        await page.reload({ waitUntil: "domcontentloaded" });
      }
      return;
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      if (!/ERR_NETWORK_CHANGED|ERR_ABORTED/.test(message)) break;
      await page.waitForTimeout(500 * (attempt + 1));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/** The box that selects the row of this object, in a table or on a card. */
export function rowBox(within: Page | Locator, id: string): Locator {
  return within
    .locator(`[data-row-id="${id}"]`)
    .getByRole("checkbox", { name: /^Select / });
}
