import { expect, type Page } from "@playwright/test";

/** Signs in to a real control plane; the mock has no part in these tests. */
export async function signInLive(
  page: Page,
  username: string,
  password: string,
): Promise<void> {
  await page.goto("/");
  const console_ = page.locator(".app");
  const signIn = page.getByRole("button", { exact: true, name: "Sign in" });
  await expect(console_.or(signIn).first()).toBeVisible({ timeout: 30_000 });
  if (await console_.isVisible()) return;
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await signIn.click();
  await expect(console_).toBeVisible({ timeout: 30_000 });
}
