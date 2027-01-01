import { expect, type Locator, type Page } from "@playwright/test";
import { tunnelPlans } from "./consoleLayoutFixtures";
import { fillUnlockDialog } from "./consoleNavigation";
import type { SubmittedJob } from "./runHelpers";
import { sent } from "./serverHelpers";
import type { VpsRuleValueRecord } from "../../src/types";

export const SFO = "agent-sfo-01";
export const FRA = "agent-fra-02";
export const NYC = "agent-nyc-03";

/** A GRE tunnel that vpsman runs, with a routing cost to approve. */
export const GRE = tunnelPlans[0];
/** An OpenVPN tunnel that vpsman only watches. */
export const WATCHED = tunnelPlans[1];

export type NetworkList =
  | "Adapters"
  | "Forwarding rules"
  | "Test results"
  | "Tunnels";

export function grid(page: Page, title: NetworkList): Locator {
  return page.getByRole("group", { name: `${title} data grid` });
}

export function row(page: Page, title: NetworkList, id: string): Locator {
  return grid(page, title).locator(`[data-row-id="${id}"]`);
}

/** Exactly these rows, in this order, once the list has loaded. */
export async function expectRows(
  page: Page,
  title: NetworkList,
  ids: readonly string[],
) {
  await expect
    .poll(() =>
      grid(page, title)
        .locator("[data-row-id]")
        .evaluateAll((rows) =>
          rows.map((element) => element.getAttribute("data-row-id")),
        ),
    )
    .toEqual(ids);
}

/** Moves to another page of the area the way people do. */
export async function openFromSidebar(page: Page, area: string, name: string) {
  await page
    .getByRole("list", { exact: true, name: area })
    .getByRole("link", { exact: true, name })
    .click();
}

/** The search box of a list. */
export function searchBox(page: Page, title: NetworkList): Locator {
  return grid(page, title).getByRole("combobox", { name: /^Search / });
}

/** Searches a list and closes the suggestions, which lie over the rows. */
export async function searchFor(page: Page, title: NetworkList, words: string) {
  await searchBox(page, title).fill(words);
  await searchBox(page, title).blur();
}

/** An action that stands in the row itself, such as "Edit". */
export function quickAction(
  page: Page,
  title: NetworkList,
  id: string,
  action: string,
): Locator {
  return row(page, title, id).getByRole("button", {
    name: new RegExp(`^${action}: `),
  });
}

/** Opens the "…" menu of one row. */
export async function openRowMenu(
  page: Page,
  title: NetworkList,
  id: string,
): Promise<Locator> {
  await row(page, title, id)
    .getByRole("button", { name: /^Actions for / })
    .click();
  return page.getByRole("menu");
}

export async function chooseForRow(
  page: Page,
  title: NetworkList,
  id: string,
  action: string,
) {
  const menu = await openRowMenu(page, title, id);
  await menu.getByRole("menuitem", { exact: true, name: action }).click();
}

export async function selectRows(
  page: Page,
  title: NetworkList,
  ids: readonly string[],
) {
  for (const id of ids) {
    await row(page, title, id).getByRole("checkbox").first().check();
  }
}

export function selectionBar(page: Page): Locator {
  return page.getByRole("toolbar", { name: "Selection" });
}

export async function chooseForSelection(page: Page, action: string) {
  const bar = selectionBar(page);
  const button = bar.getByRole("button", { exact: true, name: action });
  if (await button.isVisible()) {
    await button.click();
    return;
  }
  await bar.getByRole("button", { exact: true, name: "More" }).click();
  await page.getByRole("menuitem", { exact: true, name: action }).click();
}

/** Chooses from the "…" menu in the header of a tunnel's page. */
export async function chooseOnPage(page: Page, action: string) {
  await page.getByRole("button", { exact: true, name: "More actions" }).click();
  await page.getByRole("menuitem", { exact: true, name: action }).click();
}

export function dialog(page: Page, name: RegExp | string): Locator {
  return page.getByRole("dialog", { name });
}

export function button(scope: Locator | Page, name: RegExp | string): Locator {
  return scope.getByRole("button", { exact: true, name });
}

/**
 * A field by the start of its label: "(optional)" may follow, and the button
 * that explains the field is called "About ...".
 */
export function field(scope: Locator | Page, label: string): Locator {
  const start = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return scope.getByLabel(new RegExp(`^${start}`));
}

/** One of a few choices side by side, such as "IPv4 / IPv6 / Both". */
export function choice(
  scope: Locator | Page,
  label: string,
  option: RegExp | string,
): Locator {
  return scope
    .getByRole("group", { exact: true, name: label })
    .getByRole("button", { name: option });
}

/** Opens a folded part of a form, such as "Speed and limits". */
export async function unfold(scope: Locator | Page, title: string) {
  const fold = scope
    .locator("details")
    .filter({ has: scope.locator("summary").getByText(title, { exact: true }) });
  if ((await fold.getAttribute("open")) === null) {
    await fold.locator("summary").first().click();
  }
}

/** Picks a server in a search field, the way it is done with the keyboard. */
export async function pickServer(
  scope: Locator | Page,
  label: string,
  name: string,
) {
  const page = "page" in scope ? scope.page() : scope;
  const field = scope.getByRole("combobox", { exact: true, name: label });
  await field.click();
  await field.fill(name);
  await page.getByRole("option", { name: new RegExp(name) }).first().click();
  await expect(field).toHaveValue(new RegExp(name));
}

/** The console asks for the super password when a signature is needed. */
export async function unlockWhenAsked(page: Page) {
  await fillUnlockDialog(page);
}

export async function lastSent<T = Record<string, unknown>>(
  page: Page,
  name: string,
): Promise<T> {
  const all = await sent<T>(page, name);
  expect(all.length, `${name} has been sent`).toBeGreaterThan(0);
  return all[all.length - 1];
}

export function sentJobs(page: Page): Promise<SubmittedJob[]> {
  return sent<SubmittedJob>(page, "jobs");
}

/** Never the super password, in no request and in no form. */
export function expectNoSecrets(request: unknown) {
  expect(JSON.stringify(request)).not.toContain("local-super-password");
}

/** The speed a server is connected with, which a new tunnel starts from. */
export const tunnelPortSpeedRules: VpsRuleValueRecord[] = [
  {
    client_id: "agent-sfo-01",
    key: "network.port_speed",
    parsed_display: "1.5 Gbps",
    source_id: null,
    source_kind: "operator",
    state: "ok",
    updated_at: "2026-06-02T10:00:00Z",
    updated_by: "fixture-admin",
    validation_errors: [],
    value_json: { bps: 1_500_000_000, display: "1.5 Gbps" },
    value_raw: "1.5 Gbps",
  },
  {
    client_id: "agent-fra-02",
    key: "network.port_speed",
    parsed_display: "400 Mbps",
    source_id: null,
    source_kind: "operator",
    state: "ok",
    updated_at: "2026-06-02T10:00:00Z",
    updated_by: "fixture-admin",
    validation_errors: [],
    value_json: { bps: 400_000_000, display: "400 Mbps" },
    value_raw: "400 Mbps",
  },
];
