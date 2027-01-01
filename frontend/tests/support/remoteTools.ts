import { expect, type Locator, type Page } from "@playwright/test";
import { fillUnlockDialog, waitForConsoleShell, waitForPageReady } from "./consoleNavigation";

/** Helpers for the specs of the Remote tools. */

export const EDGE = "agent-sfo-01";

export async function openAddress(page: Page, address: string) {
  await page.goto(address);
  await waitForConsoleShell(page);
  await waitForPageReady(page);
}

/** The jobs the mocked control plane was asked to start, by their command. */
export async function sentJobs(
  page: Page,
  command?: string,
): Promise<Array<Record<string, unknown> & { operation: Record<string, unknown> }>> {
  return page.evaluate(
    (wanted) =>
      (
        window as unknown as {
          __vpsmanTestRequests: {
            jobs: Array<Record<string, unknown> & { operation: Record<string, unknown> }>;
          };
        }
      ).__vpsmanTestRequests.jobs.filter(
        (job) => !wanted || job.command === wanted,
      ),
    command,
  );
}

export function dialog(page: Page, name: string | RegExp): Locator {
  return page.getByRole("dialog", { name });
}

export function row(page: Page, id: string): Locator {
  return page.locator(`[data-row-id="${id}"]`);
}

/** Picks an action of a row: a button in the row, or an entry of its "…" menu. */
export async function chooseRowAction(page: Page, id: string, action: string) {
  await row(page, id).hover();
  const inRow = row(page, id)
    .getByRole("button")
    .and(page.locator(`[aria-label^="${action}: "]`));
  if ((await inRow.count()) > 0) {
    await inRow.click();
    return;
  }
  await row(page, id).getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { exact: true, name: action }).click();
}

/** What is rarely needed under Transfers. A phone has it in one menu. */
export async function openRareTransferTool(
  page: Page,
  isMobile: boolean,
  name: "Advanced transfer" | "Saved files",
) {
  if (isMobile) {
    await page.getByRole("button", { name: "More for transfers" }).click();
    await page.getByRole("menuitem", { name }).click();
    return;
  }
  await page.getByRole("button", { exact: true, name }).click();
}

/** Answers the unlock dialog that an action has opened. */
export async function unlockWhenAsked(page: Page) {
  await expect(dialog(page, /unlock/i)).toBeVisible();
  await fillUnlockDialog(page);
}

/**
 * "Refresh" pressed twice by accident, once the page has settled. For a moment
 * after an answer the same question is not asked again.
 */
export async function refreshTwice(page: Page) {
  const button = page.getByRole("button", { exact: true, name: "Refresh" });
  await expect(button).toBeEnabled();
  await page.waitForTimeout(700);
  await clickTwice(button);
}

/** Two clicks as fast as a finger can bounce. */
export async function clickTwice(button: Locator) {
  await button.evaluate((element) => {
    (element as HTMLButtonElement).click();
    (element as HTMLButtonElement).click();
  });
}
