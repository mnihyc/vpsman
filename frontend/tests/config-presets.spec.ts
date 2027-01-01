import { expect, test, type Page } from "@playwright/test";
import {
  changeAnswer,
  confirmAndUnlock,
  onlyPhoneTestsOnPhones,
  openConsoleAt,
  sent,
} from "./support/configActions";
import { pageProblems } from "./support/pageChecks";

onlyPhoneTestsOnPhones();

const PROCESSES = "22222222-2222-4222-8222-222222222222";
const OSPF = "66666666-6666-4666-8666-666666666666";
const DEFAULT_METRICS = "00000000-0000-4000-8000-000000000001";
const HOST_METRICS = "00000000-0000-4000-8000-000000000011";
const SIGNED = expect.objectContaining({
  assertion_hex: expect.stringMatching(/^[0-9a-f]{64}$/),
});

type Mutation = {
  action: string;
  body?: Record<string, unknown>;
  preset_id?: string;
};
const mutations = (page: Page) =>
  sent<Mutation>(page, "configurationPresetMutations");
const editor = (page: Page) => page.getByRole("dialog").first();

test("a new preset is made from words, line by line", async ({ page }) => {
  await openConsoleAt(page, "#/config/presets");
  await page.getByRole("link", { name: "New preset" }).click();
  const sheet = page.getByRole("dialog", { name: "New preset" });
  await sheet.getByLabel("What it is for").selectOption({ label: "Ping" });
  await sheet.getByLabel("Name", { exact: true }).fill("Ping through the tunnel");
  await sheet.getByRole("radio", { name: /^Own ping program/ }).check();
  const program = sheet.getByRole("textbox", { name: "Ping program" });
  await program.fill("ping -I wg0");
  await sheet.getByRole("button", { name: "Create preset" }).click();
  // The mistake is named, and what was typed stays.
  await expect(sheet.getByRole("alert")).toContainText(
    "Ping program: the first line must be a full path",
  );
  await expect(program).toHaveValue("ping -I wg0");
  expect(await mutations(page)).toEqual([]);

  await program.fill("/usr/bin/ping\n-I\nwg0\n");
  await sheet.getByRole("button", { name: "Create preset" }).click();
  await expect(
    page.getByRole("dialog", { name: "Ping through the tunnel" }),
  ).toBeVisible();
  const [created] = await mutations(page);
  expect(created).toMatchObject({
    action: "create",
    body: {
      behavior: "latency_probe",
      definition: {
        probe_ping_argv: ["/usr/bin/ping", "-I", "wg0"],
        source: "configured_ping_argv",
      },
      name: "Ping through the tunnel",
    },
  });
  expect(created.body).not.toHaveProperty("privilege_assertion");
});

test("a name that is taken keeps the form open", async ({ page }) => {
  await openConsoleAt(page, "#/config/presets/new");
  const sheet = page.getByRole("dialog", { name: "New preset" });
  await sheet.getByLabel("Name", { exact: true }).fill("Linux host metrics");
  await sheet.getByRole("button", { name: "Create preset" }).click();
  await expect(sheet).toContainText(
    "Another preset of this kind already has this name.",
  );
  await expect(sheet.getByLabel("Name", { exact: true })).toHaveValue(
    "Linux host metrics",
  );
});

test("a change of a preset in use reaches exactly its servers", async ({
  page,
}) => {
  await openConsoleAt(page, `#/config/preset/${PROCESSES}/edit`);
  await editor(page).getByLabel("proc folder").fill("/mnt/host/proc");
  await editor(page).getByRole("button", { name: "Review changes" }).click();
  const review = page.getByRole("dialog", {
    name: "Save the changes to Host-mounted processes?",
  });
  await expect(review).toContainText(
    /edge-sfo-01.* uses this preset and gets the change/,
  );
  await expect(review.getByRole("listitem")).toContainText([
    "/host/proc to /mnt/host/proc",
  ]);
  expect(await mutations(page)).toEqual([]);
  await confirmAndUnlock(page, review, "Save and change 1 server");
  await expect(page.getByText("It is being sent to 1 server.")).toBeVisible();

  const [change] = await mutations(page);
  expect(change).toMatchObject({
    action: "update",
    body: {
      definition: { proc_root: "/mnt/host/proc", source: "linux_procfs" },
      preview_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
      privilege_assertion: SIGNED,
    },
    preset_id: PROCESSES,
  });
});

test("a new description alone needs no unlock and sends nothing", async ({
  page,
}) => {
  await openConsoleAt(page, `#/config/preset/${PROCESSES}/edit`);
  await editor(page).getByLabel("Description").fill("For the big hosts.");
  await editor(page).getByRole("button", { name: "Review changes" }).click();
  const review = page.getByRole("dialog", { name: /^Save the changes/ });
  await expect(review).toContainText("nothing is sent to servers");
  await review.getByRole("button", { name: "Save preset" }).click();
  await expect(page.getByText("Preset saved", { exact: true })).toBeVisible();
  await expect(page.getByRole("dialog", { name: /unlock/i })).toHaveCount(0);
  await expect(page.getByText("not sent everywhere")).toHaveCount(0);
  const [change] = await mutations(page);
  expect(change.body).toMatchObject({
    description: "For the big hosts.",
    privilege_assertion: null,
  });
});

test("nothing can be saved while nothing has changed", async ({ page }) => {
  await openConsoleAt(page, `#/config/preset/${PROCESSES}/edit`);
  const review = editor(page).getByRole("button", { name: "Review changes" });
  const description = editor(page).getByLabel("Description");
  const saved = await description.inputValue();
  await expect(review).toBeDisabled();
  await description.fill("Another text");
  await expect(review).toBeEnabled();
  await description.fill(saved);
  await expect(review).toBeDisabled();
});

test("a changed OSPF cost needs both programs", async ({ page }) => {
  await openConsoleAt(page, `#/config/preset/${OSPF}/edit`);
  const programs = editor(page).getByLabel("Program and arguments, one per line");
  await expect(programs).toHaveCount(2);
  await programs.nth(1).fill("");
  await editor(page).getByRole("button", { name: "Review changes" }).click();
  await expect(editor(page).getByRole("alert")).toContainText(
    "Change the cost: enter the full path of the program.",
  );
  expect(await mutations(page)).toEqual([]);
});

test("built-in presets are copied, not changed", async ({ page }) => {
  await openConsoleAt(page, `#/config/preset/${HOST_METRICS}`);
  const sheet = page.getByRole("dialog", { name: "Host-mounted Linux metrics" });
  await expect(sheet.getByRole("button", { name: "Edit" })).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: "Delete" })).toHaveCount(0);
  await sheet.getByRole("button", { name: "Duplicate" }).click();
  const copy = page.getByRole("dialog", {
    name: "Copy of Host-mounted Linux metrics",
  });
  await copy.getByLabel("Name", { exact: true }).fill("Rescue system");
  await copy.getByRole("button", { name: "Create preset" }).click();
  const made = page.getByRole("dialog", { name: "Rescue system" });
  await expect(made).toBeVisible();
  expect(await mutations(page)).toEqual([
    {
      action: "clone",
      body: {
        description: "Collect metrics from host files mounted beneath /host.",
        name: "Rescue system",
      },
      preset_id: HOST_METRICS,
    },
  ]);

  // Once it is deleted, the preset it was copied from is there again.
  await made.getByRole("button", { name: "Delete" }).click();
  await page
    .getByRole("dialog", { name: "Delete Rescue system?" })
    .getByRole("button", { name: "Delete preset" })
    .click();
  await expect(made).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`#/config/preset/${HOST_METRICS}$`));
});

test("a preset in use says why it cannot be deleted", async ({ page }) => {
  await openConsoleAt(page, `#/config/preset/${PROCESSES}`);
  const remove = page
    .getByRole("dialog", { name: "Host-mounted processes" })
    .getByRole("button", { name: "Delete" });
  await expect(remove).toHaveAttribute("aria-disabled", "true");
  await remove.focus();
  await expect(page.locator(".tooltip")).toContainText("Servers still use it");
});

test("the default leads its group and cannot be set on servers", async ({
  page,
}) => {
  await openConsoleAt(page, `#/config/preset/${DEFAULT_METRICS}`);
  const sheet = page.getByRole("dialog", { name: "Linux host metrics" });
  await expect(sheet).toContainText("Every server uses it unless");
  await expect(
    sheet.getByRole("button", { name: "Use on servers" }),
  ).toHaveCount(0);
  await expect(sheet.getByRole("link", { name: /edge-sfo-01/ })).toBeVisible();
});

test("presets that cannot be loaded are not called missing", async ({ page }) => {
  await openConsoleAt(page, `#/config/preset/${PROCESSES}`, {}, () =>
    changeAnswer(page, "/api/v1/configuration-presets", { status: 503 }),
  );
  await expect(page.getByText("The presets cannot be loaded")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByText(/^No presets|no longer exists/)).toHaveCount(0);
});

test("the preset editor reads well on a phone", async ({ page }) => {
  await page.setViewportSize({ height: 700, width: 360 });
  await openConsoleAt(page, `#/config/preset/${OSPF}/edit`);
  await expect(editor(page).getByLabel("Description")).toBeVisible();
  expect(await pageProblems(page)).toEqual([]);
});
