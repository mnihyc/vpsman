import { expect, test } from "@playwright/test";
import { changeAnswer, openConsoleAt } from "./support/configActions";
import { openAt } from "./support/runHelpers";
import { pageProblems } from "./support/pageChecks";

const sfo = "#/config/traffic/agent-sfo-01";
test("the closest limit governs both the table and the counted period", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2028-02-20T00:00:00Z"));
  await openAt(page, "#/config/traffic", {
    trafficAccountingOverride: {
      quota_tx_bytes: 1800000000000,
      cycle_percent: 105.5556,
      cycle_start: "2028-01-31T05:00:00Z",
      cycle_end: "2028-02-29T05:00:00Z",
      reset_day: 31,
    },
  });
  await expect(
    page.getByText("1.8 TB sent", { exact: true }).first(),
  ).toBeVisible();
  await page
    .getByRole("link", { name: /edge-sfo-01/ })
    .first()
    .click();
  const form = page.getByRole("dialog");
  await expect(form).toContainText("1.9 of 1.8 TB sent · 106%");
  await expect(form.getByRole("meter")).toHaveAttribute(
    "aria-valuetext",
    /105[.,]56%/,
  );
  await expect(form).toContainText("2028-01-31 05:00 – 2028-02-29 05:00 UTC");
  await form.getByText("How traffic is counted").click();
  await expect(form).toContainText("2.4 of 3.0 TB · 80.3%");
  const rows = form.getByRole("list", { name: "Counted by interface" });
  await expect(rows.getByRole("listitem").first()).toContainText("1.9 TB");
  await expect(rows.getByRole("listitem").first()).toContainText("Sent only");
  await expect(rows.getByRole("listitem").last()).toContainText("510 GB");
  await expect(form).toContainText("These interfaces carried 3.2 TB");
  await expect(form).toContainText("highest share");
  expect(await pageProblems(page)).toEqual([]);
});
test("a missing sample cannot look like zero traffic or zero share", async ({
  page,
}) => {
  await openAt(page, sfo, {
    trafficAccountingOverride: {
      selectors: ["eth0+tx"],
      reset_day: -1,
      cycle_start: null,
      cycle_end: null,
      last_sample_at: null,
      cycle_percent: 0,
      state: "incomplete",
      total_bytes: 0,
      incomplete_reasons: ["eth0+tx sample missing"],
      selector_breakdown: [
        {
          source: "host",
          interface: "eth0",
          direction: "tx",
          latest_rx_bytes: 0,
          latest_tx_bytes: 0,
          cycle_rx_bytes: 0,
          cycle_tx_bytes: 0,
          cycle_total_bytes: 0,
          sample_age_secs: null,
          state: "incomplete",
          incomplete_reasons: ["runtime interface data missing"],
        },
      ],
    },
  });
  const form = page.getByRole("dialog");
  await expect(form).toContainText("No reset · all retained samples");
  await expect(form).toContainText("eth0 has not reported traffic yet");
  await form.getByText("How traffic is counted").click();
  await expect(form).toContainText("No sample");
  await expect(form.getByRole("meter")).toHaveCount(0);
  await expect(form).not.toContainText("0 B");
  expect(await pageProblems(page)).toEqual([]);
});

test("an open form keeps the previous bill without calling it a current overage", async ({
  page,
}) => {
  await page.clock.install({ time: new Date("2028-02-29T04:59:50Z") });
  await openAt(page, sfo, {
    trafficAccountingOverride: {
      quota_tx_bytes: 1800000000000,
      cycle_percent: 105.5556,
      cycle_start: "2028-01-31T05:00:00Z",
      cycle_end: "2028-02-29T05:00:00Z",
      reset_day: 31,
    },
  });
  const form = page.getByRole("dialog");
  await expect(form).toContainText("Over quota");
  await form.getByText("How traffic is counted").click();
  await page.clock.fastForward(11000);
  await expect(form).toContainText("Waiting for the new period");
  await expect(form.getByRole("meter")).toHaveCount(0);
  await expect(form).not.toContainText("Over quota");
  await expect(form).toContainText("Previous period");
  await expect(form).toContainText("1.9 of 1.8 TB");
  await page.keyboard.press("Escape");
  const main = page.getByRole("main");
  await expect(main).toContainText("Waiting for the new period");
  await expect(main).not.toContainText("Over quota");
});

test("incomplete or failed traffic reads do not give the whole fleet a clean bill", async ({
  page,
}) => {
  await openConsoleAt(page, "#/config/traffic/fix", {}, () =>
    changeAnswer(page, "/api/v1/fleet/snapshot?mode=full", {
      change: {
        traffic_accounting: { data: null, error: "Counters unavailable" },
      },
    }),
  );
  const main = page.getByRole("main");
  await expect(main).toContainText("Cannot load the traffic readings");
  await expect(main).toContainText("Counters unavailable");
  await expect(main).not.toContainText("No server needs fixing");
  await expect(
    main.getByRole("button", { name: "Try again" }).first(),
  ).toBeVisible();
});

test("a server with a missing counter keeps the filter total uncertain", async ({
  page,
}) => {
  await openAt(page, "#/config/traffic/fix");
  const main = page.getByRole("main");
  await expect(main).toContainText("Traffic is unknown for 2 servers");
  await expect(main).not.toContainText("No server needs fixing");
});

test("a plan without resets counts retained samples in the server network tab", async ({
  page,
}) => {
  await openAt(page, "#/server/agent-sfo-01/network", {
    trafficAccountingOverride: {
      reset_day: -1,
      reset_hour: null,
      cycle_end: null,
      cycle_start: null,
    },
  });
  const main = page.getByRole("main");
  await expect(main).toContainText("All retained samples count");
  await expect(main).toContainText("1.9 TB");
  await expect(main).not.toContainText("No traffic is counted");
});
