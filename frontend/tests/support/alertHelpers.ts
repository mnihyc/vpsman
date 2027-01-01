import { expect, type Locator, type Page } from "@playwright/test";

/** What the mock has stored. */
export const RULE = {
  offline: "abababab-1111-4111-8111-111111111111",
  traffic: "fbfbfbfb-1111-4111-8111-111111111111",
};
export const WEBHOOK = {
  alerts: "fefefefe-2222-4222-8222-222222222222",
  timer: "fefefefe-1111-4111-8111-111111111111",
};
export const DESTINATION = "fcfcfcfc-1111-4111-8111-111111111111";

export type AlertList =
  | "Alert history"
  | "Alert rules"
  | "Current alerts"
  | "Destinations"
  | "Messages"
  | "Webhooks";

export function list(page: Page, title: AlertList): Locator {
  return page.getByRole("group", { name: `${title} data grid` });
}

export function row(page: Page, title: AlertList, id: string): Locator {
  return list(page, title).locator(`[data-row-id="${id}"]`);
}

/** The ids of the rows in the order they are shown in. */
export function shownRows(page: Page, title: AlertList): Promise<string[]> {
  return list(page, title)
    .locator("[data-row-id]")
    .evaluateAll((rows) =>
      rows.map((entry) => entry.getAttribute("data-row-id") ?? ""),
    );
}

export function search(page: Page, title: AlertList): Locator {
  return list(page, title).getByRole("combobox", { name: /^Search / });
}

/** Types a search and closes the suggestions, which lie over the first rows. */
export async function searchFor(page: Page, title: AlertList, text: string) {
  await search(page, title).fill(text);
  await search(page, title).press("Escape");
}

/** One of the filters above a list, such as "Severity". */
export function filter(page: Page, title: AlertList, name: string): Locator {
  return list(page, title).getByRole("combobox", { exact: true, name });
}

/** One of the views above a list, such as "Muted" or "Failed". */
export function view(page: Page, name: string): Locator {
  return page
    .getByRole("group", { exact: true, name: "Show" })
    .getByRole("button", { name: new RegExp(`^${name}`) });
}

export async function selectRows(
  page: Page,
  title: AlertList,
  ids: readonly string[],
) {
  for (const id of ids) await row(page, title, id).getByRole("checkbox").check();
}

export function selectionBar(page: Page): Locator {
  return page.getByRole("toolbar", { name: "Selection" });
}

/** An action of the bar over selected rows; some of them are under "More". */
export async function chooseForSelection(page: Page, action: string) {
  const bar = selectionBar(page);
  await expect(bar).toBeVisible();
  const button = bar.getByRole("button", { exact: true, name: action });
  if ((await button.count()) > 0) {
    await button.click();
    return;
  }
  await bar.getByRole("button", { exact: true, name: "More" }).click();
  await page.getByRole("menuitem", { exact: true, name: action }).click();
}

/** An action from the "…" menu of one row. */
export async function chooseForRow(
  page: Page,
  title: AlertList,
  id: string,
  action: string,
) {
  await row(page, title, id)
    .getByRole("button", { name: /^Actions for / })
    .click();
  await page.getByRole("menuitem", { exact: true, name: action }).click();
}

export function dialog(page: Page, name: RegExp | string): Locator {
  return page.getByRole("dialog", { name });
}

export function button(scope: Locator | Page, name: RegExp | string): Locator {
  return scope.getByRole("button", { exact: true, name });
}

/** Opens a folded part, such as "Signature" or "Technical details". */
export async function unfold(scope: Locator, label: string) {
  await scope
    .locator("summary")
    .filter({ hasText: new RegExp(`^${label}`) })
    .click();
}

/** Two clicks before the page can draw anything: what a double click does. */
export async function clickTwice(target: Locator) {
  await expect(target).toBeEnabled();
  await target.evaluate((element) => {
    (element as HTMLElement).click();
    (element as HTMLElement).click();
  });
}

type Tracked = { method: string; url: string };

/** Every request that was sent to a path so far, whatever its method. */
export function requestsTo(page: Page, path: string): Promise<string[]> {
  return page.evaluate(
    (wanted) =>
      (
        (window as typeof window & { __vpsmanFetchRequests?: Tracked[] })
          .__vpsmanFetchRequests ?? []
      ).flatMap(({ method, url }) =>
        new URL(url, window.location.href).pathname === wanted ? [method] : [],
      ),
    path,
  );
}

/** Refuses the next change sent to a path. It is recorded, but changes nothing. */
export async function refuseOnce(
  page: Page,
  path: string,
  recordedAs: string,
  answer: { error: string; message: string; status: number },
) {
  await page.evaluate(
    ([wanted, name, { status, ...body }]) => {
      const recorder = window as unknown as {
        __vpsmanFetchRequests: Tracked[];
        __vpsmanTestRequests: Record<string, unknown[]>;
      };
      const before = window.fetch;
      let used = false;
      window.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (
          used ||
          init?.method !== "POST" ||
          new URL(url, window.location.href).pathname !== wanted
        ) {
          return before.call(window, input, init);
        }
        used = true;
        recorder.__vpsmanFetchRequests.push({ method: "POST", url });
        recorder.__vpsmanTestRequests[name].push(
          JSON.parse(String(init.body)),
        );
        return new Response(JSON.stringify(body), {
          headers: { "content-type": "application/json" },
          status,
        });
      };
    },
    [path, recordedAs, answer] as const,
  );
}
