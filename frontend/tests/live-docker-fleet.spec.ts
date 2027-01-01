import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { routeForPage, routeHash, SECTIONS } from "../src/console/routes";
import { waitForPageReady } from "./support/consoleNavigation";
import { signInLive } from "./support/liveSession";
import { pageProblems } from "./support/pageChecks";

test.skip(
  !process.env.VPSMAN_DOCKER_FLEET_UI_SMOKE,
  "enabled by scripts/smoke-docker-24-agent-fleet.sh",
);

const given = (name: string, fallback: string) =>
  process.env[`VPSMAN_DOCKER_FLEET_${name}`] ?? fallback;
const TOTAL = Number(given("EXPECTED_TOTAL", "24"));
const ALPHA = Number(
  given("PROVIDER_ALPHA_COUNT", String(Math.ceil(TOTAL / 3))),
);
const ALPHA_US = Number(
  given("PROVIDER_ALPHA_COUNTRY_US_COUNT", String(Math.ceil(TOTAL / 12))),
);
/** One of the servers with provider:alpha and country:US. */
const SERVER = given("SERVER", "df-alpha-US-01");
const PICTURES = process.env.VPSMAN_DOCKER_FLEET_SCREENSHOT_DIR;

test.use({ actionTimeout: 30_000 });

/** Refused requests and script errors of the running test. */
let faults: string[] = [];

test.beforeEach(async ({ page }) => {
  test.setTimeout(180_000);
  await signInLive(
    page,
    given("USERNAME", "docker-fleet-admin"),
    given("PASSWORD", "docker-fleet-password"),
  );
  faults = [];
  page.on("pageerror", (error) => faults.push(error.message));
  page.on("response", (response) => {
    const { pathname } = new URL(response.url());
    if (!pathname.startsWith("/api/") || response.status() < 400) return;
    faults.push(
      `${response.status()} ${response.request().method()} ${pathname}`,
    );
  });
});

test.afterEach(() => expect(faults).toEqual([]));

async function open(page: Page, address: string) {
  await page.evaluate((hash) => {
    window.location.hash = hash;
  }, address);
  await waitForPageReady(page);
}

function servers(page: Page) {
  return page.getByRole("group", { name: "Servers data grid" });
}

async function filterServers(page: Page, text: string, count: number) {
  await page.getByRole("combobox", { name: "Search servers" }).fill(text);
  await expect(servers(page).locator(".gridBody [data-row-id]")).toHaveCount(
    count,
  );
}

/** Answers the question that comes before anything that changes a server. */
async function unlock(page: Page) {
  const dialog = page.getByRole("dialog", { exact: true, name: "Unlock" });
  await dialog
    .getByLabel("Super password")
    .fill(given("SUPER_PASSWORD", "docker-fleet-super-password"));
  await dialog
    .getByLabel("Salt")
    .fill(
      given(
        "SUPER_SALT_HEX",
        "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff",
      ),
    );
  await dialog.getByRole("button", { exact: true, name: "Unlock" }).click();
  await expect(dialog).toHaveCount(0);
}

test("every page shows the live fleet", async ({ page }, testInfo) => {
  test.setTimeout(600_000);
  const problems: string[] = [];
  for (const candidate of SECTIONS.flatMap(({ pages }) => pages)) {
    if (candidate.linkOnly) continue;
    const address = routeHash(routeForPage(candidate));
    await open(page, address);
    await expect(page.locator(".pageBody .loadingRows")).toHaveCount(0, {
      timeout: 30_000,
    });
    problems.push(
      ...(await pageProblems(page)).map((line) => `${address} ${line}`),
    );
    if (PICTURES) {
      const name = address.slice(2).replace(/[/:]/g, "-") || "home";
      await page.screenshot({
        path: join(PICTURES, testInfo.project.name, `${name}.png`),
      });
    }
  }
  expect(problems).toEqual([]);
});

test.describe("on a wide screen", () => {
  test.skip(({ isMobile }) => isMobile, "the work itself is the same");

  test("the fleet is counted, filtered and opened", async ({ page }) => {
    await open(page, "#/home");
    const fleet = page.getByRole("region", { name: "Fleet" });
    await expect(
      fleet
        .getByRole("group", { exact: true, name: "Servers" })
        .getByRole("link"),
    ).toHaveCount(TOTAL, { timeout: 30_000 });
    await expect(
      fleet.getByRole("link", { exact: true, name: `${TOTAL} Servers` }),
    ).toBeVisible();

    await open(page, "#/servers");
    await filterServers(page, "", TOTAL);
    await filterServers(page, "provider:alpha", ALPHA);
    await filterServers(page, "provider:alpha && country:US", ALPHA_US);
    await servers(page).getByRole("link", { name: SERVER }).first().click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText(SERVER);
    await expect(page.locator(".pageHead")).toContainText("Online");
    await expect(page.locator(".pageBody")).toContainText(/CPU\s*\d+%/);
    await page.goBack();
    await expect(
      page.getByRole("combobox", { name: "Search servers" }),
    ).toHaveValue("provider:alpha && country:US");
  });

  test("chosen servers get a tag and lose it again", async ({ page }) => {
    const tag = "maintenance:2026-q2-patch";
    await open(page, "#/servers");
    await filterServers(page, "provider:alpha && country:US", ALPHA_US);
    await servers(page)
      .getByRole("checkbox", { name: "Select all Servers" })
      .check();
    await page.getByRole("button", { name: "Edit tags" }).click();
    const dialog = page.getByRole("dialog", { name: /^Tags of/ });
    await dialog.getByRole("combobox").fill(tag);
    await page.keyboard.press("Enter");
    await unlock(page);
    const remove = dialog.getByRole("button", { name: `Remove ${tag}` });
    await expect(remove).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press("Escape");
    await filterServers(page, `tag:${tag}`, ALPHA_US);

    await servers(page)
      .getByRole("checkbox", { name: "Select all Servers" })
      .check();
    await page.getByRole("button", { name: "Edit tags" }).click();
    await remove.click();
    await expect(remove).toHaveCount(0, { timeout: 30_000 });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });

  test("a command runs on the chosen servers and shows each answer", async ({
    page,
  }) => {
    await open(page, "#/servers");
    await filterServers(page, "provider:alpha && country:US", ALPHA_US);
    await servers(page)
      .getByRole("checkbox", { name: "Select all Servers" })
      .check();
    await page.getByRole("button", { name: "Run command" }).first().click();
    await page
      .getByRole("textbox", { exact: true, name: "Command" })
      .fill("echo answer from $(hostname)");
    await page.getByRole("button", { name: "Review run" }).click();
    await unlock(page);
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^Run/ })
      .last()
      .click();
    await expect(page).toHaveURL(/#\/job\//);
    await expect(page.locator(".pageHead")).toContainText("Succeeded", {
      timeout: 60_000,
    });
    await expect(page.locator(".pageBody")).toContainText("answer from");
  });

  test("the rule of the script can be read, and a webhook added", async ({
    page,
  }) => {
    await open(page, "#/alerts/rules");
    await page.getByRole("link", { name: "docker-edge-resource-alerts" }).click();
    const rule = page.getByRole("dialog");
    await expect(rule).toContainText("role:edge");
    await expect(rule).toContainText("75%");
    await page.keyboard.press("Escape");

    await open(page, "#/alerts/notifications/new");
    const form = page.getByRole("dialog", { name: "New webhook" });
    const name = `docker-fleet-q2-${Date.now()}`;
    await form.getByRole("textbox", { name: "Name" }).fill(name);
    await form
      .getByRole("textbox", { name: "Address" })
      .fill(given("WEBHOOK_TARGET", "http://127.0.0.1:9/vpsman/docker-fleet"));
    // Off, so nothing leaves the control plane and nothing is asked.
    await form.getByRole("checkbox", { name: "Turn on now" }).uncheck();
    await form.getByRole("button", { name: "Add webhook" }).click();
    // It opens what was added, which is off.
    const webhook = page.getByRole("dialog", { name });
    await expect(webhook).toContainText("Off", { timeout: 30_000 });
  });

  test("stored files are shown before they are deleted", async ({ page }) => {
    await open(page, "#/settings/maintenance/files");
    await page.getByRole("checkbox", { name: "Job output" }).uncheck();
    await page.getByRole("spinbutton", { name: /^Older than/ }).fill("0");
    await page
      .getByRole("textbox", { name: "Path starts with" })
      .fill("file-transfer-sources/");
    await page
      .getByRole("button", { name: "See what would be deleted" })
      .click();
    await expect(page.locator(".pageBody")).toContainText(
      /\d+ files? would be deleted/,
      { timeout: 30_000 },
    );
    await page.getByRole("button", { name: /^Delete \d+ files?$/ }).click();
    const question = page.getByRole("dialog");
    const word = question.getByRole("textbox");
    if (await word.isVisible()) await word.fill("DELETE");
    await question.getByRole("button", { name: /^Delete/ }).click();
    await expect(question).toHaveCount(0, { timeout: 30_000 });
    await expect(
      page.getByRole("group", { name: "Earlier clean-ups data grid" }),
    ).toContainText(/Waiting|Queued|Running|Done|Succeeded/, {
      timeout: 30_000,
    });
  });
});
