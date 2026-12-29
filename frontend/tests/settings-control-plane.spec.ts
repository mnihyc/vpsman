import { expect, test, type Page } from "@playwright/test";
import {
  confirmAndUnlock,
  goTo,
  onlyPhoneTestsOnPhones,
  openConsoleAt,
  sent,
} from "./support/configActions";
import { pageProblems } from "./support/pageChecks";

onlyPhoneTestsOnPhones();

const PAGE = "#/settings/control-plane";
const FILE = "/api/v1/admin/suite-config";
type Saved = { confirmed: boolean; privilege_assertion: unknown; toml: string };

const setting = (page: Page, name: string) =>
  page.getByLabel(name, { exact: true });
const review = (page: Page) =>
  page.getByRole("button", { name: "Review changes" });
const bar = (page: Page) =>
  page.getByRole("region", { name: "Unsaved changes" });

/** Another admin changes one line of the file, comments and all. */
async function somebodyElseSaves(page: Page, line: string, instead: string) {
  await page.evaluate(
    async ({ from, path, to }) => {
      const { toml } = await (await fetch(path)).json();
      if (!toml.includes(from)) throw new Error(`no line ${from}`);
      await fetch(path, {
        body: JSON.stringify({ toml: toml.replace(from, to) }),
        method: "PUT",
      });
    },
    { from: line, path: FILE, to: instead },
  );
}

test("only the changed line of the file is different", async ({ page }) => {
  await openConsoleAt(page, PAGE);
  const before = await page.evaluate(
    async (path) => (await (await fetch(path)).json()).toml as string,
    FILE,
  );
  await setting(page, "Servers worked on at once").fill("96");
  await expect(page.getByText("Was: 64 servers")).toBeVisible();
  await review(page).click();
  const dialog = page.getByRole("dialog", {
    name: "Change 1 setting of the control plane?",
  });
  await expect(dialog.getByRole("listitem")).toContainText([
    "64 servers to 96 servers",
  ]);
  await expect(dialog).not.toContainText("restart");
  await confirmAndUnlock(page, dialog, "Change 1 setting");
  await expect(page.getByText("Settings saved")).toBeVisible();
  await expect(bar(page)).toHaveCount(0);

  const [request] = await sent<Saved>(page, "suiteConfigs");
  expect(request).toMatchObject({
    confirmed: true,
    privilege_assertion: {
      assertion_hex: expect.stringMatching(/^[0-9a-f]{64}$/),
    },
  });
  const changed = (text: string) => text.split("\n");
  const old = changed(before);
  expect(
    changed(request.toml).filter((line, index) => line !== old[index]),
  ).toEqual(["dispatcher_in_flight = 96"]);
});

test("says which service has to be restarted", async ({ page }) => {
  await openConsoleAt(page, PAGE);
  await setting(page, "Database connections of the API").fill("40");
  await expect(bar(page)).toContainText("with a restart of the API");
  await review(page).click();
  const dialog = page.getByRole("dialog", { name: /^Change 1 setting/ });
  await expect(dialog).toContainText("Takes effect after a restart of the API");
  await confirmAndUnlock(page, dialog, "Change 1 setting");
  await expect(
    page.getByText("Saved. Restart the API to use the new values"),
  ).toBeVisible();
});

test("wrong values are named and cannot be reviewed", async ({ page }) => {
  await openConsoleAt(page, PAGE);
  await setting(page, "Database connections of the API").fill("0");
  await expect(
    setting(page, "Database connections of the API"),
  ).toHaveAttribute("aria-invalid", "true");
  await expect(review(page)).toBeDisabled();
  await setting(page, "Database connections of the API").fill("");
  await expect(review(page)).toBeDisabled();
  await bar(page).getByRole("button", { name: "Discard" }).click();
  await expect(setting(page, "Database connections of the API")).toHaveValue("32");
  await expect(bar(page)).toHaveCount(0);
});

test.describe("when another admin saves meanwhile", () => {
  test("both changes end up in the file", async ({ page }) => {
    await openConsoleAt(page, PAGE);
    await setting(page, "Servers worked on at once").fill("96");
    await somebodyElseSaves(page, "tick_secs = 30", "tick_secs = 45 # quieter");
    await review(page).click();
    await expect(bar(page)).toContainText("Somebody else changed the file");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("button", { name: "Put my changes into it" }).click();
    await review(page).click();
    const dialog = page.getByRole("dialog", { name: /^Change 1 setting/ });
    await confirmAndUnlock(page, dialog, "Change 1 setting");
    await expect(page.getByText("Settings saved")).toBeVisible();
    const { toml } = (await sent<Saved>(page, "suiteConfigs")).at(-1)!;
    expect(toml).toContain("tick_secs = 45 # quieter");
    expect(toml).toContain("dispatcher_in_flight = 96");
  });

  test("an open review is not sent over theirs", async ({ page }) => {
    await openConsoleAt(page, PAGE);
    await setting(page, "Servers worked on at once").fill("96");
    await review(page).click();
    const dialog = page.getByRole("dialog", { name: /^Change 1 setting/ });
    await expect(dialog).toBeVisible();
    await somebodyElseSaves(page, "tick_secs = 30", "tick_secs = 45");
    await confirmAndUnlock(page, dialog, "Change 1 setting");
    await expect(dialog.getByRole("alert")).toBeVisible();
    // Theirs is the only save.
    expect(await sent(page, "suiteConfigs")).toHaveLength(1);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(bar(page)).toContainText("Somebody else changed the file");
  });
});

test("the whole file is saved exactly as it was written", async ({ page }) => {
  await openConsoleAt(page, PAGE);
  const mode = page.getByRole("group", { name: "Edit as" });
  await mode.getByText("Text", { exact: true }).click();
  const text = page.getByLabel("Settings as TOML");
  const before = await text.inputValue();

  await text.fill(`${before}\nnot toml`);
  await expect(review(page)).toBeDisabled();
  await expect(mode.getByRole("button", { name: "Form" })).toBeDisabled();

  // Readable, but not a name the control plane knows. It never says which.
  await text.fill(`${before}\n[api]\nportt = 1\n`);
  await expect(text).toHaveValue(`${before}\n[api]\nportt = 1\n`);

  const commented = `# Reviewed in December.\n${before}`;
  await text.fill(commented);
  await review(page).click();
  const dialog = page.getByRole("dialog", { name: "Save the new text?" });
  await expect(dialog).toContainText("Every value stays as it is.");
  await confirmAndUnlock(page, dialog, "Save the text");
  await expect(page.getByText("Settings saved")).toBeVisible();
  expect((await sent<Saved>(page, "suiteConfigs")).at(-1)?.toml).toBe(commented);
});

test("a draft survives Form and Text and asks before it is lost", async ({
  page,
}) => {
  await openConsoleAt(page, PAGE);
  await setting(page, "Servers worked on at once").fill("96");
  const mode = page.getByRole("group", { name: "Edit as" });
  await mode.getByText("Text", { exact: true }).click();
  await expect(page.getByLabel("Settings as TOML")).toHaveValue(
    /dispatcher_in_flight = 96/,
  );
  await mode.getByText("Form", { exact: true }).click();
  await expect(setting(page, "Servers worked on at once")).toHaveValue("96");
  // A link to one of its own settings is not leaving.
  await goTo(page, `${PAGE}/worker.tick_secs`);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await goTo(page, "#/settings/health");
  await expect(page.getByRole("dialog")).toContainText("have not been saved");
});

test("only what differs from the default can be shown alone", async ({
  page,
}) => {
  await openConsoleAt(page, PAGE);
  await expect(setting(page, "Servers worked on at once")).toBeVisible();
  const all = await page.locator("[data-setting]").count();
  const filter = page.getByRole("checkbox", {
    name: /^Only different from the default \(\d+\)$/,
  });
  const own = Number((await filter.locator("..").innerText()).match(/\((\d+)\)/)?.[1]);
  await filter.check();
  await expect(page.locator("[data-setting]")).toHaveCount(own);
  expect(own).toBeLessThan(all);
  await filter.uncheck();
  await page.getByLabel("Find a setting").fill("sign-in");
  await expect(
    page.getByRole("region", { name: "Sign-in protection" }),
  ).toBeVisible();
  await expect(setting(page, "Servers worked on at once")).toHaveCount(0);
});

test("the form and its review read well on a phone", async ({ page }) => {
  await page.setViewportSize({ height: 700, width: 360 });
  await openConsoleAt(page, PAGE);
  await setting(page, "Failed sign-ins per account").fill("6");
  expect(await pageProblems(page)).toEqual([]);
  await review(page).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(await pageProblems(page)).toEqual([]);
});
