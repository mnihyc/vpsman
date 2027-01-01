import { expect, test, type Locator, type Page } from "@playwright/test";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import { pageProblems } from "./support/pageChecks";
import { dialog, openAddress } from "./support/remoteTools";

/** One server out of a hundred, in the two controls that ask for one. */

const CITIES = ["ams", "fra", "hel", "nyc", "sin"];
const FLEET = Array.from({ length: 100 }, (_, index) => {
  const city = CITIES[index % CITIES.length];
  return {
    capabilities: {
      can_apply_process_limits: true,
      can_attempt_privileged_ops: true,
      can_manage_runtime_tunnels: true,
      effective_uid: 0,
      privilege_mode: "root",
      unprivileged_hint: null,
    },
    display_name: `${city}-web-${String(index).padStart(2, "0")}`,
    id: `server-${String(index).padStart(2, "0")}`,
    last_ip: `198.51.100.${index + 1}`,
    last_seen_at: new Date().toISOString(),
    process_incarnation_id: `incarnation-${index}`,
    registration_ip: `198.51.100.${index + 1}`,
    status: "online",
    tags: [`region:${city}`, index % 10 >= 7 ? "customer:acme" : "customer:own"],
  };
});

async function openWithFleet(page: Page, address: string) {
  await installConsoleApiMock(page, {
    agentListOverride: FLEET as never,
    storedAuthSession: true,
  });
  await openAddress(page, address);
}

/** The highlighted option can be seen without scrolling. */
async function expectInView(option: Locator, list: Locator) {
  await expect
    .poll(async () => {
      const [inner, outer] = [await option.boundingBox(), await list.boundingBox()];
      return Boolean(
        inner &&
          outer &&
          inner.y >= outer.y - 1 &&
          inner.y + inner.height <= outer.y + outer.height + 1,
      );
    })
    .toBe(true);
}

test("the Remote pages find a server by name, tag or address, with the keyboard alone", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "a phone has no arrow keys");
  await openWithFleet(page, "/#/remote/files");
  const head = page.locator(".pageHead");
  const switcher = head.getByRole("button", { name: "Choose a server" });
  await switcher.focus();
  await page.keyboard.press("Enter");
  const chooser = dialog(page, "Choose a server");
  const search = chooser.getByRole("combobox", { name: "Search servers" });
  const list = chooser.getByRole("listbox", { name: "Servers" });
  const options = list.getByRole("option");
  await expect(search).toBeFocused();
  await expect(options).toHaveCount(100);

  // Going down keeps the highlighted server in sight.
  for (let step = 0; step < 30; step += 1) await page.keyboard.press("ArrowDown");
  const active = await search.getAttribute("aria-activedescendant");
  await expectInView(chooser.locator(`[id="${active}"]`), list);
  expect(await pageProblems(page)).toEqual([]);

  await page.keyboard.type("198.51.100.42");
  await expect(options).toHaveText(["fra-web-41 (er41)"]);
  await search.fill("nothing like it");
  await expect(chooser.getByText("No server matches.")).toBeVisible();
  // Several words, in any order, of the name or the tags.
  await search.fill("acme hel");
  await expect(options).toHaveCount(10);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(chooser).toHaveCount(0);
  await expect(page).toHaveURL(/#\/remote\/files\/server-17/);

  // The other tools stay with it, and it is offered first from now on.
  await page
    .getByRole("list", { exact: true, name: "Remote" })
    .getByRole("link", { exact: true, name: "Services" })
    .click();
  await expect(page).toHaveURL(/#\/remote\/services\/server-17/);
  const chosen = head.getByRole("button", { name: /^hel-web-17/ });
  await chosen.click();
  await expect(options.first()).toHaveText("hel-web-17 (er17)");
  await page.keyboard.press("Escape");
  await expect(chooser).toHaveCount(0);
  await expect(chosen).toBeFocused();
});

test("going from the list to an expression and back keeps the servers", async ({
  page,
}) => {
  await openWithFleet(page, "/#/run");
  const field = page.getByRole("button", { exact: true, name: "Servers" });
  await field.click();
  const words = page.getByRole("combobox", { name: "Find servers or tags" });
  const servers = page
    .getByRole("listbox", { name: "Tags and servers" })
    .getByRole("group", { name: "Servers" })
    .getByRole("option");
  await words.fill("hel-web-1");
  await expect(servers).toHaveCount(2);

  // What was typed to find them says it as an expression, too.
  await page.getByRole("button", { name: "Use an expression" }).click();
  const written = page.getByRole("combobox", { name: "Server expression" });
  await expect(written).toHaveValue("hel-web-1");
  // Whoever types goes on typing, here and in the list.
  await expect(written).toBeFocused();
  const richer = "(tag:region:hel || tag:region:nyc) && tag:customer:acme";
  await written.fill(richer);
  await expect(page.getByText("20 servers match now")).toBeVisible();

  // It says more than the list can, which has its servers ready to change.
  await page.getByRole("button", { name: "Pick from a list" }).click();
  await expect(words).toBeFocused();
  await expect(page.getByText("20 servers chosen")).toBeVisible();
  await words.fill("hel-web-17");
  await expect(servers).toHaveAttribute("aria-selected", "true");
  await servers.click();
  await expect(servers).toHaveAttribute("aria-selected", "false");
  await expect(page.getByText("19 servers chosen")).toBeVisible();

  // The expression that was given up for it is still at hand.
  await page.getByRole("button", { name: "Use an expression" }).click();
  await page.getByRole("button", { name: `Back to ${richer}` }).click();
  await expect(written).toHaveValue(richer);
  await page.getByRole("button", { exact: true, name: "Done" }).click();
  await expect(field).toContainText("20 servers");
});

test("a form that starts with a server shows its fields, not the list over them", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "a phone puts no field in focus by itself");
  await openWithFleet(page, "/#/network/port-forwarding/new");
  const form = dialog(page, "New forwarding rule");
  const field = form.getByRole("combobox", { exact: true, name: "Server" });
  const list = page.getByRole("listbox", { name: "Server options" });
  await expect(field).toBeFocused();
  await expect(list).toHaveCount(0);
  await field.press("ArrowDown");
  await expect(list).toBeVisible();
  // Esc closes the list first and the form only then.
  await field.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(form).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
});

test("a form's server field keeps the option of the arrow keys in sight", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "a phone has no arrow keys");
  await openWithFleet(page, "/#/network/port-forwarding/new");
  const field = dialog(page, "New forwarding rule").getByRole("combobox", {
    exact: true,
    name: "Server",
  });
  await field.click();
  const list = page.getByRole("listbox", { name: "Server options" });
  const options = list.getByRole("option");
  await expect(options).toHaveCount(100);
  for (let step = 0; step < 15; step += 1) await field.press("ArrowDown");
  await expect(options.nth(14)).toHaveAttribute("aria-selected", "true");
  await expectInView(options.nth(14), list);
  const name = (await options.nth(14).innerText()).split("\n")[0].trim();
  await field.press("Enter");
  await expect(list).toHaveCount(0);
  await expect(field).toHaveValue(new RegExp(`^${name.split(" ")[0]}`));
});
