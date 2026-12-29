import { expect, test, type Page } from "@playwright/test";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import {
  fillUnlockDialog,
  lockPrivilegeFromVault,
  unlockPrivilegeFromTop,
  waitForConsoleShell,
} from "./support/consoleNavigation";

const SUPER_PASSWORD = "local-super-password";
const SALT = "00112233445566778899aabbccddeeff";

test.beforeEach(({ isMobile }) => {
  test.skip(isMobile, "the same dialog and rules apply on a phone");
});

function stored(page: Page, key: string): Promise<string | null> {
  return page.evaluate((name) => window.localStorage.getItem(name), key);
}

const grant = (page: Page) => stored(page, "vpsman.privilegeGrant");

async function seedSavedUnlock(page: Page, value: string) {
  await page.addInitScript((record) => {
    window.localStorage.setItem("vpsman.privilegeGrant", record);
  }, value);
}

function savedUnlock(): string {
  return JSON.stringify({
    material: { superKeyHex: "c".repeat(64) },
    operatorId: "99999999-aaaa-4bbb-8ccc-000000000001",
    version: 1,
  });
}

function verifications(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      (
        window as typeof window & {
          __vpsmanTestRequests?: { privilegeVerifications?: unknown[] };
        }
      ).__vpsmanTestRequests?.privilegeVerifications?.length ?? 0,
  );
}

function sidebarButton(page: Page, name: RegExp) {
  return page.locator(".app > .sidebar").getByRole("button", { name });
}

async function openUnlock(page: Page) {
  await sidebarButton(page, /^Locked/).click();
  return page.getByRole("dialog", { exact: true, name: "Unlock" });
}

test("Enter submits, and the console is unlocked", async ({ page }) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  await page.goto("/");
  await waitForConsoleShell(page);
  const dialog = await openUnlock(page);
  await dialog.getByLabel("Super password").fill(SUPER_PASSWORD);
  await dialog.getByLabel("Salt").fill(SALT);
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(sidebarButton(page, /^Unlocked/)).toBeVisible();
});

test("the unlock survives a reload, reaches other tabs and ends in all of them", async ({
  context,
  page,
}) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  await page.goto("/");
  await unlockPrivilegeFromTop(page);
  const saved = (await grant(page))!;
  expect(JSON.parse(saved)).toMatchObject({
    material: { superKeyHex: expect.stringMatching(/^[0-9a-f]{64}$/) },
    operatorId: "99999999-aaaa-4bbb-8ccc-000000000001",
    version: 1,
  });
  // Only the derived key is kept, never what was typed.
  expect(saved).not.toContain(SUPER_PASSWORD);
  expect(saved).not.toContain(SALT);

  await page.reload();
  await waitForConsoleShell(page);
  await expect(sidebarButton(page, /^Unlocked/)).toBeVisible();
  await expect.poll(() => verifications(page)).toBe(1);

  const other = await context.newPage();
  await installConsoleApiMock(other, { storedAuthSession: true });
  await other.goto("/");
  await waitForConsoleShell(other);
  await expect(sidebarButton(other, /^Unlocked/)).toBeVisible();

  await sidebarButton(page, /^Unlocked/).click();
  const question = page.getByRole("dialog", {
    name: "Lock sensitive actions?",
  });
  await question.getByRole("button", { name: "Cancel" }).click();
  expect(await grant(page)).not.toBeNull();

  await lockPrivilegeFromVault(page);
  expect(await grant(page)).toBeNull();
  await expect(sidebarButton(other, /^Locked/)).toBeVisible();
  await other.close();
  await page.reload();
  await waitForConsoleShell(page);
  await expect(sidebarButton(page, /^Locked/)).toBeVisible();
});

test("an action asks for the unlock and then simply goes on", async ({
  page,
}) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  await page.goto("/#/automation/os-updates/agent-sfo-01");
  await waitForConsoleShell(page);
  const jobs = () =>
    page.evaluate(
      () =>
        (
          window as typeof window & {
            __vpsmanTestRequests?: { jobs?: unknown[] };
          }
        ).__vpsmanTestRequests?.jobs?.length ?? 0,
    );
  const before = await jobs();
  const check = page.getByRole("button", { name: "Check again" });
  const dialog = page.getByRole("dialog", { exact: true, name: "Unlock" });

  await check.click();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect(await jobs()).toBe(before);

  await check.click();
  await fillUnlockDialog(page);
  await expect.poll(jobs).toBe(before + 1);
});

test("a passphrase kept on this browser replaces the super password", async ({
  page,
}) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  await page.goto("/");
  await waitForConsoleShell(page);
  let dialog = await openUnlock(page);
  await dialog.getByLabel("Super password").fill(SUPER_PASSWORD);
  await dialog.getByLabel("Salt").fill(SALT);
  await dialog
    .getByRole("checkbox", { name: /Remember on this browser/ })
    .check();
  await dialog.getByLabel("New passphrase").fill("a local passphrase");
  await dialog.getByRole("button", { exact: true, name: "Unlock" }).click();
  await expect(dialog).toBeHidden();
  const vault = (await stored(page, "vpsman.privilegeVault"))!;
  expect(vault).not.toContain(SUPER_PASSWORD);
  expect(vault).not.toContain(SALT);

  await lockPrivilegeFromVault(page);
  dialog = await openUnlock(page);
  await dialog.getByLabel("Passphrase").fill("not the passphrase");
  await dialog.getByRole("button", { exact: true, name: "Unlock" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByLabel("Passphrase").fill("a local passphrase");
  await dialog.getByRole("button", { exact: true, name: "Unlock" }).click();
  await expect(dialog).toBeHidden();
  await expect(sidebarButton(page, /^Unlocked/)).toBeVisible();
});

test("a saved unlock is kept while the gateway cannot check it", async ({
  page,
}) => {
  await installConsoleApiMock(page, {
    privilegeVerificationFailure: "unavailable",
    storedAuthSession: true,
  });
  await seedSavedUnlock(page, savedUnlock());
  await page.goto("/");
  await waitForConsoleShell(page);
  const dialog = page.getByRole("dialog", { exact: true, name: "Unlock" });
  await expect(dialog).toContainText("It is still saved");
  expect(await grant(page)).not.toBeNull();
});

test("a damaged saved unlock is removed and explained", async ({ page }) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  await seedSavedUnlock(page, "{malformed");
  await page.goto("/");
  await waitForConsoleShell(page);
  await expect(
    page.getByRole("dialog", { exact: true, name: "Unlock" }),
  ).toContainText("damaged and has been removed");
  expect(await grant(page)).toBeNull();
});

test("signing out wins over an unlock that is still being checked", async ({
  page,
}) => {
  await installConsoleApiMock(page, {
    privilegeVerificationDelayMs: 3_000,
    storedAuthSession: true,
  });
  await seedSavedUnlock(page, savedUnlock());
  await page.goto("/");
  await waitForConsoleShell(page);
  await expect.poll(() => verifications(page)).toBe(1);
  await sidebarButton(page, /^Account/).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.waitForTimeout(3_500);
  expect(await grant(page)).toBeNull();
});

for (const { answer, says, saysNot } of [
  {
    answer: "denied" as const,
    says: "The super password or the salt is wrong",
    saysNot: "did not answer",
  },
  {
    answer: "unavailable" as const,
    says: /unavailable|not reach|did not answer/i,
    saysNot: "is wrong",
  },
]) {
  test(`${answer}: stays locked, stores nothing and names the real reason`, async ({
    page,
  }) => {
    await installConsoleApiMock(page, {
      privilegeVerificationFailure: answer,
      storedAuthSession: true,
    });
    await page.goto("/");
    await waitForConsoleShell(page);
    const dialog = await openUnlock(page);
    await dialog.getByLabel("Super password").fill("some-password");
    await dialog.getByLabel("Salt").fill(SALT);
    await dialog
      .getByRole("checkbox", { name: /Remember on this browser/ })
      .check();
    await dialog.getByLabel("New passphrase").fill("a local passphrase");
    await dialog.getByRole("button", { exact: true, name: "Unlock" }).click();
    const problem = dialog.getByRole("alert");
    await expect(problem).toContainText(says);
    await expect(problem).not.toContainText(saysNot);
    expect(await grant(page)).toBeNull();
    expect(await stored(page, "vpsman.privilegeVault")).toBeNull();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(sidebarButton(page, /^Locked/)).toBeVisible();
  });
}
