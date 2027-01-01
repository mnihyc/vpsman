import { expect, test, type Page } from "@playwright/test";
import {
  button,
  chooseForRow,
  dialog,
  list,
  requestsTo,
  row,
  RULE,
  searchFor,
} from "./support/alertHelpers";
import { nextFrames } from "./support/requestGate";
import {
  forgetRequests,
  goTo,
  openConsole,
  readsOf,
  sendEvent,
  sent,
  toast,
} from "./support/serverHelpers";

/**
 * What the lists read, and which answer wins. One-time alerts have a feed of
 * their own: a sync for the newest ones, and pages for older ones.
 */

const CURRENT = "Current alerts";
const RULES = "Alert rules";
const BACKUP = "fleet-alert-backup-agent-sfo-01";
const OLDER = "fleet-alert-event-review-200";
const FEED = {
  page: "/api/v1/fleet-alert-events",
  sync: "/api/v1/fleet-alert-events/sync",
};

test.beforeEach(({ isMobile }) => {
  test.skip(isMobile, "what is read does not depend on the screen");
});

type Gate = {
  hold: (kind: string, skip?: number) => void;
  release: () => void;
  state: () => { held: string | null; seen: Record<string, number> };
};
type GateWindow = typeof window & { __alertGate: Gate };

/**
 * Stops one answer after the control plane has given it and before the console
 * sees it, so that something else can happen in between.
 */
async function gateAnswers(page: Page, addresses: Record<string, string>) {
  await page.evaluate((kinds) => {
    const before = window.fetch.bind(window);
    const wanted = Object.entries(kinds).map(
      ([kind, address]) => [kind, new URL(address, window.location.href)] as const,
    );
    const seen = Object.fromEntries(wanted.map(([kind]) => [kind, 0]));
    let held: string | null = null;
    let next: { kind: string; skip: number } | null = null;
    let release: (() => void) | null = null;
    (window as GateWindow).__alertGate = {
      hold: (kind, skip = 0) => {
        next = { kind, skip };
      },
      release: () => release?.(),
      state: () => ({ held, seen: { ...seen } }),
    };
    window.fetch = async (input, init) => {
      const url = new URL(
        input instanceof Request ? input.url : String(input),
        window.location.href,
      );
      const answer = await before(input, init);
      const kind = wanted.find(
        ([, address]) =>
          address.pathname === url.pathname &&
          [...address.searchParams].every(
            ([name, value]) => url.searchParams.get(name) === value,
          ),
      )?.[0];
      if (!kind) return answer;
      seen[kind] += 1;
      if (next?.kind !== kind) return answer;
      if (next.skip > 0) {
        next.skip -= 1;
        return answer;
      }
      next = null;
      held = kind;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      release = null;
      held = null;
      return answer;
    };
  }, addresses);
  return {
    hold: (kind: string, skip = 0) =>
      page.evaluate(
        ([wanted, count]) =>
          (window as GateWindow).__alertGate.hold(wanted, count),
        [kind, skip] as const,
      ),
    release: () =>
      page.evaluate(() => (window as GateWindow).__alertGate.release()),
    state: () =>
      page.evaluate(() => (window as GateWindow).__alertGate.state()),
  };
}

/** The full snapshots that were read since the last `forgetRequests`. */
async function fullSnapshots(page: Page): Promise<number> {
  const reads = await readsOf(page, "/api/v1/fleet/snapshot");
  return reads.filter((query) => query.includes("mode=full")).length;
}

test("closing alerts uses the answer and reads nothing again", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/acknowledged");
  await chooseForRow(page, CURRENT, BACKUP, "Close");
  const question = dialog(page, 'Close "Backup request failed"?');
  await question.getByRole("textbox").fill("Replacement backup verified.");
  await forgetRequests(page);
  await button(question, "Close alert").click();
  await expect(row(page, CURRENT, BACKUP)).toHaveCount(0);
  await goTo(page, "#/alerts/history");
  await expect(row(page, "Alert history", BACKUP)).toContainText(
    "Replacement backup verified.",
  );
  expect(await fullSnapshots(page)).toBe(0);
  expect(await requestsTo(page, "/api/v1/fleet-alerts/resolve")).toEqual([
    "POST",
  ]);
});

test("an answer from before a change cannot take the change back", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/all");
  const alert = row(page, CURRENT, BACKUP);
  const isOpen = () => expect(button(alert, /^Acknowledge: /)).toBeVisible();
  await expect(alert).toContainText("Acknowledged");
  const gate = await gateAnswers(page, FEED);
  /** Coming back to the alerts asks for the newest ones; that answer waits. */
  const comeBack = async () => {
    await gate.hold("sync");
    await goTo(page, "#/servers");
    await goTo(page, "#/alerts/all");
    await expect.poll(gate.state).toMatchObject({ held: "sync" });
    return (await gate.state()).seen.sync;
  };

  let sync = await comeBack();
  await chooseForRow(page, CURRENT, BACKUP, "Reopen");
  await isOpen();
  await gate.hold("sync");
  await gate.release();
  // The late answer is dropped, and one new one is asked for.
  sync += 1;
  await expect.poll(gate.state).toMatchObject({ held: "sync", seen: { sync } });
  await nextFrames(page);
  await isOpen();
  await gate.release();
  await expect.poll(gate.state).toMatchObject({ held: null, seen: { sync } });
  await isOpen();

  sync = await comeBack();
  await chooseForRow(page, CURRENT, BACKUP, "Close");
  const question = dialog(page, 'Close "Backup request failed"?');
  await question.getByRole("textbox").fill("Replacement backup verified.");
  await button(question, "Close alert").click();
  await expect(alert).toHaveCount(0);
  await gate.hold("sync");
  await gate.release();
  sync += 1;
  await expect.poll(gate.state).toMatchObject({ held: "sync", seen: { sync } });
  await nextFrames(page);
  await expect(alert).toHaveCount(0);
  await gate.release();
  await expect.poll(gate.state).toMatchObject({ held: null, seen: { sync } });
  await expect(alert).toHaveCount(0);
});

test("older pages that were asked for before a change are dropped", async ({
  page,
}) => {
  // More than 400 alerts are drawn again after every step.
  test.slow();
  await openConsole(page, "#/alerts/all", {
    fleetAlertEventReviewSaturated: true,
    fleetAlertEventReviewSaturatedCount: 401,
  });
  const grid = list(page, CURRENT);
  const loadOlder = button(grid, "Load older");
  await grid.getByLabel("Current alerts: rows per page").selectOption("500");
  await loadOlder.click();
  const older = row(page, CURRENT, OLDER);
  await expect(older).toBeVisible();
  const gate = await gateAnswers(page, FEED);

  await gate.hold("page");
  await loadOlder.click();
  await expect.poll(gate.state).toMatchObject({ held: "page", seen: { page: 1 } });
  await button(older, /^Acknowledge: /).click();
  await expect(older).toContainText("Acknowledged");
  await gate.hold("sync");
  await gate.release();
  await expect.poll(gate.state).toMatchObject({ held: "sync" });
  const { sync } = (await gate.state()).seen;
  await nextFrames(page);
  await expect(older).toContainText("Acknowledged");
  await expect(row(page, CURRENT, "fleet-alert-event-review-400")).toHaveCount(
    0,
  );
  await gate.release();
  await expect.poll(gate.state).toMatchObject({ held: null });

  // The same for the pages a search reads.
  await gate.hold("page", 1);
  await searchFor(page, CURRENT, "Older incident beyond snapshot cap");
  await expect.poll(gate.state).toMatchObject({ held: "page", seen: { page: 3 } });
  await expect(grid).toContainText("Searching older alerts, 200 checked");
  await chooseForRow(page, CURRENT, OLDER, "Reopen");
  await expect(button(older, /^Acknowledge: /)).toBeVisible();
  await gate.hold("sync");
  await gate.release();
  await expect
    .poll(gate.state)
    .toMatchObject({ held: "sync", seen: { sync: sync + 1 } });
  await nextFrames(page);
  await expect(button(older, /^Acknowledge: /)).toBeVisible();
  await searchFor(page, CURRENT, "");
  await gate.release();
  await expect.poll(gate.state).toMatchObject({ held: null });
});

test("a search reaches older alerts, and what ended elsewhere disappears", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/all", {
    fleetAlertEventReviewRefreshAddsNew: true,
    fleetAlertEventReviewSaturated: true,
  });
  const grid = list(page, CURRENT);
  await expect(grid.locator("[data-row-id]").first()).toBeVisible();
  await expect(row(page, CURRENT, OLDER)).toHaveCount(0);
  await searchFor(page, CURRENT, "Older incident beyond snapshot cap");
  await expect(row(page, CURRENT, OLDER)).toBeVisible();
  await searchFor(page, CURRENT, "");
  await button(grid, "Load older").click();
  await expect(button(grid, "Load older")).toHaveCount(0);

  // All of them are loaded now, so a search has nothing left to ask for.
  await searchFor(page, CURRENT, "Paged terminal incident 000");
  await expect(
    row(page, CURRENT, "fleet-alert-event-review-000"),
  ).toContainText("Acknowledged");
  await searchFor(page, CURRENT, "");
  const reads = () =>
    sent<{
      cursor?: string | null;
      kind: "older" | "sync";
      known_alert_ids?: string[];
    }>(page, "fleetAlertEventReviews");
  const first = await reads();
  expect(first[0]).toEqual({ kind: "sync", known_alert_ids: [] });
  expect(first.filter(({ kind }) => kind === "older")).toEqual([
    { cursor: "fixture-event-cursor:200", kind: "older" },
    { cursor: "fixture-event-cursor:200", kind: "older" },
  ]);

  await page.evaluate(() =>
    (
      window as unknown as {
        __vpsmanTriggerFleetAlertExternalChange: () => void;
      }
    ).__vpsmanTriggerFleetAlertExternalChange(),
  );
  await goTo(page, "#/servers");
  await goTo(page, "#/alerts/all");
  await searchFor(page, CURRENT, "New incident after review reached end");
  await expect(
    row(page, CURRENT, "fleet-alert-new-after-review-end"),
  ).toBeVisible();
  await searchFor(page, CURRENT, "Older incident beyond snapshot cap");
  await expect(grid).toContainText("No matching alerts");
  await expect(row(page, CURRENT, OLDER)).toHaveCount(0);

  // Coming back asks once what is new and what became of the known ones.
  expect((await reads()).slice(first.length)).toEqual([
    { kind: "sync", known_alert_ids: expect.arrayContaining([OLDER]) },
  ]);
});

test("a switched rule and a snapshot cannot overwrite each other", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/rules");
  const rule = row(page, RULES, RULE.offline).getByRole("switch");
  const other = row(page, RULES, RULE.traffic).getByRole("switch");
  await expect(rule).toHaveAttribute("aria-checked", "true");
  await forgetRequests(page);
  const gate = await gateAnswers(page, {
    change: "/api/v1/fleet-alert-policies/bulk-mutate",
    snapshot: "/api/v1/fleet/snapshot?mode=full",
  });
  const somethingHappens = () => sendEvent(page, { type: "agent_updated" });

  // A snapshot from before the change arrives after it.
  await gate.hold("snapshot");
  await somethingHappens();
  await expect.poll(gate.state).toMatchObject({ held: "snapshot" });
  await rule.click();
  await expect(rule).toHaveAttribute("aria-checked", "false");
  await gate.release();
  await expect.poll(gate.state).toMatchObject({ held: null });
  await nextFrames(page);
  await expect(rule).toHaveAttribute("aria-checked", "false");
  await expect(other).toHaveAttribute("aria-checked", "true");

  // A snapshot from after the change arrives before its answer.
  await rule.click();
  await expect(rule).toHaveAttribute("aria-checked", "true");
  await gate.hold("change");
  await rule.click();
  await expect
    .poll(gate.state)
    .toMatchObject({ held: "change", seen: { change: 3 } });
  await somethingHappens();
  await expect(rule).toHaveAttribute("aria-checked", "false");
  await gate.release();
  await expect.poll(gate.state).toMatchObject({ held: null });
  await nextFrames(page);
  await expect(rule).toHaveAttribute("aria-checked", "false");
  await expect(other).toHaveAttribute("aria-checked", "true");
  expect(await readsOf(page, "/api/v1/fleet-alert-policies")).toEqual([]);
});

test("sent messages are listed from the answer, the newest 200", async ({
  page,
}) => {
  await openConsole(page, "#/alerts/notifications/manual");
  await expect(button(page, "Send now")).toBeVisible();
  await page.evaluate(() => {
    const before = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const answer = await before(input, init);
      const url = new URL(
        input instanceof Request ? input.url : String(input),
        window.location.href,
      );
      if (url.pathname !== "/api/v1/fleet-alert-notifications/dispatch") {
        return answer;
      }
      const [template] = (await answer.json()) as Array<
        Record<string, unknown>
      >;
      const start = Date.parse("2026-08-31T00:00:00Z");
      return new Response(
        JSON.stringify(
          Array.from({ length: 201 }, (_, index) => ({
            ...template,
            created_at: new Date(start + index * 1_000).toISOString(),
            id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
            target: `https://receiver-${String(index).padStart(3, "0")}.example/`,
          })),
        ),
        { headers: answer.headers, status: answer.status },
      );
    };
  });
  await forgetRequests(page);

  await button(page, "Send now").click();
  await button(dialog(page, "Send current alerts"), "Send 201 messages").click();
  await expect(toast(page)).toContainText("201 messages are on the way");
  await expect(page).toHaveURL(/#\/alerts\/notifications\/log$/);
  await expect(list(page, "Messages")).toContainText(
    "The newest 200 of each kind",
  );
  await searchFor(page, "Messages", "receiver-200");
  await expect(list(page, "Messages").locator("[data-row-id]")).toHaveCount(1);
  await searchFor(page, "Messages", "receiver-000");
  await expect(list(page, "Messages")).toContainText("No matching messages");
  expect(await readsOf(page, "/api/v1/fleet-alert-notifications")).toEqual([]);
  expect(await fullSnapshots(page)).toBe(0);
});
