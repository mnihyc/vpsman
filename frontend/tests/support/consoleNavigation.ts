import { expect, type Locator, type Page } from "@playwright/test";
import {
  pageForRoute,
  resolveRoute,
  routeHash,
  sectionForPage,
} from "../../src/console/routes";
import type { ActiveView } from "../../src/types";

const PAGE_READY_TIMEOUT_MS = 60_000;
const SHELL_LOAD_ATTEMPTS = 3;
const SIGN_IN_HEADING = /^(Sign in|Create )/;

/** Labels pages had before the redesign, for specs that still use them. */
const FORMER_LABELS: Record<string, string> = {
  "Access/Gateway sessions": "gateway_sessions",
  "Access/Operators": "operators",
  "Access/Overview": "overview",
  "Access/Privilege vault": "privilege_vault",
  "Access/VPS identities": "vps_identities",
  "Audit/Events": "events",
  "Audit/Job evidence": "job_evidence",
  "Audit/Retention & export": "retention_export",
  "Audit/Sessions": "sessions",
  "Automation/Agent updates": "agent_updates",
  "Automation/OS updates": "os_updates",
  "Automation/Rollouts": "rollouts",
  "Automation/Runbooks": "runbooks",
  "Automation/Schedules": "schedules",
  "Backups/Artifacts": "artifacts",
  "Backups/Migration": "migration",
  "Backups/Overview": "overview",
  "Backups/Policies": "policies",
  "Backups/Requests": "requests",
  "Backups/Restore": "restore",
  "Config/Overview": "overview",
  "Config/Per-VPS": "per_vps",
  "Config/Rules": "rules",
  "Config/Sources": "sources",
  "Config/VPS override patch": "bulk_patch",
  "Fleet/Alerts": "alerts",
  "Fleet/Assignments": "group_assignments",
  "Fleet/Bulk groups": "group_bulk",
  "Fleet/Groups": "groups",
  "Fleet/Instance detail": "instance_detail",
  "Fleet/Instances": "instances",
  "Fleet/Monitor": "monitor",
  "Home/Overview": "overview",
  "Jobs/Approvals": "approvals",
  "Jobs/Artifacts": "artifacts",
  "Jobs/Dispatch": "dispatch",
  "Jobs/History": "history",
  "Jobs/Scheduled runs": "scheduled_runs",
  "Network/Evidence": "evidence",
  "Network/Graph": "graph",
  "Network/OSPF": "ospf",
  "Network/Overview": "overview",
  "Network/Port forwards": "port_forwards",
  "Network/Tests": "tests",
  "Network/Tunnel plans": "tunnel_plans",
  "Observability/Alerts": "alerts",
  "Observability/Dashboards": "dashboards",
  "Observability/Event webhooks": "webhooks",
  "Observability/Fleet metrics": "fleet_metrics",
  "Observability/Network metrics": "network_metrics",
  "Observability/Ping targets": "ping_targets",
  "Observability/Shared views": "shared_views",
  "Remote Operations/Bulk files": "bulk_files",
  "Remote Operations/Files": "files",
  "Remote Operations/Processes": "processes",
  "Remote Operations/Services": "services",
  "Remote Operations/Storage": "storage",
  "Remote Operations/Terminal": "terminal",
  "Remote Operations/Transfers": "transfers",
  "System/Capacity": "capacity",
  "System/Maintenance": "maintenance",
  "System/Overview": "overview",
  "System/Preferences": "preferences",
  "System/Suite config": "suite_config",
};

export async function activate(locator: Locator) {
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

/**
 * Opens a page by its internal ids or by the labels it had before the
 * redesign, and waits until it has rendered. Clicking through the sidebar and
 * tabs is covered by the navigation spec.
 */
export async function openConsoleSubpage(
  page: Page,
  view: string,
  subpage: string,
) {
  await waitForConsoleShell(page);
  const route = resolveRoute(
    view as ActiveView,
    FORMER_LABELS[`${view}/${subpage}`] ?? subpage,
  );
  await page.evaluate((hash) => {
    window.location.hash = hash;
  }, routeHash(route));
  const target = pageForRoute(route);
  const heading = sectionForPage(target).label;
  await expect(
    page.getByRole("heading", { level: 1, name: heading }),
  ).toBeVisible({ timeout: 10_000 });
  await waitForPageReady(page);
}

/** The page module has loaded and its first data is on screen. */
export async function waitForPageReady(page: Page) {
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
