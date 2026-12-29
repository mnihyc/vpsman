import { expect, test } from "@playwright/test";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import { waitForConsoleShell } from "./support/consoleNavigation";

test("traffic and billing facts are offered only after asking for them", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "same field, reached through More");
  await installConsoleApiMock(page, { storedAuthSession: true });
  await page.goto("/#/servers");
  await waitForConsoleShell(page);
  await page.getByRole("button", { name: /^Showing All servers/ }).click();
  const input = page.getByRole("combobox", { name: "Servers to show" });
  await input.fill("v");

  const suggestions = page.getByRole("listbox", {
    name: "Servers to show suggestions",
  });
  const category = suggestions.getByRole("option", { name: /^Traffic & billing…/ });
  await expect(category).toHaveCount(1);
  for (const fact of ["Price", "Traffic quota", "Product"]) {
    await expect(suggestions.getByText(fact, { exact: true })).toHaveCount(0);
  }

  await category.click();
  await expect(input).toHaveValue("vps.rules:");
  for (const fact of ["Price", "Traffic quota", "Product"]) {
    await expect(suggestions.getByText(fact, { exact: true })).toBeVisible();
  }
  // Unfinished input is not an error while it is being typed.
  await expect(input).toHaveAttribute("aria-invalid", "false");
  await input.evaluate((element) => (element as HTMLInputElement).blur());
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await expect(
    page.getByText("Write a value after the colon."),
  ).toBeVisible();
});
