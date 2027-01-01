import { expect, test, type Page } from "@playwright/test";
import {
  confirmAndUnlock,
  setAddress,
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
      const { revision, toml } = await (await fetch(path)).json();
      if (!toml.includes(from)) throw new Error(`no line ${from}`);
      const answer = await fetch(path, {
        body: JSON.stringify({
          expected_revision: revision,
          toml: toml.replace(from, to),
        }),
        method: "PUT",
      });
      if (!answer.ok) throw new Error(`not saved: ${answer.status}`);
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

test("a save whose answer got lost is found in the file and not blamed on others", async ({
  page,
}) => {
  await openConsoleAt(page, PAGE);
  await setting(page, "Database connections of the worker").fill("12");
  await review(page).click();
  await page.evaluate((file) => {
    const send = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const answer = await send(input, init);
      if (init?.method === "PUT" && String(input).endsWith(file)) {
        window.fetch = send;
        throw new TypeError("Failed to fetch");
      }
      return answer;
    };
  }, FILE);
  const dialog = page.getByRole("dialog", { name: /^Change 1 setting/ });
  await confirmAndUnlock(page, dialog, "Change 1 setting");
  await expect(
    page.getByText("Saved. Restart the worker to use the new values"),
  ).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("Somebody else changed the file")).toHaveCount(0);
  await expect(
    setting(page, "Database connections of the worker"),
  ).toHaveValue("12");
  expect(await sent(page, "suiteConfigs")).toHaveLength(1);
});

test("a line of an older version that does nothing can be removed", async ({
  page,
}) => {
  await openConsoleAt(page, PAGE);
  const notice = page.getByText("One line in the file has no effect any more");
  await expect(notice).toHaveCount(0);
  const line = 'backup_policy_prune_object_store_dir = "/srv/backups"\n';
  await somebodyElseSaves(page, "tick_secs = 30\n", `tick_secs = 30\n${line}`);
  await page.getByRole("button", { name: "Read the file again" }).click();
  await expect(notice).toBeVisible();
  await expect(page.getByText("does not know these names")).toHaveCount(0);

  await page.getByRole("button", { name: "Remove it" }).click();
  await expect(notice).toHaveCount(0);
  await review(page).click();
  const dialog = page.getByRole("dialog", { name: /^Change 1 setting/ });
  await expect(dialog.getByRole("listitem")).toContainText([
    "worker.backup_policy_prune_object_store_dir/srv/backups to Not set",
  ]);
  await expect(dialog).not.toContainText("restart");
  await confirmAndUnlock(page, dialog, "Change 1 setting");
  await expect(page.getByText("Settings saved")).toBeVisible();
  await expect(notice).toHaveCount(0);
  const { toml } = (await sent<Saved>(page, "suiteConfigs")).at(-1)!;
  expect(toml).not.toContain("backup_policy_prune_object_store_dir");
  expect(toml).toContain("tick_secs = 30");
});

test("object storage counts only without a folder, and only when it is complete", async ({
  page,
}) => {
  await openConsoleAt(page, PAGE);
  await page.getByRole("button", { name: "About Folder for backups" }).hover();
  await expect(page.locator(".tooltip")).toContainText(
    "Clear it to use the object storage below. Files that are already here are not moved.",
  );
  await setting(page, "Folder for backups").fill("");
  await expect(review(page)).toBeEnabled();
  await setting(page, "Object storage address").fill("http://minio:9000");
  await expect(
    page.getByText("Only localhost may be reached with http://."),
  ).toBeVisible();
  await setting(page, "Object storage address").fill("https://s3.example.com");
  await setting(page, "Object storage bucket").fill("vpsman-files");
  await expect(
    page
      .getByText(/^Object storage needs its address, bucket, access key/)
      .first(),
  ).toBeVisible();
  await expect(review(page)).toBeDisabled();
  await setting(page, "Object storage access key").fill("/run/secrets/key");
  await setting(page, "Object storage secret key").fill("/run/secrets/secret");
  await review(page).click();
  const dialog = page.getByRole("dialog", { name: /^Change 5 settings/ });
  await expect(dialog).toContainText(
    "Takes effect after a restart of the API and the worker",
  );
});

test("a value without which a service cannot start is not taken away", async ({
  page,
}) => {
  await openConsoleAt(page, PAGE);
  const address = setting(page, "The gateway reaches the API at");
  await expect(
    page.getByRole("button", { name: "Clear: The gateway reaches the API at" }),
  ).toHaveCount(0);
  await address.fill("https://api:8080");
  await expect(
    page.getByText("Enter an address such as http://api:8080."),
  ).toBeVisible();
  await address.fill("");
  await expect(
    page.getByText("Enter a value. Without it the gateway cannot start."),
  ).toBeVisible();
  await expect(review(page)).toBeDisabled();
  // The text of the file says which setting it is about.
  await page
    .getByRole("group", { name: "Edit as" })
    .getByText("Text", { exact: true })
    .click();
  await expect(
    page.getByText("The gateway reaches the API at: Enter a value."),
  ).toBeVisible();
});

test("only the API restarts for the limits of internal requests", async ({
  page,
}) => {
  await openConsoleAt(page, PAGE);
  await setting(page, "Internal requests: connect within").fill("20");
  await expect(bar(page)).toContainText("with a restart of the API");
  await expect(bar(page)).not.toContainText("gateway");
  await review(page).click();
  const dialog = page.getByRole("dialog", { name: /^Change 1 setting/ });
  await expect(dialog).not.toContainText("disconnects agents");
  await confirmAndUnlock(page, dialog, "Change 1 setting");
  await expect(
    page.getByRole("button", { name: /Copy restart command/ }),
  ).toContainText("./update.sh restart api");
  await expect(
    page.getByRole("button", { name: /Copy restart command/ }),
  ).not.toContainText("gateway");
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

  test("comments changed as text are said to stay behind", async ({ page }) => {
    await openConsoleAt(page, PAGE);
    await page
      .getByRole("group", { name: "Edit as" })
      .getByText("Text", { exact: true })
      .click();
    const text = page.getByLabel("Settings as TOML");
    const before = await text.inputValue();
    const comment = "# Reviewed in December.\n";
    await text.fill(comment + before);
    await somebodyElseSaves(page, "tick_secs = 30", "tick_secs = 45");
    await review(page).click();
    const putIn = page.getByRole("button", { name: "Put my changes into it" });
    await expect(bar(page)).toContainText(
      "You changed only comments or line order.",
    );
    await expect(putIn).toHaveCount(0);

    await text.fill(
      comment + before.replace("dispatcher_batch = 128", "dispatcher_batch = 64"),
    );
    await expect(bar(page)).toContainText(
      "Your comments and line order are dropped.",
    );
    await putIn.click();
    await expect(text).toHaveValue(/dispatcher_batch = 64/);
    await expect(text).toHaveValue(/tick_secs = 45/);
    await expect(text).not.toHaveValue(/Reviewed in December/);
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
  const misspelled = before.replace("[api]\n", "[api]\nportt = 1\n");
  await text.fill(misspelled);
  await expect(
    page.getByText("It will not save the file with them: api.portt"),
  ).toBeVisible();
  await review(page).click();
  await expect(bar(page)).toContainText("The change cannot be reviewed");
  await expect(text).toHaveValue(misspelled);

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
  await setAddress(page, `${PAGE}/worker.tick_secs`);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await setAddress(page, "#/settings/health");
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
