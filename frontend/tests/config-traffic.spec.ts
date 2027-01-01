import { expect, test, type Page } from "@playwright/test";
import {
  changeAnswer,
  holdRequests,
  onlyPhoneTestsOnPhones,
  openConsoleAt,
  sent,
} from "./support/configActions";
import { pageProblems } from "./support/pageChecks";

onlyPhoneTestsOnPhones();

const SFO = "#/config/traffic/agent-sfo-01";
const FRA = "#/config/traffic/agent-fra-02";
const HASH = expect.stringMatching(/^[0-9a-f]{64}$/);

const sheet = (page: Page) => page.getByRole("dialog").first();
const field = (page: Page, name: string) =>
  sheet(page).getByLabel(name, { exact: true });

async function saved(page: Page) {
  return (await sent(page, "vpsRules")).filter(
    ({ pathname }) => !pathname.endsWith("/dry-run"),
  );
}

test.describe("the values of one server", () => {
  test("are set and cleared, each checked by the control plane first", async ({
    page,
  }) => {
    await openConsoleAt(page, SFO, {
      trafficAfterRuleChange: {
        quota_total_bytes: 4_000_000_000_000,
        cycle_percent: 60.25,
      },
    });
    await expect(field(page, "Traffic quota")).toHaveValue("3");
    await expect(field(page, "Traffic quota, unit")).toHaveValue("TB");
    await field(page, "Traffic quota").fill("04.0");
    await field(page, "Product").fill("");
    // Tidied once the field is left, so everybody writes it the same way.
    await expect(field(page, "Traffic quota")).toHaveValue("4");
    await expect(sheet(page).getByText("Was: 3 TB")).toBeVisible();
    await expect(sheet(page)).toContainText(
      "Usage above follows the saved rules",
    );
    const refresh = await holdRequests(
      page,
      "/api/v1/fleet/snapshot?mode=full",
    );
    await sheet(page).getByRole("button", { name: "Save changes" }).click();
    await expect(sheet(page)).toHaveCount(0);

    const requests = await saved(page);
    // Clearing comes first; both name the server and what was reviewed.
    expect(requests).toEqual([
      {
        body: expect.objectContaining({
          confirmed: true,
          keys: ["product.name"],
          preview_hash: HASH,
          selector_expression: "vps.id in [/^agent-sfo-01$/]",
        }),
        pathname: "/api/v1/vps-rules/bulk-unset",
      },
      {
        body: expect.objectContaining({
          confirmed: true,
          preview_hash: HASH,
          selector_expression: "vps.id in [/^agent-sfo-01$/]",
          values: { "traffic.quota.total": "4TB" },
        }),
        pathname: "/api/v1/vps-rules/bulk-upsert",
      },
    ]);
    const row = page.getByRole("row", { name: /edge-sfo-01/ });
    // The old meter read 2.4 TB. It must not be paired with the new quota
    // while the control plane recomputes the period over retained counters.
    await refresh.waiting();
    await expect(row.getByText("4 TB", { exact: true })).toBeVisible();
    await expect(row.getByRole("meter")).toHaveCount(0);
    await expect(row).not.toContainText("LN.V2.HKGv3");
    await refresh.release();
    await expect(row.getByText("4.0 TB", { exact: true })).toBeVisible();
    await expect(row.getByRole("meter")).toHaveAttribute(
      "aria-valuenow",
      "60.25",
    );
  });

  test("are entered in parts and sent the way the control plane writes them", async ({
    page,
  }) => {
    await openConsoleAt(page, FRA);
    // What renews without a price would be refused.
    await expect(field(page, "Renews on")).toBeDisabled();
    await field(page, "Price").fill("48");
    await field(page, "Price, currency").selectOption("EUR");
    await field(page, "Price, period").selectOption({ label: "per year" });
    await field(page, "Renews on").selectOption({ label: "June" });
    await field(page, "Renews on, day").fill("5");
    await expect(sheet(page)).toContainText(/Next renewal \d{4}-06-05 UTC/);
    await field(page, "Port speed").fill("1.5");
    await field(page, "Traffic quota, unit").selectOption({
      label: "Unlimited",
    });
    await expect(field(page, "Traffic quota")).toHaveValue("-1");
    await field(page, "Traffic resets on, day").fill("31");
    await field(page, "Traffic resets on, hour").selectOption("16");
    await expect(sheet(page).getByText(/^Next: .* your time$/)).toBeVisible();
    await field(page, "Counted interfaces").selectOption({
      label: "Only these",
    });
    await field(page, "eth0").check();
    await field(page, "eth0, what counts").selectOption({ label: "Sent only" });
    // A name that is still in the field counts as well.
    await field(page, "Counted interfaces, another one").fill("ens9");
    await sheet(page).getByRole("button", { name: "Save changes" }).click();
    await expect(sheet(page)).toHaveCount(0);

    const [request] = await saved(page);
    expect(request.body.values).toEqual({
      "billing.cycle": "06-05",
      "billing.price": "48.00 EUR/y",
      "network.port_speed": "1.5 Gbps",
      "traffic.quota.total": "-1",
      "traffic.reset_day": "31 16:00",
      "traffic.selectors": "eth0+tx,ens9",
    });
  });

  test("show the parts of what is saved, and remember a unit without an amount", async ({
    page,
  }) => {
    await openConsoleAt(page, SFO);
    await expect(field(page, "Traffic resets on, day")).toHaveValue("14");
    await expect(field(page, "Traffic resets on, hour")).toHaveValue("05");
    await expect(field(page, "Counted interfaces")).toHaveValue("only");
    await expect(field(page, "eth0")).toBeChecked();
    await expect(field(page, "eth0, what counts")).toHaveValue("tx");
    // Counted although the server has not reported it.
    await expect(field(page, "ens3")).toBeChecked();
    await expect(field(page, "ens3, what counts")).toHaveValue("total");

    await field(page, "Port speed, unit").selectOption("Mbps");
    await field(page, "Port speed").fill("400");
    await expect(field(page, "Port speed, unit")).toHaveValue("Mbps");
    // An unticked interface can be ticked again at once.
    await field(page, "ens3").uncheck();
    await expect(field(page, "ens3, what counts")).toHaveCount(0);
    await field(page, "ens3").check();
    await field(page, "ens3").uncheck();
    await field(page, "Traffic resets on").selectOption({ label: "Never" });
    await sheet(page).getByRole("button", { name: "Save changes" }).click();
    await expect(sheet(page)).toHaveCount(0);
    const [request] = await saved(page);
    expect(request.body.values).toEqual({
      "network.port_speed": "400 Mbps",
      "traffic.reset_day": "-1",
      "traffic.selectors": "eth0+tx",
    });
  });

  test("stay as they were typed while they are wrong", async ({ page }) => {
    await openConsoleAt(page, FRA);
    await field(page, "Traffic resets on, day").fill("33");
    await field(page, "Price").fill("about 5");
    await field(page, "Counted interfaces").selectOption({
      label: "Only these",
    });
    await sheet(page).getByRole("button", { name: "Save changes" }).click();
    await expect(field(page, "Traffic resets on")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await expect(
      sheet(page).locator("[aria-invalid=true]").first(),
    ).toBeFocused();
    await expect(
      sheet(page).getByText("Enter a day from 1 to 31."),
    ).toBeVisible();
    await expect(
      sheet(page).getByText("Enter an amount such as 29.90."),
    ).toBeVisible();
    // None ticked is a mistake, not "not set".
    await expect(
      sheet(page).getByText(/^Choose 1 to 16 interfaces\./),
    ).toBeVisible();
    await expect(field(page, "Price")).toHaveValue("about 5");
    expect(await sent(page, "vpsRules")).toEqual([]);
  });

  test("say in sight that they were not saved, in the sheet and on the server", async ({
    page,
  }) => {
    for (const address of [
      FRA,
      "?view=traffic#/server/agent-fra-02/config",
    ]) {
      await openConsoleAt(page, address, {}, () =>
        changeAnswer(page, "/vps-rules/bulk-upsert", {
          change: { message: "The database does not answer" },
          status: 503,
        }),
      );
      await page
        .getByLabel("Product", { exact: true })
        .fill("Rented until May");
      await page.getByRole("button", { name: "Save changes" }).click();
      const answer = page.getByText("Not saved", { exact: true });
      await expect(answer, address).toBeInViewport();
      await expect(page.getByLabel("Product", { exact: true })).toHaveValue(
        "Rented until May",
      );
      await page.goto("about:blank");
    }
  });

  test("tell every interface apart from none chosen", async ({ page }) => {
    await openConsoleAt(page, FRA);
    await field(page, "Interfaces to use").selectOption({
      label: "All, tunnels included",
    });
    await sheet(page).getByRole("button", { name: "Save changes" }).click();
    await expect(sheet(page)).toHaveCount(0);
    const [request] = await saved(page);
    expect(request.body.values).toEqual({ "network.interfaces": "*" });
  });

  test("are not lost to an answer that comes late", async ({ page }) => {
    await openConsoleAt(page, "#/config/traffic");
    const held = await holdRequests(page, "/vps-rules/effective/agent-sfo-01");
    await page.getByRole("link", { name: /edge-sfo-01/ }).click();
    await held.waiting();
    await field(page, "Traffic quota").fill("5");
    await held.release();
    await expect(field(page, "Traffic quota")).toHaveValue("5");
    await expect(field(page, "Product")).toHaveValue("LN.V2.HKGv3");
  });

  test("can be entered although they could not be read again", async ({
    page,
  }) => {
    await openConsoleAt(page, SFO, {
      vpsRulesEffectiveFailureClientIds: ["agent-sfo-01"],
    });
    await expect(sheet(page)).toContainText("Could not refresh.");
    await expect(field(page, "Traffic quota")).toBeEditable();
    await expect(field(page, "Traffic quota")).toHaveValue("3");
  });

  test("are not shown as missing while nobody knows them", async ({ page }) => {
    await openConsoleAt(page, SFO, {}, async () => {
      await changeAnswer(page, "/api/v1/vps-rules", { status: 503 });
      await changeAnswer(page, "/api/v1/fleet/snapshot", {
        change: { vps_rule_values: { data: null, error: "unavailable" } },
      });
    });
    await expect(sheet(page)).toContainText("cannot be loaded");
    await expect(field(page, "Traffic quota")).toHaveCount(0);
    await expect(
      sheet(page).getByRole("button", { name: "Try again" }),
    ).toBeVisible();
  });

  test("ask before they are thrown away", async ({ page }) => {
    await openConsoleAt(page, SFO);
    await field(page, "Traffic quota").fill("5");
    await page.keyboard.press("Escape");
    const question = page.getByRole("dialog").last();
    await expect(question).toContainText("Discard these values?");
    await question.getByRole("button", { name: /stay|keep/i }).click();
    await expect(field(page, "Traffic quota")).toHaveValue("5");
  });
});

test.describe("the values of several servers", () => {
  async function openSeveral(page: Page) {
    await openConsoleAt(page, "#/config/traffic");
    for (const name of [/edge-sfo-01/, /core-fra-02/]) {
      await page.getByRole("row", { name }).getByRole("checkbox").check();
    }
    await page
      .getByRole("toolbar", { name: "Selection" })
      .getByRole("button", { name: "Change values" })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Traffic & billing of 2 servers" }),
    ).toBeVisible();
  }

  test("are kept unless somebody sets or clears them", async ({ page }) => {
    await openSeveral(page);
    await field(page, "Traffic quota").selectOption("set");
    await field(page, "Traffic quota, new value").fill("6");
    await field(page, "Product").selectOption("clear");
    await sheet(page).getByRole("button", { name: /^Review change/ }).click();
    const review = page.getByRole("dialog", {
      name: "Change traffic & billing of 2 servers?",
    });
    await expect(review.getByRole("listitem")).toContainText([
      "LN.V2.HKGv3 to Not set",
    ]);
    await expect(review).toContainText("3 TB to 6 TB");
    await expect(review).toContainText("Not set to 6 TB");
    // The other nine values are not even mentioned.
    await expect(review).not.toContainText("Price");
    await review.getByRole("button", { name: "Change 2 servers" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    const [clear, set] = await saved(page);
    expect(clear.body).toMatchObject({
      confirmed: true,
      keys: ["product.name"],
      preview_hash: HASH,
    });
    expect(set.body).toMatchObject({
      confirmed: true,
      preview_hash: HASH,
      values: { "traffic.quota.total": "6TB" },
    });
  });

  test("are never saved from a review of older entries", async ({ page }) => {
    await openSeveral(page);
    await field(page, "Traffic quota").selectOption("set");
    await field(page, "Traffic quota, new value").fill("6");
    const held = await holdRequests(page, "/vps-rules/dry-run");
    await sheet(page).getByRole("button", { name: /^Review change/ }).click();
    await held.waiting();
    await field(page, "Traffic quota, new value").fill("7");
    await held.release();
    const review = page.getByRole("dialog", { name: /^Change traffic/ });
    await expect(
      sheet(page).getByRole("button", { name: /^Review change/ }),
    ).toBeEnabled();
    await expect(review).toHaveCount(0);

    await sheet(page).getByRole("button", { name: /^Review change/ }).click();
    await expect(review).toContainText("3 TB to 7 TB");
    await expect(review).not.toContainText("6 TB");
    expect(await saved(page)).toEqual([]);
  });
});

test("filters say how many servers they show and survive an opened server", async ({
  page,
}) => {
  // The control plane answers for every server, also where nothing is set.
  await openConsoleAt(page, "#/config/traffic", {}, () =>
    changeAnswer(page, "/api/v1/fleet/snapshot", {
      change: {
        traffic_accounting: {
          data: [
            {
              client_id: "agent-fra-02",
              cycle_percent: null,
              incomplete_reasons: [
                "traffic.reset_day missing",
                "traffic.selectors missing",
              ],
              reset_day: null,
              selectors: [],
              state: "incomplete",
              total_bytes: null,
            },
          ],
        },
      },
    }),
  );
  const filters = page.getByRole("group", { name: "Show" });
  await filters.getByText(/^Not set up/).click();
  await expect(page).toHaveURL(/#\/config\/traffic\/empty$/);
  const row = page.getByRole("row", { name: /core-fra-02/ });
  await expect(row).toBeVisible();
  await expect(page.getByRole("row", { name: /edge-sfo-01/ })).toHaveCount(0);
  await row.getByRole("link").first().click();
  await expect(page).toHaveURL(/#\/config\/traffic\/agent-fra-02$/);
  await sheet(page).getByRole("button", { exact: true, name: "Close" }).last().click();
  await expect(page).toHaveURL(/#\/config\/traffic\/empty$/);
  await expect(page.getByRole("row", { name: /edge-sfo-01/ })).toHaveCount(0);
});

test("the values of one server read well on a phone", async ({ page }) => {
  await page.setViewportSize({ height: 700, width: 360 });
  await openConsoleAt(page, SFO);
  await expect(field(page, "Traffic quota")).toBeVisible();
  expect(await pageProblems(page)).toEqual([]);
});
