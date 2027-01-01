import { expect, test, type Page } from "@playwright/test";
import { GRE, button, grid, row } from "./support/networkHelpers";
import { answerWith } from "./support/runHelpers";
import {
  askedFor,
  forgetRequests,
  goTo,
  openConsole,
} from "./support/serverHelpers";

/** What a Network page asks the control plane for, and when it does not. */

const TUNNELS = "/api/v1/tunnel-plans";
const STATE = "/api/v1/network/topology-graph";
const COSTS = "/api/v1/network/ospf-update-plans";
const RESULTS = "/api/v1/network/observations";
const ADAPTERS = "/api/v1/network-adapter-definitions";
const RULES = "/api/v1/port-forward-rules";
/** Read for every page: who is signed in, and the servers. */
const FRAME = ["/api/v1/auth/me", "/api/v1/fleet/snapshot"];

/** Everything else that was asked for since the last look, and how often. */
async function reads(page: Page): Promise<Record<string, number>> {
  const counted: Record<string, number> = {};
  for (const request of await askedFor(page)) {
    const path = request.replace(/^GET /, "");
    if (!FRAME.includes(path)) counted[path] = (counted[path] ?? 0) + 1;
  }
  return counted;
}

const once = (...paths: string[]) =>
  Object.fromEntries(paths.map((path) => [path, 1]));

/** Waits for the reads, and a moment longer for one too many. */
async function expectReads(page: Page, expected: Record<string, number>) {
  await expect.poll(() => reads(page)).toEqual(expected);
  await page.waitForTimeout(300);
  expect(await reads(page)).toEqual(expected);
}

async function setHidden(page: Page, hidden: boolean) {
  await page.evaluate((next) => {
    for (const [name, value] of Object.entries({
      hidden: next,
      visibilityState: next ? "hidden" : "visible",
    })) {
      Object.defineProperty(document, name, {
        configurable: true,
        get: () => value,
      });
    }
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
}

test.beforeEach(({ isMobile }) => {
  test.skip(isMobile, "the same requests on every width");
});

test("a page reads what it shows, once", async ({ page }) => {
  await openConsole(page, "#/home");
  for (const [address, sources] of [
    ["#/network/map", [TUNNELS, STATE, COSTS]],
    ["#/network/tunnels", [TUNNELS, STATE, COSTS, ADAPTERS]],
    ["#/network/port-forwarding", [RULES, ADAPTERS]],
    ["#/network/adapters", [ADAPTERS, TUNNELS]],
  ] as const) {
    await forgetRequests(page);
    await goTo(page, address);
    await expectReads(page, once(...sources));
  }
});

test("nothing is read behind another window, and once when it is back", async ({
  page,
}) => {
  await openConsole(page, "#/network/map");
  await setHidden(page, true);
  await forgetRequests(page);
  await goTo(page, "#/network/tunnels");
  await goTo(page, "#/network/map");
  await page.waitForTimeout(300);
  expect(await reads(page)).toEqual({});
  await setHidden(page, false);
  await expectReads(page, once(TUNNELS, STATE, COSTS));
});

for (const [visit, queued, returnTo, expected] of [
  ["tunnels", 4, "tunnels", once(TUNNELS, STATE, COSTS, ADAPTERS)],
  ["tunnels", 4, "port-forwarding", once(RULES, ADAPTERS)],
  ["port-forwarding", 2, "adapters", once(ADAPTERS, TUNNELS)],
] as const) {
  test(`hide a queued ${visit} visit and return to ${returnTo} without reading behind the tab`, async ({
    page,
  }) => {
    await openConsole(page, "#/home");
    // Another tab is updating the local session while these reads are
    // scheduled. Hold the lock without reading or changing the record.
    const stateLock = "vpsman.authSession.state";
    await page.evaluate(
      (name) =>
        new Promise<void>((ready) => {
          void navigator.locks.request(
            name,
            () =>
              new Promise<void>((release) => {
                Object.assign(window, { releaseStateRead: release });
                ready();
              }),
          );
        }),
      stateLock,
    );
    await forgetRequests(page);
    try {
      await goTo(page, `#/network/${visit}`);
      // Wait until every source for this page has queued its initial read.
      await expect
        .poll(() =>
          page.evaluate(
            async (name) =>
              (await navigator.locks.query()).pending?.filter(
                (lock) => lock.name === name,
              ).length ?? 0,
            stateLock,
          ),
        )
        .toBeGreaterThanOrEqual(queued);
      await setHidden(page, true);
      if (returnTo !== visit) await goTo(page, `#/network/${returnTo}`);
    } finally {
      await page.evaluate(() =>
        (
          window as Window & { releaseStateRead?: () => void }
        ).releaseStateRead?.(),
      );
    }
    await page.evaluate(
      (name) => navigator.locks.request(name, () => undefined),
      stateLock,
    );
    expect(await reads(page)).toEqual({});
    await setHidden(page, false);
    await expectReads(page, expected);
  });
}

test("Refresh reads only what its own page shows", async ({ page }) => {
  await openConsole(page, "#/network/map");
  for (const [address, sources] of [
    ["#/network/map", [TUNNELS, STATE, COSTS]],
    ["#/network/tunnels", [TUNNELS, STATE, COSTS]],
    ["#/network/tunnels/results", [RESULTS]],
    ["#/network/port-forwarding", [RULES]],
  ] as const) {
    await goTo(page, address);
    // The reads of the visit itself come first.
    await expect.poll(() => reads(page)).not.toEqual({});
    await page.waitForTimeout(300);
    await forgetRequests(page);
    await button(page, "Refresh").click();
    await expectReads(page, once(...sources));
  }
});

test("a source that fails is only reported where it is needed", async ({
  page,
}) => {
  await openConsole(page, "#/home");
  await answerWith(
    page,
    { method: "GET", path: /\/api\/v1\/tunnel-plans$/, times: 100 },
    {
      body: { error: "scope_probe", message: "The tunnels cannot be read" },
      status: 503,
    },
  );
  const notices = page.locator(".netNotices");
  for (const address of ["#/network/map", "#/network/tunnels"]) {
    await goTo(page, address);
    await expect(notices).toContainText("The tunnels could not be loaded");
    await expect(notices).toContainText("The tunnels cannot be read");
  }
  await goTo(page, "#/network/port-forwarding");
  await expect(grid(page, "Forwarding rules")).toContainText(
    "Public web ingress",
  );
  await expect(notices).toHaveCount(0);
});

for (const [source, addresses] of [
  [TUNNELS, ["#/server/agent-sfo-01/network", "#/monitoring/tunnels"]],
  [STATE, ["#/server/agent-sfo-01/network"]],
  [COSTS, ["#/server/agent-sfo-01/network"]],
] as const) {
  test(`outside the Network pages a failed ${source} is reported as well`, async ({
    page,
  }) => {
    await openConsole(page, "#/home");
    await answerWith(
      page,
      { method: "GET", path: new RegExp(`${source}$`), times: 100 },
      {
        body: { error: "scope_probe", message: "It cannot be read" },
        status: 503,
      },
    );
    for (const address of addresses) {
      await goTo(page, address);
      const main = page.locator("main");
      await expect(main, address).toContainText("It cannot be read");
      await expect(button(main, "Try again"), address).toBeVisible();
      await expect(main, address).not.toContainText("Checking");
      await expect(
        main.getByRole("status", { name: "Loading tunnels" }),
        address,
      ).toHaveCount(0);
    }
  });
}

test("a failed refresh keeps what is known and says how old it is", async ({
  page,
}) => {
  await openConsole(page, "#/network/tunnels");
  await expect(row(page, "Tunnels", GRE.id)).toBeVisible();
  await answerWith(
    page,
    { method: "GET", path: /\/api\/v1\/tunnel-plans$/ },
    {
      body: { error: "scope_probe", message: "The tunnels cannot be read" },
      status: 503,
    },
  );
  await button(page, "Refresh").click();
  const notices = page.locator(".netNotices");
  await expect(notices).toContainText("Could not refresh. Showing");
  await expect(notices).toContainText("The tunnels cannot be read");
  await expect(row(page, "Tunnels", GRE.id)).toBeVisible();
  await button(notices, "Try again").click();
  await expect(notices).toHaveCount(0);
});
