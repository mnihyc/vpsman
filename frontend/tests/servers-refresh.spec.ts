import { expect, test, type Page } from "@playwright/test";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import { answerWith } from "./support/runHelpers";
import { manyServers, measuredCard } from "./support/serverFixtures";
import {
  forgetRequests,
  goTo,
  openConsole,
  readsOf,
  sendEvent,
  serverGrid,
  serverRow,
  visit,
} from "./support/serverHelpers";

/** What the servers are read from, how often, and what a late answer does. */

const SFO = "agent-sfo-01";
const CARDS = "/api/v1/monitoring/cards";

test.beforeEach(({ isMobile }) => {
  test.skip(isMobile, "what is read does not depend on the screen");
});

/** Which snapshots of the fleet were read since `forgetRequests`. */
async function snapshots(page: Page): Promise<string[]> {
  return (await readsOf(page, "/api/v1/fleet/snapshot")).map(
    (query) => new URLSearchParams(query).get("mode") ?? "",
  );
}

/* The cards ---------------------------------------------------------------------- */

test("the cards have one reader, however often the page changes", async ({
  page,
}) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  type Reads = { active: number; most: number; started: number };
  type Held = typeof window & { __cards: Reads & { release: () => void } };
  await page.addInitScript((path) => {
    const mocked = window.fetch;
    const reads = { active: 0, most: 0, release: () => undefined, started: 0 };
    const released = new Promise<void>((resolve) => {
      reads.release = () => resolve() as undefined;
    });
    Object.assign(window, { __cards: reads });
    window.fetch = async (input, init) => {
      const url = new URL(
        input instanceof Request ? input.url : String(input),
        window.location.href,
      );
      if (url.pathname !== path) return mocked(input, init);
      reads.started += 1;
      reads.active += 1;
      reads.most = Math.max(reads.most, reads.active);
      try {
        if (reads.started === 1) await released;
        return await mocked(input, init);
      } finally {
        reads.active -= 1;
      }
    };
  }, CARDS);
  await visit(page, "#/servers");
  const reads = () =>
    page.evaluate(() => {
      const { active, most, started } = (window as Held).__cards;
      return { active, most, started };
    });
  await expect.poll(reads).toEqual({ active: 1, most: 1, started: 1 });

  await goTo(page, "#/servers/tags");
  await goTo(page, "#/servers/cards");
  await goTo(page, "#/servers");
  expect(await reads()).toEqual({ active: 1, most: 1, started: 1 });
  const attention = serverGrid(page).getByRole("button", {
    name: /^Needs attention/,
  });
  // No number yet: the cards can still bring problems.
  await expect(attention).toHaveText("Needs attention");

  await page.evaluate(() => (window as Held).__cards.release());
  await expect(attention).toHaveText(/^Needs attention\s*\d+$/);
  expect(await reads()).toEqual({ active: 0, most: 1, started: 1 });
});

test("metrics count as delayed after ten seconds, and old cards claim nothing", async ({
  page,
}) => {
  const now = new Date().toISOString();
  const agent = { ...manyServers(2)[1], last_seen_at: now };
  await page.addInitScript(() => {
    let hidden = false;
    Object.defineProperty(document, "hidden", { get: () => hidden });
    Object.defineProperty(document, "visibilityState", {
      get: () => (hidden ? "hidden" : "visible"),
    });
    Object.assign(window, {
      __setHidden: (next: boolean) => {
        hidden = next;
        document.dispatchEvent(new Event("visibilitychange"));
      },
    });
  });
  await installConsoleApiMock(page, {
    agentListOverride: [agent] as never,
    monitoringCardsOverride: [measuredCard(agent, now)],
    storedAuthSession: true,
  });
  /** What the control plane says about metrics it has not processed yet. */
  type Behind = { failing: boolean; pendingMs: number | null };
  type Steered = typeof window & {
    __behind: Behind;
    __setHidden: (hidden: boolean) => void;
  };
  await page.addInitScript((path) => {
    const steered = window as Steered;
    steered.__behind = { failing: false, pendingMs: null };
    const mocked = window.fetch;
    window.fetch = async (input, init) => {
      const url = new URL(
        input instanceof Request ? input.url : String(input),
        window.location.href,
      );
      if (url.pathname !== path) return mocked(input, init);
      const { failing, pendingMs } = steered.__behind;
      if (failing)
        return new Response("cards are down for a test", { status: 503 });
      const answer = await mocked(input, init);
      const body = (await answer.json()) as {
        items: Array<
          Record<string, unknown> & { client: Record<string, unknown> }
        >;
      };
      const since = Date.parse("2026-06-05T20:35:00Z");
      for (const item of body.items) {
        // A card can be older than the list it stands in: who the server is
        // comes from the list.
        item.client.display_name = "held-edge";
        item.client.tags = ["country:ZZ", "provider:held"];
        item.projection_checked_at = new Date(
          since + (pendingMs ?? 0),
        ).toISOString();
        item.projection_pending_since =
          pendingMs === null ? null : new Date(since).toISOString();
      }
      return new Response(JSON.stringify(body), {
        headers: { "content-type": "application/json" },
        status: 200,
      });
    };
  }, CARDS);
  await visit(page, "#/servers/cards");
  const card = serverRow(page, agent.id);
  // The number is there once the first cards are.
  await expect(
    serverGrid(page).getByRole("button", { name: /^Needs attention/ }),
  ).toHaveText(/\d$/);
  const failed = page.getByText("Some values could not be refreshed");
  /** Coming back to the browser tab reads the cards again. */
  const readAgain = async (behind: Behind) => {
    const before = (await readsOf(page, CARDS)).length;
    await page.evaluate((next) => {
      const steered = window as Steered;
      steered.__behind = next;
      steered.__setHidden(true);
      steered.__setHidden(false);
    }, behind);
    if (!behind.failing) {
      await expect
        .poll(async () => (await readsOf(page, CARDS)).length)
        .toBeGreaterThan(before);
    }
  };

  await readAgain({ failing: false, pendingMs: 9_999 });
  await expect(card).not.toContainText("Metrics delayed");
  await expect(card).toContainText(agent.display_name);
  await expect(card).not.toContainText("held-edge");

  await readAgain({ failing: false, pendingMs: 10_001 });
  await expect(card).toContainText("Metrics delayed");
  const memory = await card
    .getByRole("meter", { name: "Memory" })
    .getAttribute("aria-valuenow");
  expect(memory).not.toBeNull();

  // The last values stay, but how late they were is not known any more.
  await readAgain({ failing: true, pendingMs: 10_001 });
  await expect(failed).toBeVisible();
  await expect(card).not.toContainText("Metrics delayed");
  await expect(card.getByRole("meter", { name: "Memory" })).toHaveAttribute(
    "aria-valuenow",
    memory ?? "",
  );

  await readAgain({ failing: false, pendingMs: null });
  await expect(failed).toHaveCount(0);
  await expect(card).not.toContainText("Metrics delayed");
});

/* The fleet ---------------------------------------------------------------------- */

/** Stops the clock of the page once it is there, and forgets what it read. */
async function openWithStoppedClock(page: Page) {
  await page.clock.install({ time: new Date("2026-06-02T10:02:00Z") });
  await openConsole(page, "#/servers");
  await expect(serverRow(page, SFO)).toBeVisible();
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);
  await forgetRequests(page);
}

test("while connected, new metrics are announced and read once, not polled", async ({
  page,
}) => {
  await openWithStoppedClock(page);
  await page.clock.runFor(15_500);
  expect(await snapshots(page)).toEqual([]);

  await sendEvent(page, { type: "fleet_telemetry_invalidated" });
  await expect.poll(() => snapshots(page)).toEqual(["live"]);
  await page.clock.runFor(15_000);
  expect(await snapshots(page)).toEqual(["live"]);

  // One snapshot replaces all of these, and rules do not change on their own.
  for (const path of [
    "/api/v1/fleet/summary",
    "/api/v1/agents",
    "/api/v1/telemetry/rollups",
    "/api/v1/telemetry/network-rates",
    "/api/v1/telemetry/tunnels",
    "/api/v1/fleet-alert-policies",
    "/api/v1/fleet-alert-notification-channels",
    "/api/v1/webhook-rules",
    "/api/v1/webhook-deliveries",
    "/api/v1/vps-rules",
  ]) {
    expect(await readsOf(page, path), path).toEqual([]);
  }

  // Once a minute everything is read, in case an event was missed.
  await page.clock.runFor(30_000);
  await expect.poll(() => snapshots(page)).toEqual(["live", "full"]);
});

test("one reason is told once, however much could not be read", async ({
  page,
}) => {
  await page.clock.install({ time: new Date("2026-06-02T10:02:00Z") });
  await openConsole(page, `#/server/${SFO}`);
  await expect(page.getByRole("heading", { name: "About" })).toBeVisible();
  await answerWith(
    page,
    {
      method: "GET",
      path: /^\/api\/v1\/(fleet\/snapshot|monitoring\/cards)$/,
      times: 50,
    },
    {
      body: {
        error: "database_unavailable",
        message: "The database did not answer",
      },
      status: 503,
    },
  );
  // The server's own card is read every 15 seconds, the fleet when it changes.
  await page.clock.runFor(16_000);
  await sendEvent(page, { type: "fleet_telemetry_invalidated" });
  await expect(page.getByText("You see the last known state")).toBeVisible();
  await expect(page.getByText("The database did not answer")).toHaveCount(1);
});

test("a new connection reads what was missed, once", async ({ page }) => {
  await openWithStoppedClock(page);
  await page.evaluate(() =>
    (
      window as unknown as {
        __vpsmanTestWebSockets: Array<{ close: () => void }>;
      }
    ).__vpsmanTestWebSockets
      .at(-1)
      ?.close(),
  );
  await page.clock.runFor(1_100);
  await expect.poll(() => snapshots(page)).toEqual(["live"]);
  await page.clock.runFor(14_000);
  expect(await snapshots(page)).toEqual(["live"]);
});

test("without a connection the servers are read every 15 seconds", async ({
  page,
}) => {
  await openWithStoppedClock(page);
  await page.evaluate(() => {
    /** A connection that never opens. */
    class Stalled extends EventTarget {
      static CLOSED = 3;
      static CLOSING = 2;
      static CONNECTING = 0;
      static OPEN = 1;
      readyState = Stalled.CONNECTING;
      close() {
        this.readyState = Stalled.CLOSED;
      }
      send() {}
    }
    Object.defineProperty(window, "WebSocket", {
      configurable: true,
      value: Stalled,
    });
    (
      window as unknown as {
        __vpsmanTestWebSockets: Array<{ close: () => void }>;
      }
    ).__vpsmanTestWebSockets
      .at(-1)
      ?.close();
  });
  await page.clock.runFor(15_100);
  await expect.poll(() => snapshots(page)).toEqual(["live"]);
});
