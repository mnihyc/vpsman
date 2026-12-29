import { expect, test, type Page } from "@playwright/test";
import {
  changeAnswer,
  onlyPhoneTestsOnPhones,
  openConsoleAt,
  recordUrls,
} from "./support/configActions";

onlyPhoneTestsOnPhones();

const DASHBOARD = "/api/v1/system/dashboard";
const area = (page: Page, name: string) =>
  page.getByRole("region", { exact: true, name });

test("everything keeps up when nothing is near its limit", async ({ page }) => {
  await openConsoleAt(page, "#/settings/health");
  await expect(page.getByText("Everything keeps up")).toBeVisible();
  for (const name of ["Gateway", "Worker", "Database", "Jobs"]) {
    await expect(area(page, name)).toBeVisible();
  }
  await expect(area(page, "Database")).toContainText("6 of 32");
  // The gateway sends eight metric reports at once; two more have to wait.
  await expect(area(page, "Gateway")).toContainText("5 of 8, 2 waiting");
  await area(page, "Gateway").getByRole("link", { name: "Change limit" }).click();
  await expect(page).toHaveURL(/\/capacity\.gateway_telemetry_in_flight$/);
  await expect(
    page.getByLabel("Metric reports sent to the API at once", { exact: true }),
  ).toHaveValue("8");
});

test("a full pool is named, explained and one click from its limit", async ({
  page,
}) => {
  await openConsoleAt(page, "#/settings/health", {}, () =>
    changeAnswer(page, DASHBOARD, {
      change: {
        current: {
          db_pool: {
            idle_connections: 0,
            in_use_connections: 32,
            open_connections: 32,
          },
        },
      },
    }),
  );
  await expect(page.getByText("Needs attention:")).toBeVisible();
  await page.getByRole("link", { exact: true, name: "Database" }).click();
  await expect(page).toHaveURL(/#\/settings\/health\/database$/);
  await area(page, "Database").getByRole("link", { name: /limit/i }).first().click();
  await expect(page).toHaveURL(
    /#\/settings\/control-plane\/capacity\.api_db_pool$/,
  );
  await expect(
    page.getByLabel("Database connections of the API", { exact: true }),
  ).toBeFocused();
});

test("nothing is claimed while the state is not known", async ({ page }) => {
  await openConsoleAt(page, "#/settings/health", {}, () =>
    changeAnswer(page, DASHBOARD, { status: 503 }),
  );
  await expect(
    page.getByText("The state of the control plane cannot be read"),
  ).toBeVisible();
  await expect(page.getByText("Everything keeps up")).toHaveCount(0);
  await expect(area(page, "Database")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("time range and detail decide what is asked for", async ({ page }) => {
  let asked: () => Promise<string[]> = async () => [];
  await openConsoleAt(page, "#/settings/health", {}, async () => {
    asked = await recordUrls(page, DASHBOARD);
  });
  await expect(area(page, "Gateway")).toBeVisible();
  await page.getByRole("combobox", { name: "Time range" }).selectOption("7d");
  await expect.poll(async () => (await asked()).at(-1)).toContain("window=7d");
  const points = (url?: string) =>
    Number(new URL(url ?? "", "http://x").searchParams.get("chart_points"));
  const normal = points((await asked()).at(-1));
  await page.getByRole("button", { name: "Chart settings" }).click();
  await page.getByRole("group", { name: "Detail" }).getByText("High").click();
  await expect
    .poll(async () => points((await asked()).at(-1)))
    .toBeGreaterThan(normal);
  expect((await asked()).at(-1)).toContain("window=7d");
});
