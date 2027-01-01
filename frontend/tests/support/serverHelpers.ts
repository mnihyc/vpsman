import { expect, type Locator, type Page } from "@playwright/test";
import { installConsoleApiMock } from "./consoleLayoutFixtures";
import {
  fillUnlockDialog,
  waitForConsoleShell,
  waitForPageReady,
} from "./consoleNavigation";

export { goTo } from "./consoleNavigation";

export type MockOptions = NonNullable<
  Parameters<typeof installConsoleApiMock>[1]
>;

/** Opens an address of the signed-in console on the mock API. */
export async function openConsole(
  page: Page,
  address: string,
  options: MockOptions = {},
) {
  await installConsoleApiMock(page, { storedAuthSession: true, ...options });
  await visit(page, address);
}

/** Loads the console at an address, on a mock that is there already. */
export async function visit(page: Page, address: string) {
  await page.goto(`/${address}`);
  await waitForConsoleShell(page);
  await waitForPageReady(page);
}

/** Loads the console again where it is. */
export async function reload(page: Page) {
  await page.reload();
  await waitForConsoleShell(page);
  await waitForPageReady(page);
}

/* The list -------------------------------------------------------------------- */

export function serverGrid(page: Page): Locator {
  return page.getByRole("group", { name: "Servers data grid" });
}

export function serverRow(page: Page, id: string): Locator {
  return serverGrid(page).locator(`[data-row-id="${id}"]`);
}

/** The number of servers in a state, which is also the filter for it. */
export function stateTile(page: Page, label: string): Locator {
  return page
    .getByRole("group", { name: "Show servers" })
    .getByRole("button", { name: new RegExp(`${label}$`) });
}

/** The servers in the order they are shown in. */
export function shownServers(page: Page): Promise<string[]> {
  return serverGrid(page)
    .locator("[data-row-id]")
    .evaluateAll((rows) =>
      rows.map((row) => row.getAttribute("data-row-id") ?? ""),
    );
}

export async function selectServers(page: Page, ids: readonly string[]) {
  for (const id of ids) {
    await serverRow(page, id).getByRole("checkbox").first().check();
  }
}

/** Opens the bar's menu of actions that did not get a button of their own. */
export async function openSelectionMenu(page: Page): Promise<Locator> {
  await page
    .getByRole("toolbar", { name: "Selection" })
    .getByRole("button", { exact: true, name: "More" })
    .click();
  return page.getByRole("menu");
}

export async function chooseForSelection(page: Page, action: string) {
  const menu = await openSelectionMenu(page);
  await menu.getByRole("menuitem", { name: action }).click();
}

/** Chooses from the "…" menu of one server in the list. */
export async function chooseForServer(page: Page, id: string, action: string) {
  await serverRow(page, id)
    .getByRole("button", { name: /^Actions for / })
    .click();
  await page.getByRole("menuitem", { exact: true, name: action }).click();
}

/** Chooses from the "Actions" menu on a server's own page. */
export async function chooseOnServerPage(page: Page, action: string) {
  await page.getByRole("button", { exact: true, name: "Actions" }).click();
  await page.getByRole("menuitem", { name: action }).click();
}

/** Actions ask for the unlock themselves and then go on. */
export async function unlockAndGoOn(page: Page) {
  await fillUnlockDialog(page);
}

/* What the console has sent ------------------------------------------------------ */

type Recorded = Record<string, unknown>;

/** Requests the mock keeps under a name, such as "agentDeletes". */
export function sent<T = Recorded>(page: Page, name: string): Promise<T[]> {
  return page.evaluate(
    (key) =>
      (window as unknown as { __vpsmanTestRequests: Record<string, unknown[]> })
        .__vpsmanTestRequests[key] as never,
    name,
  );
}

type Tracked = { method: string; url: string };

/** Every read of a path so far, as its query string. */
export function readsOf(page: Page, path: string): Promise<string[]> {
  return page.evaluate(
    (wanted) =>
      (
        (window as typeof window & { __vpsmanFetchRequests?: Tracked[] })
          .__vpsmanFetchRequests ?? []
      ).flatMap(({ method, url }) => {
        const { pathname, search } = new URL(url, window.location.href);
        return method === "GET" && pathname === wanted ? [search] : [];
      }),
    path,
  );
}

/** Every request so far, such as "GET /api/v1/jobs", in the order they left. */
export function askedFor(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    (
      (window as typeof window & { __vpsmanFetchRequests?: Tracked[] })
        .__vpsmanFetchRequests ?? []
    ).map(
      ({ method, url }) =>
        `${method} ${new URL(url, window.location.href).pathname}`,
    ),
  );
}

export async function forgetRequests(page: Page) {
  await page.evaluate(() => {
    (
      window as typeof window & { __vpsmanFetchRequests?: Tracked[] }
    ).__vpsmanFetchRequests = [];
  });
}

/** Signed by the console, and never with the raw envelope beside it. */
export function expectSigned(request: unknown) {
  const { envelope, envelopes } = request as Recorded;
  expect(envelope).toBeUndefined();
  expect(envelopes).toBeUndefined();
  signatureOf(request);
}

export function signatureOf(request: unknown): string {
  const { privilege_assertion: assertion } = request as {
    privilege_assertion?: { assertion_hex?: string } | null;
  };
  expect(assertion?.assertion_hex).toMatch(/^[0-9a-f]+$/);
  return String(assertion?.assertion_hex);
}

/* Live events ------------------------------------------------------------------- */

export async function sendEvent(page: Page, event: Recorded) {
  await page.evaluate((message) => {
    (
      window as typeof window & { __vpsmanTestWebSockets: EventTarget[] }
    ).__vpsmanTestWebSockets
      .at(-1)
      ?.dispatchEvent(
        new MessageEvent("message", { data: JSON.stringify(message) }),
      );
  }, event);
}

/** What the inventory says right now, as the event that announces it. */
export function fleetSnapshotEvent(page: Page): Promise<Recorded> {
  return page.evaluate(async () => {
    const [summary, agents] = await Promise.all(
      ["/api/v1/fleet/summary", "/api/v1/agents"].map(async (path) =>
        (await fetch(path)).json(),
      ),
    );
    return { agents, summary, type: "fleet_snapshot" };
  });
}

export function toast(page: Page): Locator {
  return page.getByRole("region", { name: "Notifications" });
}
