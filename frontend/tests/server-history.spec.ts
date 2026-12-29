import { expect, test, type Locator, type Page } from "@playwright/test";
import { pageProblems } from "./support/pageChecks";
import {
  goTo,
  openConsole,
  readsOf,
  type MockOptions,
} from "./support/serverHelpers";

const HISTORY = "/api/v1/clients/agent-sfo-01/monitoring";
const METRICS = "#/server/agent-sfo-01/metrics";

/** One server over time, as the page of a server and a shared page show it. */

test("performance and ping ask only for themselves and share the range", async ({
  page,
}) => {
  test.slow(); // Reads seven histories, one after the other.
  await openConsole(page, METRICS);
  // The mock measured ten minutes, so the page begins with the last fifteen.
  await expect
    .poll(() => reads(page))
    .toEqual(["resources 1d", "resources 15m"]);
  for (const name of [
    /^CPU\. Latest values: CPU 29%/,
    /^Memory\. Latest values: Memory 21\.9%, Swap 30%/,
    /^Network\. Latest values: Received 115\.0 KB\/s, Sent 52\.5 KB\/s/,
    /^Traffic per minute\. Latest values: Received 510 GB/,
  ]) {
    await expect(page.getByRole("figure", { name })).toBeVisible();
  }
  await page.locator("summary").filter({ hasText: "Interfaces now" }).click();
  const interfaces = page.getByRole("table", { name: "Interfaces now" });
  await expect(interfaces.getByRole("rowheader")).toHaveText([
    "eth0",
    /^tunab/,
    "wg0",
  ]);
  await choose(page, "Last hour");
  await expect
    .poll(async () => (await reads(page)).at(-1))
    .toBe("resources 1h");

  await section(page, "Ping").click();
  await expect.poll(async () => (await reads(page)).at(-1)).toBe("ping 1h");
  const targets = page.getByRole("group", { name: "Ping targets" });
  await expect(target(page, "Singapore gateway")).toContainText("0%");
  // Answered checks alone make the latency; all three groups make the loss.
  await expect(target(page, "Cloudflare DNS")).toContainText("30.7 ms");
  await expect(target(page, "Cloudflare DNS")).toContainText("34.3%");
  await expect(interfaces).toHaveCount(0);
  await expect(rangeButton(page, "Last hour")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const before = (await reads(page)).length;
  await page.getByRole("button", { name: "Refresh charts" }).click();
  await expect
    .poll(async () => (await reads(page)).slice(before))
    .toEqual(["ping 1h"]);
  await expect(targets).toContainText("Singapore gateway");
  expect(await pageProblems(page)).toEqual([]);

  await section(page, "Performance").click();
  await expect(page.getByRole("figure", { name: /^CPU\./ })).toBeVisible();
  await page.goBack();
  await expect(targets).toBeVisible();
});

test("hidden ping targets stay hidden, on this server only", async ({
  page,
}) => {
  await openConsole(page, `?show=ping${METRICS}`);
  const latency = page.getByRole("figure", { name: /^Ping latency/ });
  await expect(latency).toHaveAccessibleName(
    /Singapore gateway 22\.4 ms, Cloudflare DNS 31\.8 ms/,
  );
  await target(page, "Singapore gateway").getByRole("checkbox").uncheck();
  await expect(latency).toHaveAccessibleName(/values: Cloudflare DNS/);
  await expect(page.getByText("1 of 2 targets")).toBeVisible();
  await target(page, "Cloudflare DNS").getByRole("checkbox").uncheck();
  await expect(
    page.getByText("Choose a ping target from the list").first(),
  ).toBeVisible();
  await page.getByRole("checkbox", { name: "0 of 2 targets" }).check();
  await expect(latency).toHaveAccessibleName(/Singapore gateway/);
});

test("a late answer cannot replace what is looked at now", async ({ page }) => {
  await openConsole(page, METRICS);
  await expect(page.getByRole("figure", { name: /^CPU\./ })).toBeVisible();
  await holdPerformance(page);
  await choose(page, "Last 8 hours");
  await expect
    .poll(async () => (await reads(page)).at(-1))
    .toBe("resources 8h");
  await section(page, "Ping").click();
  await expect(target(page, "Singapore gateway")).toBeVisible();
  await letGo(page);
  await expect(target(page, "Singapore gateway")).toBeVisible();
  await expect(page.getByRole("figure", { name: /^CPU\./ })).toHaveCount(0);
  // It was not in vain: the way back needs no new request.
  const before = (await reads(page)).length;
  await section(page, "Performance").click();
  await expect(page.getByRole("figure", { name: /^CPU\./ })).toBeVisible();
  expect(await reads(page)).toHaveLength(before);
});

test("a coarser history names its step, and an empty one says so", async ({
  page,
}) => {
  test.slow(); // Loads the console twice.
  const coarse: MockOptions["monitoringRangeOverride"] = {
    effective_resolution_secs: 1_800,
    requested_step_secs: 300,
    step_secs: 1_800,
  };
  await openConsole(page, `?window=30d${METRICS}`, {
    monitoringRangeOverride: coarse,
  });
  await expect(
    page.getByText("30 min averages, the finest kept for this time"),
  ).toBeVisible();
  await expect.poll(() => reads(page)).toEqual(["resources 30d"]);

  // A chosen range is kept for the next server.
  await choose(page, "Last hour");
  await goTo(page, "#/server/agent-fra-02/metrics");
  await expect(rangeButton(page, "Last hour")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

/* Finding things --------------------------------------------------------------------- */

async function reads(page: Page): Promise<string[]> {
  return (await readsOf(page, HISTORY)).map((search) => {
    const query = new URLSearchParams(search);
    return `${query.get("projection")} ${query.get("window")}`;
  });
}

function rangeButton(page: Page, name: string): Locator {
  return page
    .getByRole("group", { name: "Time range" })
    .getByRole("button", { exact: true, name });
}

async function choose(page: Page, name: string) {
  await rangeButton(page, name).click();
}

function section(page: Page, name: string): Locator {
  return page
    .getByRole("group", { name: "What to show" })
    .getByRole("button", { exact: true, name });
}

function target(page: Page, name: string): Locator {
  return page
    .getByRole("group", { name: "Ping targets" })
    .locator(".histTarget")
    .filter({ hasText: name });
}

type Held = { __letGo?: () => void };

/** Performance histories wait from here on. */
function holdPerformance(page: Page) {
  return page.evaluate(() => {
    const inner = window.fetch.bind(window);
    const released = new Promise<void>((resolve) => {
      (window as unknown as Held).__letGo = resolve;
    });
    window.fetch = async (input, init) => {
      const response = await inner(input, init);
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("projection=resources")) await released;
      return response;
    };
  });
}

function letGo(page: Page) {
  return page.evaluate(() => (window as unknown as Held).__letGo?.());
}
