import { expect, test, type Locator } from "@playwright/test";
import { routeForPage, routeHash, SECTIONS } from "../src/console/routes";
import { goTo, openAt } from "./support/runHelpers";

/** What the lists offer for their rows follows the same rules everywhere. */

/** Every list whose rows can be ticked. */
const TICKED = [
  "servers",
  "servers.cards",
  "network.tunnels",
  "network.forwarding",
  "alerts",
  "alerts.rules",
  "alerts.notifications",
  "alerts.manual",
  "alerts.log",
  "remote.transfers",
  "jobs",
  "jobs.artifacts",
  "automation",
  "automation.os",
  "automation.agent",
  "backups",
  "backups.history",
  "config",
  "config.traffic",
  "activity",
  "settings.team",
  "settings.sessions",
  "settings.maintenance",
  "settings.retention",
];

/** Buttons by their words, entries of a menu without their explanation. */
const words = (buttons: Locator) =>
  buttons.evaluateAll((all) =>
    all.map((button) => {
      const label = button.querySelector(".menuItemText > span") ?? button;
      return button.getAttribute("aria-label") ?? label.textContent!.trim();
    }),
  );

test("a ticked row offers each of its actions once, by the same words", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the actions do not depend on the width");
  test.setTimeout(180_000);
  await openAt(page, "#/home");
  const pages = SECTIONS.flatMap((section) => section.pages);
  const bar = page.getByRole("toolbar", { name: "Selection" });
  const entries = page.getByRole("menuitem");
  for (const id of TICKED) {
    const target = pages.find((candidate) => candidate.id === id)!;
    await goTo(page, routeHash(routeForPage(target)));
    const row = page
      .locator("main [data-row-id]")
      .filter({ has: page.locator("input[type=checkbox]") })
      .first();
    await expect(row, id).toBeVisible();
    await row.hover();

    const quick = await words(row.locator(".gridRowActions button"));
    const menu = row.getByRole("button", { name: /^Actions for / });
    let own: string[] = [];
    if (await menu.count()) {
      await menu.click();
      await expect(entries.first()).toBeVisible();
      own = await words(entries);
      await page.keyboard.press("Escape");
      await expect(entries).toHaveCount(0);
      // The pencil stands at the same place in every list, beside the menu.
      const buttons = quick.slice(0, -1).map((name) => name.split(":")[0]);
      if (buttons.includes("Edit")) expect(buttons.at(-1), id).toBe("Edit");
    }

    await row.locator("input[type=checkbox]").first().check();
    const more = bar.getByRole("button", { exact: true, name: "More" });
    const offered = await words(bar.getByRole("button"));
    if (await more.count()) {
      await more.click();
      await expect(entries.first()).toBeVisible();
      offered.push(...(await words(entries)));
      await page.keyboard.press("Escape");
      await expect(entries).toHaveCount(0);
    }
    expect(offered, id).toEqual(expect.arrayContaining(own));
    expect(offered, id).toEqual([...new Set(offered)]);
    expect(
      [...offered, ...quick].filter((name) => /…|\.\.\./.test(name)),
      id,
    ).toEqual([]);
    // Something can be done with it, or it says why not.
    expect(
      offered.filter((name) => !/^(Clear|Select) /.test(name)),
      id,
    ).not.toEqual([]);
    await bar.getByRole("button", { name: "Clear the selection" }).click();
  }
});
