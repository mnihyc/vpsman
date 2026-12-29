import { expect, test, type Page } from "@playwright/test";
import { openAt, answerWith, goTo } from "./support/runHelpers";
import { pageProblems } from "./support/pageChecks";

async function openSidebar(page: Page, isMobile: boolean) {
  if (isMobile)
    await page
      .getByRole("navigation", { name: "Shortcuts" })
      .getByRole("button", { name: "More" })
      .click();
}
const inbox = (page: Page) =>
  page.getByRole("dialog", { name: "Recent messages" });

test("messages survive dismissal in this tab, with no replay of old actions", async ({
  page,
  isMobile,
}) => {
  await openAt(page, "#/home");
  await openSidebar(page, isMobile);
  await page.getByRole("button", { name: /^Showing All servers/ }).click();
  const scope = page.getByRole("dialog", { name: "Choose servers to show" });
  await scope.getByRole("combobox", { name: "Servers to show" }).fill("sfo");
  await scope.getByRole("button", { name: "Save this filter" }).click();
  await scope.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Notifications", includeHidden: true }),
  ).toContainText("saved");
  await page.keyboard.press("Escape");
  if (isMobile) await page.keyboard.press("Escape");
  await goTo(page, "#/jobs");
  await openSidebar(page, isMobile);
  await page.getByRole("button", { name: "Recent messages" }).click();
  const sheet = inbox(page);
  await expect(sheet).toContainText("sfo");
  await expect(sheet.getByRole("button", { name: "Undo" })).toHaveCount(0);
  await sheet.getByRole("button", { name: "Problems", exact: true }).click();
  await expect(sheet).toContainText("No matching messages");
  await sheet.getByRole("button", { name: "Clear filters" }).click();
  await sheet.getByRole("button", { name: "Clear history" }).click();
  await expect(sheet).toContainText("No messages yet");
  expect(await pageProblems(page)).toEqual([]);
});

test("a failed source can be retried from Messages without replaying a write", async ({
  page,
  isMobile,
}) => {
  await openAt(page, "#/home");
  await answerWith(
    page,
    { method: "GET", path: /\/os-updates$/ },
    {
      status: 503,
      body: {
        error: "unavailable",
        message: "Package plans could not be read.",
      },
    },
  );
  await goTo(page, "#/automation/os-updates");
  await expect(page.getByText("Cannot load the update lists")).toBeVisible();
  await openSidebar(page, isMobile);
  await page
    .getByRole("button", { name: /Recent messages.*1 to retry/ })
    .click();
  const sheet = inbox(page);
  await sheet.getByRole("button", { name: "Try again" }).click();
  await expect(sheet.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await expect(sheet).toContainText("Cannot load the update lists");
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("group", { name: "OS updates data grid" }),
  ).toContainText("edge-sfo-01");
  await page.reload();
  await openSidebar(page, isMobile);
  await page.getByRole("button", { name: "Recent messages" }).click();
  await expect(inbox(page)).toContainText("No messages yet");
});
