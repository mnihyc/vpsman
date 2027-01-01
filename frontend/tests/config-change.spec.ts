import { expect, test, type Page } from "@playwright/test";
import {
  confirmAndUnlock,
  setAddress,
  holdRequests,
  onlyPhoneTestsOnPhones,
  openChangeFor,
  sent,
} from "./support/configActions";
import { fillUnlockDialog } from "./support/consoleNavigation";
import { pageProblems } from "./support/pageChecks";

onlyPhoneTestsOnPhones();

const SFO_AND_FRA = "id:agent-sfo-01 || id:agent-fra-02";
const SIGNED = { assertion_hex: expect.stringMatching(/^[0-9a-f]{64}$/) };

async function addSetting(page: Page, name: string) {
  await page
    .getByRole("group", { name: "Settings to change" })
    .getByRole("button", { exact: true, name })
    .click();
}

const reviewButton = (page: Page) =>
  page.getByRole("button", { name: /^Review change/ });

test.describe("agent settings of many servers", () => {
  test("reach exactly the servers that were reviewed", async ({ page }) => {
    await openChangeFor(page, SFO_AND_FRA);
    await addSetting(page, "Send metrics every");
    await page.getByLabel("Send metrics every", { exact: true }).fill("30");
    await page.getByRole("button", { name: "Review change for 2 servers" }).click();

    const review = page.getByRole("dialog", {
      name: "Change the settings of 2 servers?",
    });
    // The same change, but not from the same value everywhere.
    await expect(review.getByRole("listitem")).toContainText([
      "45 seconds to 30 seconds",
      "15 seconds to 30 seconds",
    ]);
    await review.getByLabel("Note").fill("Quieter metrics");
    await confirmAndUnlock(page, review, "Change 2 servers");
    await expect(
      page.getByRole("heading", { name: "Settings saved" }),
    ).toBeVisible();

    const requests = await sent(page, "runtimeConfigPatches");
    const change = {
      patch: "telemetry_interval_secs = 30",
      selector_expression: SFO_AND_FRA,
    };
    const servers = ["agent-fra-02", "agent-sfo-01"];
    expect(requests).toHaveLength(3);
    expect(requests[0]).toMatchObject({
      body: { ...change, target_client_ids: [] },
      pathname: "/api/v1/runtime-config/overrides/bulk/preview",
    });
    // The second preview names the servers, so the apply cannot widen.
    expect(requests[1]).toMatchObject({
      body: { ...change, target_client_ids: servers },
      pathname: "/api/v1/runtime-config/overrides/bulk/preview",
    });
    expect(requests[2]).toMatchObject({
      body: {
        ...change,
        confirmed: true,
        preview_hash: "f".repeat(64),
        privilege_assertion: SIGNED,
        reason: "Quieter metrics",
        target_client_ids: servers,
      },
      pathname: "/api/v1/runtime-config/overrides/bulk/apply",
    });
    expect(JSON.stringify(requests)).not.toContain("local-super-password");
  });

  test("show how far every server is after saving", async ({ page }) => {
    await openChangeFor(page, SFO_AND_FRA);
    await addSetting(page, "Send metrics every");
    await page.getByLabel("Send metrics every", { exact: true }).fill("30");
    await reviewButton(page).click();
    await confirmAndUnlock(page, page.getByRole("dialog"), "Change 2 servers");
    const result = page.getByRole("region", { name: "Settings saved" });
    await expect(result).toContainText("2 servers are being changed");
    await expect(result).toContainText("2 servers run the new settings", {
      timeout: 15_000,
    });
    // An answer that names no job must not read as a failure.
    await expect(result).not.toContainText("attention");
    await page.getByRole("button", { name: "Change something else" }).click();
    // The form starts empty, and so does the same change as text.
    await expect(
      page.getByLabel("Send metrics every", { exact: true }),
    ).toHaveCount(0);
    await page.getByRole("button", { exact: true, name: "Text" }).click();
    await expect(page.getByLabel("Changes as text")).toHaveValue("");
  });

  test("go back to the default with the default in view", async ({ page }) => {
    await openChangeFor(page, "id:agent-sfo-01");
    await addSetting(page, "Send metrics every");
    await page
      .getByRole("button", { name: "Use default: Send metrics every" })
      .click();
    await reviewButton(page).click();
    await expect(page.getByRole("dialog")).toContainText(
      "45 seconds to 15 seconds",
    );
    const [request] = await sent(page, "runtimeConfigPatches");
    expect(request.body.patch).toBe("-telemetry_interval_secs");
  });

  test("name servers that need nothing instead of waiting for them", async ({
    page,
  }) => {
    await openChangeFor(page, SFO_AND_FRA);
    await addSetting(page, "Send metrics every");
    // Saved on one of them, and the default on the other.
    await page.getByLabel("Send metrics every", { exact: true }).fill("45");
    await reviewButton(page).click();
    const review = page.getByRole("dialog", {
      name: "Change the settings of 1 server?",
    });
    await expect(review).toContainText(
      /edge-sfo-01.* stays as it is: the same values are set there already/,
    );
    await review.getByRole("button", { name: "Cancel" }).click();

    await page.getByLabel("Send metrics every", { exact: true }).fill("15");
    await reviewButton(page).click();
    await expect(page.getByRole("dialog")).toContainText(
      /Only the saved document changes for .*core-fra-02.*The effective settings stay the same/,
    );
  });

  test("find the servers that block the change and go on without them", async ({
    page,
  }) => {
    await openChangeFor(page, `${SFO_AND_FRA} || id:agent-nyc-03`);
    await addSetting(page, "Allow network changes");
    await reviewButton(page).click();
    await page.getByRole("button", { name: "Find the server" }).click();
    const problem = page.getByRole("alert").filter({
      hasText: "2 servers block this change",
    });
    await expect(problem).toContainText("Tunnels there need one of these");
    await problem.getByRole("button", { name: "Go on without them" }).click();
    await expect(problem).toBeHidden();
    await reviewButton(page).click();
    // The setting is off by default, so this one stores it and nothing is sent.
    await expect(
      page.getByRole("dialog", { name: "Change the settings of 1 server?" }),
    ).toContainText("backup-nyc-03");
  });

  test("say what is missing where it is missing", async ({ page }) => {
    await openChangeFor(page, "");
    await reviewButton(page).click();
    await expect(page.getByText("Choose at least one server")).toBeVisible();
    await expect(page.getByText("Choose a setting first")).toBeVisible();
    expect(await sent(page, "runtimeConfigPatches")).toEqual([]);

    await addSetting(page, "Failed checks until a tunnel is down");
    await page
      .getByLabel("Failed checks until a tunnel is down", { exact: true })
      .fill("0");
    await reviewButton(page).click();
    await expect(page.getByText(/^Enter .* checks/)).toBeVisible();
    expect(await sent(page, "runtimeConfigPatches")).toEqual([]);
  });
});

test.describe("a review", () => {
  test("ends when the choice of servers changes, also while it loads", async ({
    page,
  }) => {
    await openChangeFor(page, SFO_AND_FRA);
    await addSetting(page, "Send metrics every");
    await page.getByLabel("Send metrics every", { exact: true }).fill("30");
    const held = await holdRequests(page, "/overrides/bulk/preview");
    await reviewButton(page).click();
    await held.waiting();
    await page.getByRole("button", { name: /^Remove edge-sfo-01/ }).click();
    await held.release();
    await expect
      .poll(async () => (await sent(page, "runtimeConfigPatches")).length)
      .toBe(1);
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await page.getByRole("button", { name: "Review change for 1 server" }).click();
    await confirmAndUnlock(page, page.getByRole("dialog"), "Change 1 server");
    await expect(
      page.getByRole("heading", { name: "Settings saved" }),
    ).toBeVisible();
    expect((await sent(page, "runtimeConfigPatches")).pop()).toMatchObject({
      body: {
        confirmed: true,
        selector_expression: "vps.id in [/^agent-fra-02$/]",
        target_client_ids: ["agent-fra-02"],
      },
    });
  });

  test("is not applied when a server changed in the meantime", async ({
    page,
  }) => {
    await openChangeFor(page, SFO_AND_FRA, "", {
      runtimeConfigBulkPreviewStateDrift: true,
    });
    await addSetting(page, "Send metrics every");
    await page.getByLabel("Send metrics every", { exact: true }).fill("30");
    await reviewButton(page).click();
    const review = page.getByRole("dialog", {
      name: "Change the settings of 2 servers?",
    });
    await confirmAndUnlock(page, review, "Change 2 servers");
    await expect(review).toContainText(
      "One of these servers changed since you reviewed this",
    );
    const requests = await sent(page, "runtimeConfigPatches");
    expect(
      requests.filter((request) => request.pathname.endsWith("/apply")),
    ).toEqual([]);
  });
});

test.describe("drafts", () => {
  test("survive a look at another kind of change and ask before they are lost", async ({
    page,
  }) => {
    await openChangeFor(page, "id:agent-sfo-01");
    await addSetting(page, "Root folder");
    const folder = page.getByLabel("Root folder", { exact: true });
    await folder.fill("/srv");
    await page.getByRole("button", { exact: true, name: "Text" }).click();
    await expect(page).toHaveURL(/#\/config\/change\/text$/);
    await expect(folder).toBeHidden();
    // The text says the same, and what is written there is in the form again.
    const text = page.getByLabel("Changes as text");
    await expect(text).toHaveValue(/^network\.\w+ = "\/srv"$/);
    await text.fill(`${await text.inputValue()}\ntelemetry_interval_secs = 30`);
    await page.getByRole("button", { exact: true, name: "Agent settings" }).click();
    await expect(folder).toHaveValue("/srv");
    await expect(
      page.getByLabel("Send metrics every", { exact: true }),
    ).toHaveValue("30");

    const question = page.getByRole("dialog", { name: "Leave without saving?" });
    await setAddress(page, "#/config");
    await expect(question).toContainText("A change has not been applied yet.");
    await question.getByRole("button", { name: /stay|keep|cancel/i }).click();
    await expect(folder).toHaveValue("/srv");
    await setAddress(page, "#/config");
    await question.getByRole("button", { name: /leave/i }).click();
    await expect(page).toHaveURL(/#\/config$/);
  });
});

test("every setting is in sight, and what is taken off the list keeps its value", async ({
  page,
}) => {
  await openChangeFor(page, "id:agent-sfo-01");
  const chooser = page.getByRole("group", { name: "Settings to change" });
  const metrics = chooser.getByRole("button", {
    exact: true,
    name: "Send metrics every",
  });
  const interval = page.getByLabel("Send metrics every", { exact: true });
  await expect(
    chooser.getByRole("button", { exact: true, name: "Largest backup file" }),
  ).toBeVisible();
  await metrics.click();
  await interval.fill("30");
  await page
    .getByRole("button", { name: "Use default: Send metrics every" })
    .click();
  await page
    .getByRole("button", { name: "Set a value: Send metrics every" })
    .click();
  await expect(interval).toHaveValue("30");
  await metrics.click();
  await expect(interval).toHaveCount(0);
  await metrics.click();
  await expect(interval).toHaveValue("30");
});

test("a preset stays chosen for each behavior, and a traffic value for each choice", async ({
  page,
}) => {
  await openChangeFor(page, "id:agent-sfo-01", "/preset");
  const behavior = page.getByLabel("How servers handle");
  const presets = page.getByRole("radiogroup", { name: "Preset" });
  await behavior.selectOption("process_inventory");
  const own = presets.getByRole("radio", { name: /Host-mounted processes/ });
  await own.check({ force: true });
  await behavior.selectOption("host_metrics");
  await behavior.selectOption("process_inventory");
  await expect(own).toBeChecked();

  await page
    .getByRole("button", { exact: true, name: "Traffic & billing" })
    .click();
  const product = page.getByLabel("Product", { exact: true });
  await product.selectOption("set");
  const value = page.getByLabel("Product, new value");
  await value.fill("LN.V2");
  await product.selectOption("clear");
  await expect(value).toHaveCount(0);
  await product.selectOption("set");
  await expect(value).toHaveValue("LN.V2");
});

test.describe("templates", () => {
  test("fill their blanks and send what was reviewed", async ({ page }) => {
    await openChangeFor(page, "id:agent-sfo-01", "/template");
    await reviewButton(page).click();
    await expect(page.getByText("Choose a template first")).toBeVisible();
    await page
      .getByLabel("Template", { exact: true })
      .selectOption({ index: 1 });
    await reviewButton(page).click();
    const review = page.getByRole("dialog", { name: /^Change the settings of/ });
    await expect(review).toBeVisible();
    await confirmAndUnlock(page, review, /^Change 1 server$/);
    await expect(
      page.getByRole("heading", { name: "Settings saved" }),
    ).toBeVisible();
    const last = (await sent(page, "runtimeConfigPatches")).pop()!;
    expect(last.pathname).toBe("/api/v1/runtime-config/overrides/bulk/apply");
    // Nobody wrote a note, so history shows which template it was.
    expect(last.body.reason).toEqual(expect.stringMatching(/\S/));
    expect(last.body).toMatchObject({
      confirmed: true,
      target_client_ids: ["agent-sfo-01"],
    });
    expect(JSON.stringify(last)).not.toContain("local-super-password");
  });
});

test("a new template is ready to use and knows what its blanks are for", async ({
  page,
}) => {
  await openChangeFor(page, "id:agent-sfo-01", "/template");
  await page.getByRole("button", { name: "New template" }).click();
  const sheet = page.getByRole("dialog", { name: "New template" });
  const save = sheet.getByRole("button", { name: "Save template" });
  await save.click();
  await expect(sheet.getByLabel("Name", { exact: true })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await sheet.getByLabel("Name", { exact: true }).fill("Slower metrics");
  await sheet.getByLabel("What it does").fill("For servers with little traffic");
  await sheet
    .getByLabel("Settings to change")
    .fill("telemetry_interval_secs = {{ every }}");
  await save.click();
  await expect(sheet).toHaveCount(0);

  await expect(page.getByLabel("Template", { exact: true })).toContainText(
    "Slower metrics",
  );
  const every = page.getByLabel("Send metrics every", { exact: true });
  await expect(every).toHaveValue("15");
  await every.fill("50");
  await reviewButton(page).click();
  await expect(
    page.getByRole("dialog").getByRole("listitem"),
  ).toContainText(["45 seconds to 50 seconds"]);
});

test.describe("text", () => {
  test("sets and removes in one change", async ({ page }) => {
    await openChangeFor(page, "id:agent-sfo-01", "/text");
    await reviewButton(page).click();
    await expect(page.getByText("Enter at least one line")).toBeVisible();
    const patch =
      "[update]\nunmanaged_enabled = true\n\n-telemetry_interval_secs";
    await page.getByLabel("Changes as text").fill(patch);
    await reviewButton(page).click();
    const review = page.getByRole("dialog");
    await expect(review.getByRole("listitem")).toContainText([
      "45 seconds to 15 seconds",
      "Off to On",
    ]);
    const [request] = await sent(page, "runtimeConfigPatches");
    expect(request.body.patch).toBe(patch);
  });

  test("keeps a rejected text as it was typed", async ({ page }) => {
    await openChangeFor(page, "id:agent-sfo-01", "/text");
    const editor = page.getByLabel("Changes as text");
    await editor.fill("no_such_setting = 1");
    await reviewButton(page).click();
    await expect(
      page.getByText("The text names a setting that does not exist."),
    ).toBeVisible();
    await expect(editor).toHaveValue("no_such_setting = 1");
    await editor.fill('[telemetry]\nsource = "linux_procfs"');
    await expect(
      page.getByText("The text names a setting that does not exist."),
    ).toBeHidden();
    await reviewButton(page).click();
    await expect(page.getByText(/belongs to a preset or to Network/)).toBeVisible();
  });
});

test.describe("a preset for many servers", () => {
  const FRR = "66666666-6666-4666-8666-666666666666";

  test("is saved for the reviewed servers only", async ({ page }) => {
    await openChangeFor(
      page,
      "id:agent-sfo-01 || id:agent-nyc-03",
      `/preset-${FRR}`,
    );
    await expect(
      page.getByRole("radio", { name: /FRR OSPF updater/ }),
    ).toBeChecked();
    await reviewButton(page).click();
    const review = page.getByRole("dialog", {
      name: /^Use FRR OSPF updater on backup-nyc-03/,
    });
    await expect(review).toContainText(/edge-sfo-01.* already uses it/);
    await confirmAndUnlock(page, review, "Change preset");
    await expect(
      page.getByRole("heading", { name: "Preset saved" }),
    ).toBeVisible();
    const result = page.getByRole("group", { name: "Preset saved data grid" });
    await expect(result).toContainText("backup-nyc-03");
    await expect(result).not.toContainText("edge-sfo-01");

    const requests = await sent(page, "configurationSourceOverrides");
    const change = {
      action: "set",
      behavior: "ospf_update_command",
      preset_id: FRR,
      selector_expression: "id:agent-sfo-01 || id:agent-nyc-03",
    };
    expect(requests.map((request) => request.pathname)).toEqual([
      "/api/v1/configuration-source-overrides/preview",
      "/api/v1/configuration-source-overrides/apply",
    ]);
    expect(requests[0].body).toMatchObject({ ...change, target_client_ids: [] });
    expect(requests[1].body).toMatchObject({
      ...change,
      preview_hash: "8".repeat(64),
      privilege_assertion: SIGNED,
      target_client_ids: ["agent-nyc-03", "agent-sfo-01"],
    });
  });

  test("cannot be reviewed before the presets are here", async ({ page }) => {
    const hold = () =>
      holdRequests(page, "/api/v1/configuration-presets", {
        fromTheStart: true,
      });
    let held: Awaited<ReturnType<typeof hold>> | undefined;
    await openChangeFor(page, "id:agent-nyc-03", `/preset-${FRR}`, {}, async () => {
      held = await hold();
    });
    await held!.waiting();
    // Never the default of another behavior, not even for a moment.
    await expect(page.getByLabel("Loading presets")).toBeVisible();
    await expect(reviewButton(page)).toHaveCount(0);
    await held!.release();
    await expect(
      page.getByRole("radio", { name: /FRR OSPF updater/ }),
    ).toBeChecked();
    await expect(reviewButton(page)).toBeVisible();
  });

  test("is refused when nothing would change", async ({ page }) => {
    await openChangeFor(page, "id:agent-sfo-01", `/preset-${FRR}`);
    await reviewButton(page).click();
    await expect(page.getByText(/already uses this\. Nothing would change/)).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("keeps a failure inside the review, ready to repeat", async ({ page }) => {
    await openChangeFor(page, "id:agent-nyc-03", `/preset-${FRR}`, {
      configurationSourceApplyFailure: true,
    });
    await reviewButton(page).click();
    const review = page.getByRole("dialog", { name: /^Use FRR OSPF updater/ });
    await confirmAndUnlock(page, review, "Change preset");
    await expect(review).toContainText(
      "Something changed since you reviewed this. Review it again.",
    );
    await expect(
      review.getByRole("button", { name: "Change preset" }),
    ).toBeEnabled();
  });

  test("says which server could not be sent its settings", async ({ page }) => {
    await openChangeFor(
      page,
      "id:agent-fra-02 || id:agent-nyc-03",
      "/preset",
      { configurationSourceSyncFailure: true },
    );
    await page.getByRole("radio", { name: /Host-mounted Linux metrics/ }).check();
    await reviewButton(page).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Change 2 servers" })
      .click();
    await fillUnlockDialog(page);
    await expect(
      page.getByRole("heading", { name: "Preset saved" }),
    ).toBeVisible();
    await expect(page.getByText("1 server needs attention")).toBeVisible();
    await expect(page.getByText("Runtime apply queue unavailable")).toBeVisible();
  });
});

test("the way from a setting to its review reads well on a phone", async ({
  page,
}) => {
  await page.setViewportSize({ height: 700, width: 360 });
  await openChangeFor(page, SFO_AND_FRA);
  await addSetting(page, "Send metrics every");
  await page.getByLabel("Send metrics every", { exact: true }).fill("30");
  expect(await pageProblems(page)).toEqual([]);
  await reviewButton(page).click();
  await expect(page.getByRole("dialog")).toContainText("45 seconds to 30 seconds");
  expect(await pageProblems(page)).toEqual([]);
});
