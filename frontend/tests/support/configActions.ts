import { expect, test, type Locator, type Page } from "@playwright/test";
import { installConsoleApiMock } from "./consoleLayoutFixtures";
import { fillUnlockDialog, waitForConsoleShell } from "./consoleNavigation";

type MockOptions = Parameters<typeof installConsoleApiMock>[1];

/** What these pages do is the same on every width; how they look has own tests. */
export function onlyPhoneTestsOnPhones() {
  test.beforeEach(({ isMobile }, { title }) => {
    test.skip(isMobile && !title.endsWith("on a phone"), "the same on every width");
  });
}

/**
 * Opens one address of the console with the mock behind it. `prepare` runs
 * between the two, for scripts that have to be in place on the first load.
 */
export async function openConsoleAt(
  page: Page,
  hash: string,
  options: MockOptions = {},
  prepare?: () => Promise<void>,
) {
  await installConsoleApiMock(page, { storedAuthSession: true, ...options });
  await prepare?.();
  await page.goto(`/${hash}`);
  // The first page of a file starts a browser as well, which takes its time.
  await waitForConsoleShell(page, 40_000);
}

/** Opens "Change settings" with servers chosen, as the server lists do. */
export async function openChangeFor(
  page: Page,
  expression: string,
  /** What follows in the address, for example "/text" or "/preset-<id>". */
  kind = "",
  options: MockOptions = {},
  prepare?: () => Promise<void>,
) {
  await page.addInitScript((value) => {
    const key = "vpsman.config.bulk.selectorExpression";
    // Only the first load; what the person chooses later has to survive.
    if (sessionStorage.getItem("test.servers.chosen")) return;
    sessionStorage.setItem("test.servers.chosen", "yes");
    localStorage.setItem(key, value);
  }, expression);
  await openConsoleAt(page, `#/config/change${kind}`, options, prepare);
}

export async function goTo(page: Page, hash: string) {
  await page.evaluate((next) => {
    window.location.hash = next;
  }, hash);
}

type SentRequest = { body: Record<string, unknown>; pathname: string };

/** What the page has sent so far, by the name the mock files it under. */
export async function sent<T = SentRequest>(
  page: Page,
  name: string,
): Promise<T[]> {
  return page.evaluate(
    (key) =>
      (
        window as unknown as { __vpsmanTestRequests: Record<string, unknown[]> }
      ).__vpsmanTestRequests[key] as never,
    name,
  );
}

/** Confirms the open review and unlocks the console when it asks for it. */
export async function confirmAndUnlock(
  page: Page,
  dialog: Locator,
  button: RegExp | string,
) {
  await dialog.getByRole("button", { name: button }).click();
  await fillUnlockDialog(page);
}

/** Holds back every matching request until `release` is called. */
export async function holdRequests(
  page: Page,
  path: string,
  { fromTheStart = false } = {},
) {
  const install = (part: string) => {
    const state = window as unknown as {
      heldRequests: Array<() => void>;
      releaseHeldRequests: () => void;
    };
    state.heldRequests = [];
    const send = window.fetch.bind(window);
    let holding = true;
    window.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (holding && url.includes(part)) {
        await new Promise<void>((resolve) => state.heldRequests.push(resolve));
      }
      return send(input, init);
    };
    state.releaseHeldRequests = () => {
      holding = false;
      for (const release of state.heldRequests.splice(0)) release();
    };
  };
  if (fromTheStart) await page.addInitScript(install, path);
  else await page.evaluate(install, path);
  return {
    release: () =>
      page.evaluate(() =>
        (
          window as unknown as { releaseHeldRequests: () => void }
        ).releaseHeldRequests(),
      ),
    waiting: (count = 1) =>
      expect
        .poll(() =>
          page.evaluate(
            () =>
              (window as unknown as { heldRequests: unknown[] }).heldRequests
                .length,
          ),
        )
        .toBe(count),
  };
}

/**
 * Changes what the mock answers for one path, from the first load on. Fields
 * of `change` replace those of the answer, a list replaces all of it; `status`
 * turns it into a refusal.
 */
export async function changeAnswer(
  page: Page,
  path: string,
  {
    change = {},
    status = 200,
  }: { change?: Record<string, unknown> | unknown[]; status?: number },
) {
  await page.addInitScript(
    ({ change: changes, part, status: code }) => {
      const merge = (base: unknown, over: unknown): unknown =>
        base &&
        over &&
        typeof base === "object" &&
        typeof over === "object" &&
        !Array.isArray(base) &&
        !Array.isArray(over)
          ? Object.fromEntries(
              [...new Set([...Object.keys(base), ...Object.keys(over)])].map(
                (key) => [
                  key,
                  key in over
                    ? merge(
                        (base as Record<string, unknown>)[key],
                        (over as Record<string, unknown>)[key],
                      )
                    : (base as Record<string, unknown>)[key],
                ],
              ),
            )
          : over;
      const send = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (!url.includes(part)) return send(input, init);
        const answer =
          code === 200
            ? merge(await (await send(input, init)).json(), changes)
            : { error: "unavailable", ...changes };
        return new Response(JSON.stringify(answer), {
          headers: { "Content-Type": "application/json" },
          status: code,
        });
      };
    },
    { change, part: path, status },
  );
}

/** Collects the addresses the page asks for, from the first load on. */
export async function recordUrls(page: Page, path: string) {
  await page.addInitScript((part) => {
    const seen: string[] = [];
    (window as unknown as { askedUrls: string[] }).askedUrls = seen;
    const send = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes(part)) seen.push(url);
      return send(input, init);
    };
  }, path);
  return () =>
    page.evaluate(
      () => (window as unknown as { askedUrls: string[] }).askedUrls,
    );
}
