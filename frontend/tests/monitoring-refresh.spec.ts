import { expect, test } from "@playwright/test";
import {
  controlHistories,
  openMonitoring,
} from "./support/monitoringHistoryMock";
import { readsOf, sendEvent } from "./support/serverHelpers";

const OVERVIEW = "/api/v1/dashboard/overview";

test.beforeEach(({}, testInfo) => {
  test.skip(
    testInfo.project.name.includes("mobile"),
    "requests do not depend on the width",
  );
});

test("the ranking of all servers is asked for once at a time, and then for the last choice", async ({
  page,
}) => {
  await openMonitoring(page, "?metric=load&order=range#/monitoring");
  await expect(
    page.getByRole("list", { name: "Highest in this range" }),
  ).toContainText("Berlin DB (0002)");
  const windows = async () =>
    (await readsOf(page, OVERVIEW)).map((search) =>
      new URLSearchParams(search).get("window"),
    );
  expect(await windows()).toEqual(["1d"]);

  await controlHistories(page, { hold: OVERVIEW });
  const range = page.getByRole("group", { name: "Time range" });
  await range.getByRole("button", { name: "Last hour" }).click();
  await expect.poll(windows).toEqual(["1d", "1h"]);
  // Impatience and events of the servers do not add to a slow answer.
  await expect(
    page.getByRole("button", { exact: true, name: "Refresh" }),
  ).toHaveAttribute("aria-busy", "true");
  await range.getByRole("button", { name: "Last 8 hours" }).click();
  await range.getByRole("button", { name: "Last 7 days" }).click();
  for (let count = 0; count < 20; count += 1) {
    await sendEvent(page, { type: "agent_updated" });
    await sendEvent(page, { type: "fleet_telemetry_invalidated" });
  }
  await page.waitForTimeout(350);
  expect(await windows()).toEqual(["1d", "1h"]);

  await controlHistories(page, { hold: "" });
  await expect.poll(windows).toEqual(["1d", "1h", "7d"]);
  await page.waitForTimeout(350);
  expect(await windows()).toEqual(["1d", "1h", "7d"]);
});

test("a few histories are read at a time, and none that nobody looks at", async ({
  page,
}) => {
  await openMonitoring(page, "#/monitoring");
  const asked = async () => {
    const reads = await Promise.all(
      ["tokyo-0001", "berlin-0002", "paris-0003", "oslo-0004"].map((id) =>
        readsOf(page, `/api/v1/clients/${id}/monitoring`),
      ),
    );
    return reads.flat().filter((search) => search.includes("window=7d")).length;
  };
  await expect(
    page.getByRole("figure", { name: /^CPU by server.*Oslo cache/ }),
  ).toBeVisible();
  await controlHistories(page, { hold: "window=7d" });
  await page.getByRole("button", { name: "Last 7 days" }).click();
  await expect.poll(asked).toBe(3);
  await page.waitForTimeout(350);
  expect(await asked()).toBe(3);
  // The fourth is not needed any more.
  await page.getByRole("button", { name: "Last hour" }).click();
  await controlHistories(page, { hold: "" });
  await expect(
    page.getByRole("figure", { name: /^CPU by server/ }),
  ).not.toHaveAttribute("aria-busy", "true");
  expect(await asked()).toBe(3);
});
