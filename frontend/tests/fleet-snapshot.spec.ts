import { readFile } from "node:fs/promises";
import { test, expect, type Page } from "@playwright/test";
import { openMonitoring } from "./support/monitoringHistoryMock";
import { postedBodies, recordPosts } from "./support/runHelpers";
import { pageProblems } from "./support/pageChecks";

async function openReport(page: Page) {
  await recordPosts(page, /\/api\/v1\/(?:dashboard\/overview|jobs\/search)$/);
  await page.getByRole("button", { name: "Snapshot", exact: true }).click();
  const report = page.getByRole("dialog", { name: "Fleet snapshot" });
  await expect(report).toBeVisible();
  return report;
}

test("a provider minus one is preserved in the snapshot, export and both job searches", async ({
  page,
}) => {
  const scope = encodeURIComponent("provider:beta && !(id:paris-0003)");
  await openMonitoring(page, "?window=7d&scope=" + scope + "#/monitoring");
  const report = await openReport(page);
  await expect(
    report.getByRole("table", { name: "Group health" }),
  ).toBeVisible();
  const ids = ["berlin-0002", "lima-0005"];
  await expect.poll(() => postedBodies(page)).toEqual([{ client_ids: ids }]);
  await report.getByText("Included servers", { exact: false }).first().click();
  await expect(report).toContainText("Berlin DB");
  await expect(report).toContainText("Lima spare");
  await expect(report).not.toContainText("Paris web");
  const file = page.waitForEvent("download");
  await report.getByRole("button", { name: "Export JSON" }).click();
  const exported = JSON.parse(
    await readFile(await (await file).path(), "utf8"),
  );
  expect(exported.scope.client_ids).toEqual(ids);
  expect(exported.summary.total).toBe(2);
  expect(exported.window).toBe("7d");
  expect(
    exported.resource_curve.series.every((item: { client_id: string }) =>
      ids.includes(item.client_id),
    ),
  ).toBe(true);
  await report
    .getByRole("button", { name: "Jobs in range", exact: true })
    .click();
  const last = async () =>
    (await postedBodies<{ q: string; target_client_ids: string[] }>(page)).at(
      -1,
    );
  await expect.poll(last).toMatchObject({
    q: expect.stringContaining(exported.time_range.start_at),
    target_client_ids: ids,
  });
  const body = await last();
  expect(body?.q).toContain(exported.time_range.end_at);
  expect(body?.q).not.toContain("not in");
  await expect(
    report.getByRole("group", { name: "Snapshot jobs data grid" }),
  ).toBeVisible();
  expect(await pageProblems(page)).toEqual([]);
  await report
    .getByRole("button", { exact: true, name: "Running now" })
    .click();
  await expect.poll(last).toMatchObject({
    q: expect.stringContaining("queued, running"),
    target_client_ids: ids,
  });
  expect((await last())?.q).not.toContain("created_at");
  await report.getByRole("button", { exact: true, name: "Summary" }).click();
  await report.getByLabel("Group by").selectOption("date");
  await expect(
    report.getByRole("columnheader", { name: "Network samples" }),
  ).toBeVisible();
  await expect(
    report.getByRole("columnheader", { name: "Online" }),
  ).toHaveCount(0);
});

test("explicit chart picks take precedence and switching back to all matches is deliberate", async ({
  page,
}) => {
  await openMonitoring(page, "?servers=berlin-0002,paris-0003#/monitoring");
  const report = await openReport(page);
  await expect(report.getByLabel("Servers to include")).toHaveValue("pins");
  await expect
    .poll(() => postedBodies(page))
    .toEqual([{ client_ids: ["berlin-0002", "paris-0003"] }]);
  await report.getByLabel("Servers to include").selectOption("matches");
  await expect(
    report.getByText("All VPS", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    report.getByText("Included servers", { exact: false }).first(),
  ).toBeVisible();
});

test("no matches cannot turn into a snapshot of the entire fleet", async ({
  page,
}) => {
  await openMonitoring(page, "?scope=provider%3Aabsent#/monitoring");
  const calls = () =>
    page.evaluate(
      () =>
        (
          window as unknown as {
            __vpsmanFetchRequests: { method: string; url: string }[];
          }
        ).__vpsmanFetchRequests.filter(({ url }) =>
          url.includes("/dashboard/overview"),
        ).length,
    );
  const before = await calls();
  const report = await openReport(page);
  await expect(report).toContainText("No servers match");
  await expect(
    report.getByRole("button", { name: "Export JSON" }),
  ).toBeDisabled();
  expect(await calls()).toBe(before);
});

test("hiding a chart line leaves the report intact until the operator applies exclusions", async ({
  page,
}) => {
  await openMonitoring(page, "#/monitoring");
  const row = page.locator(".monRow").filter({ hasText: "Tokyo edge" });
  await row.getByRole("button", { name: /^Options for/ }).click();
  await page.getByRole("menuitem", { name: /^Leave out of charts/ }).click();
  await expect(row).toContainText("Left out of charts");
  const report = await openReport(page);
  await expect(
    report.getByText("Includes servers hidden from charts."),
  ).toBeVisible();
  await report.getByText("Included servers", { exact: false }).first().click();
  await expect(report).toContainText("Tokyo edge");
  await report.getByLabel("Servers to include").selectOption("eligible");
  await expect
    .poll(() => postedBodies(page))
    .toEqual([
      { client_ids: ["berlin-0002", "lima-0005", "oslo-0004", "paris-0003"] },
    ]);
  await expect(
    report.getByText("Included servers", { exact: false }).first(),
  ).toContainText("4");
  await expect(report).not.toContainText("Tokyo edge");
});

test("a pin hidden by a narrower fleet filter cannot silently select everyone", async ({
  page,
}) => {
  await openMonitoring(
    page,
    "?servers=tokyo-0001&scope=provider%3Abeta#/monitoring",
  );
  const report = await openReport(page);
  await expect(report.getByLabel("Servers to include")).toHaveValue("pins");
  await expect(report).toContainText("1 pinned outside the current list");
  await expect(report).toContainText("No servers match");
  await expect(
    report.getByRole("button", { name: "Export JSON" }),
  ).toBeDisabled();
  expect(await postedBodies(page)).toHaveLength(0);
  await report.getByLabel("Servers to include").selectOption("matches");
  await expect(
    report.getByRole("table", { name: "Group health" }),
  ).toBeVisible();
});
