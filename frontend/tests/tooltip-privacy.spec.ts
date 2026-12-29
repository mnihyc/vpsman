import { expect, test, type Page } from "@playwright/test";
import type { AuditLogRecord } from "../src/types";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import {
  waitForConsoleShell,
  waitForPageReady,
} from "./support/consoleNavigation";

/**
 * Tooltips and labels end up in screenshots, screen readers and browser
 * extensions. They may repeat what is on screen, never what is hidden, and
 * never what somebody has typed.
 */

test.beforeEach(({ isMobile }) => {
  test.skip(isMobile, "tooltips belong to a pointer");
});

/** Every attribute that a tooltip or a screen reader would read out. */
function hints(page: Page): Promise<string> {
  return page.evaluate(() =>
    [...document.querySelectorAll("*")]
      .flatMap((element) =>
        ["title", "aria-label", "aria-description", "alt"].map(
          (name) => element.getAttribute(name) ?? "",
        ),
      )
      .filter(Boolean)
      .join("\n"),
  );
}

test("a value that is only searched for is not revealed", async ({ page }) => {
  const hidden = "grid-hidden-search-secret-8c31";
  const audit: AuditLogRecord = {
    action: "job.dispatch_requested",
    actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
    command_hash: null,
    created_at: "2026-08-08T08:31:00Z",
    id: "audit-tooltip-privacy-0001",
    metadata: {
      command_type: "shell_argv",
      component: "job-submission-controller",
      hidden_search_only: hidden,
      origin_kind: "operator_request",
      result: "requested",
      target_count: 1,
    },
    target: "api:/api/v1/jobs",
  };
  await installConsoleApiMock(page, {
    auditLogsOverride: [audit],
    storedAuthSession: true,
  });
  await page.goto("/#/activity");
  await waitForConsoleShell(page);
  const row = page.locator(".gridBody [data-row-id]");
  await expect(row).toHaveCount(1);
  const cells = row.locator(".gridCellContent").filter({ hasText: /\S/ });
  for (const cell of await cells.all()) await cell.hover();
  expect(await hints(page)).not.toContain(hidden);
});

for (const { address, field } of [
  { address: "#/run", field: "Command" },
  { address: "#/home", field: "Search servers, pages and actions" },
]) {
  test(`what is typed into “${field}” stays in the field`, async ({ page }) => {
    const typed = "https://user:typed-secret-5d1f@example.invalid/control";
    await installConsoleApiMock(page, { storedAuthSession: true });
    await page.goto(`/${address}`);
    await waitForConsoleShell(page);
    await waitForPageReady(page);
    if (address === "#/home") await page.keyboard.press("ControlOrMeta+k");
    const input = page
      .getByRole("textbox", { exact: true, name: field })
      .or(page.getByRole("combobox", { exact: true, name: field }))
      .first();
    await input.fill(typed);
    await input.hover();
    await page.waitForTimeout(400);
    await input.blur();
    expect(await hints(page)).not.toContain("typed-secret-5d1f");
  });
}
