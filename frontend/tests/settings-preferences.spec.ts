import { expect, test, type Page } from "@playwright/test";
import {
  changeAnswer,
  holdRequests,
  onlyPhoneTestsOnPhones,
  openConsoleAt,
  sent,
} from "./support/configActions";
import { waitForConsoleShell } from "./support/consoleNavigation";

onlyPhoneTestsOnPhones();

const choice = (page: Page, label: string, option: string) =>
  page
    .getByRole("group", { name: label })
    .getByText(option, { exact: true });

/** Everything the control plane keeps for an account, also what has a default. */
const STORED = {
  agent_install_mode: "root",
  bulk_output_compare_mode: "binary",
  byte_unit_display_mode: "decimal",
  dashboard_curve_exclusions: [],
  dashboard_network_top_limit: 8,
  dashboard_resource_top_limit: 8,
  fleet_location_display_mode: "country_only",
  fleet_tag_visibility_overrides: {},
  gateway_endpoints: "primary=gw.example.com:9443=10",
  gateway_server_public_key_hex: "1".repeat(64),
  language: "en",
  review_prompt_mode: "inline",
  show_country_flags: true,
  sidebar_subpanel_default: "active",
  timezone: null,
  vps_name_display_mode: "name_id_suffix",
};

/** Another browser of the same person saves its preferences. */
const saveElsewhere = (page: Page, preferences: typeof STORED) =>
  page.evaluate(
    (stored) =>
      fetch("/api/v1/auth/preferences", {
        body: JSON.stringify(stored),
        method: "PUT",
      }),
    preferences,
  );

test("a choice is saved at once, with everything else as it was", async ({
  page,
}) => {
  await openConsoleAt(page, "#/settings");
  await choice(page, "Compare output of servers", "As text").click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  // The control plane replaces all of them, so none may be missing.
  expect(await sent(page, "operatorPreferences")).toEqual([
    { ...STORED, bulk_output_compare_mode: "text" },
  ]);
});

test("a choice keeps what another browser has changed meanwhile", async ({
  page,
}) => {
  await openConsoleAt(page, "#/settings");
  const elsewhere = { ...STORED, dashboard_resource_top_limit: 20 };
  await saveElsewhere(page, elsewhere);
  await choice(page, "Data sizes", "KiB, MiB, GiB").click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  expect((await sent(page, "operatorPreferences")).at(-1)).toEqual({
    ...elsewhere,
    byte_unit_display_mode: "binary",
  });
});

test("other pages save on top of what another browser has changed, too", async ({
  page,
}) => {
  await openConsoleAt(page, "#/servers/tags");
  const elsewhere = {
    ...STORED,
    fleet_tag_visibility_overrides: { "customer:acme": true },
    gateway_endpoints: "primary=new.example.com:9443=10",
  };
  await saveElsewhere(page, elsewhere);
  const edge = page.getByRole("switch", {
    name: "Show edge in the server list",
  });
  const shown = await edge.isChecked();
  await edge.click();
  await expect
    .poll(async () => (await sent(page, "operatorPreferences")).at(-1))
    .toEqual({
      ...elsewhere,
      fleet_tag_visibility_overrides: {
        ...elsewhere.fleet_tag_visibility_overrides,
        edge: !shown,
      },
    });
  // What was changed elsewhere is on this screen now, as well.
  await expect(
    page.getByRole("switch", { name: "Show edge in the server list" }),
  ).toBeChecked({ checked: !shown });
});

test("choices made during a save go with the next one", async ({ page }) => {
  await openConsoleAt(page, "#/settings");
  const held = await holdRequests(page, "/auth/preferences");
  await choice(page, "Data sizes", "KiB, MiB, GiB").click();
  await held.waiting();
  await choice(page, "Server names", "Name only").click();
  await page.getByRole("switch", { name: "Flag" }).click();
  await held.release();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  expect(await sent(page, "operatorPreferences")).toEqual([
    { ...STORED, byte_unit_display_mode: "binary" },
    {
      ...STORED,
      byte_unit_display_mode: "binary",
      show_country_flags: false,
      vps_name_display_mode: "name",
    },
  ]);
  await expect(page.getByRole("switch", { name: "Flag" })).not.toBeChecked();
});

test("a choice that could not be saved can be repeated or dropped", async ({
  page,
}) => {
  await openConsoleAt(page, "#/settings", {}, () =>
    changeAnswer(page, "/auth/preferences", { status: 503 }),
  );
  const zone = page.getByRole("combobox", { name: "Time zone" });
  await zone.selectOption("Europe/Berlin");
  await expect(page.getByText("Your choice has not been saved")).toBeVisible();
  await expect(zone).toHaveValue("Europe/Berlin");
  await page.getByRole("button", { name: "Discard" }).click();
  await expect(zone).toHaveValue("");
  await expect(page.getByText("Your choice has not been saved")).toHaveCount(0);
});

test("names and sizes follow the choice on every page", async ({ page }) => {
  await openConsoleAt(page, "#/settings");
  await choice(page, "Data sizes", "KiB, MiB, GiB").click();
  await choice(page, "Server names", "Name only").click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.evaluate(() => {
    window.location.hash = "#/config/traffic";
  });
  const row = page.getByRole("row", { name: /edge-sfo-01/ });
  await expect(row.getByRole("link").first()).toHaveText("edge-sfo-01");
  await expect(row).toContainText(/\d [KMGT]iB/);
});

test("the look belongs to the browser and is never sent", async ({ page }) => {
  await openConsoleAt(page, "#/settings");
  await choice(page, "Theme", "Dark").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await choice(page, "Density", "Compact").click();
  await page.getByRole("combobox", { name: "Start page" }).selectOption("jobs");
  expect(await sent(page, "operatorPreferences")).toEqual([]);

  await page.goto("/");
  await waitForConsoleShell(page);
  await expect(page).toHaveURL(/#\/jobs$/);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("resetting table layouts leaves views, look and sign-in alone", async ({
  page,
}) => {
  await openConsoleAt(page, "#/settings");
  await page.evaluate(() => {
    localStorage.setItem("vpsman.grid.config.servers:v2", "{}");
    localStorage.setItem("vpsman.fleetViews", "[]");
    localStorage.setItem("vpsman.privilegeVault", "{}");
    localStorage.setItem("another.app", "stays");
  });
  await page.reload();
  await waitForConsoleShell(page);
  await page.getByRole("button", { name: /^Reset.*table layouts/i }).click();
  await Promise.all([
    page.waitForEvent("load"),
    page
      .getByRole("dialog")
      .getByRole("button", { name: "Reset and reload" })
      .click(),
  ]);
  await waitForConsoleShell(page);
  const kept = await page.evaluate(() =>
    [
      "vpsman.grid.config.servers:v2",
      "vpsman.fleetViews",
      "vpsman.privilegeVault",
      "another.app",
    ].filter((key) => localStorage.getItem(key) !== null),
  );
  expect(kept).toEqual([
    "vpsman.fleetViews",
    "vpsman.privilegeVault",
    "another.app",
  ]);
});
