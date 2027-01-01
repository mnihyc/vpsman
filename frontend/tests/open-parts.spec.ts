import { expect, test } from "@playwright/test";
import { goTo, openConsole, reload } from "./support/serverHelpers";

/** Parts with daily work in them start open; explanations start folded. */

test("a daily part starts open, and stays folded once somebody folds it", async ({
  page,
}) => {
  await openConsole(page, "#/automation/schedules/new");
  const form = page.getByRole("dialog", { name: "New schedule" });
  const options = form.locator("details[data-daily]").first();
  await expect(options).toHaveAttribute("open", "");
  await options.locator("summary").click();
  await expect(options).not.toHaveAttribute("open", "");

  // It is a matter of taste, so this browser keeps it for the next form.
  await goTo(page, "#/automation/schedules");
  await reload(page);
  await goTo(page, "#/automation/schedules/new");
  await expect(options).toBeVisible();
  await expect(options).not.toHaveAttribute("open", "");
  await options.locator("summary").click();
  await expect(options).toHaveAttribute("open", "");
  await reload(page);
  await expect(options).toHaveAttribute("open", "");
});
