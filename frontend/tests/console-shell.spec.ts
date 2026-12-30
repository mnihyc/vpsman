import { expect, test } from "@playwright/test";
import {
  PAGES,
  parseRouteHash,
  resolveRoute,
  routeForPage,
  routeHash,
  sameRoute,
  SECTIONS,
} from "../src/console/routes";
import { holdRequests } from "./support/configActions";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import {
  lockPrivilegeFromVault,
  openConsoleSubpage,
  unlockPrivilegeFromTop,
  waitForConsoleShell,
} from "./support/consoleNavigation";

test.describe("routes", () => {
  test("every page has one address that leads back to it", () => {
    for (const page of PAGES) {
      if (page.linkOnly && page.item) continue;
      const route = routeForPage(page);
      const parsed = parseRouteHash(routeHash(route));
      expect(parsed && sameRoute(parsed, route), page.id).toBe(true);
    }
  });

  test("addresses of single objects keep unusual ids intact", () => {
    for (const page of PAGES.filter((candidate) => candidate.item)) {
      const route = resolveRoute(page.view, page.subpage, {
        item: "edge/a:1 b",
        tab: "files",
      });
      const parsed = parseRouteHash(routeHash(route));
      expect(parsed && sameRoute(parsed, route), page.id).toBe(true);
    }
  });

  test("addresses from before the redesign still open the right page", () => {
    const former: Array<[string, string]> = [
      ["#/home/overview", "#/home"],
      ["#/fleet/instances", "#/servers"],
      ["#/fleet/monitor", "#/servers/cards"],
      ["#/fleet/assignments", "#/servers/tags"],
      ["#/fleet/instance-detail/edge%3Aa", "#/server/edge%3Aa"],
      ["#/fleet/alerts", "#/alerts"],
      ["#/observability/alert-policy/p1", "#/alerts/rule/p1"],
      ["#/observability/event-webhooks", "#/alerts/notifications"],
      ["#/observability/shared-views", "#/monitoring/shared"],
      ["#/observability/dashboards", "#/monitoring"],
      ["#/jobs/history", "#/jobs"],
      ["#/jobs/history/42", "#/job/42"],
      ["#/jobs/dispatch", "#/run"],
      ["#/jobs/approvals", "#/jobs/approvals"],
      ["#/jobs/scheduled-runs", "#/jobs/scheduled"],
      ["#/jobs/artifacts", "#/jobs/artifacts"],
      ["#/automation/runbooks", "#/run/saved"],
      ["#/automation/rollouts", "#/jobs/staged"],
      ["#/remote/bulk-files", "#/run/files"],
      ["#/network/evidence", "#/network/tunnels/results"],
      ["#/network/ospf", "#/network/tunnels/routing"],
      ["#/backups/migration", "#/backups/restore"],
      ["#/config/sources", "#/config/presets"],
      ["#/config/rules/vps-1", "#/config/traffic/vps-1"],
      ["#/config/bulk-patch", "#/config/change"],
      ["#/audit/events/9", "#/activity/event/9"],
      ["#/audit/sessions", "#/activity/sessions"],
      ["#/access/gateway-sessions", "#/settings/server-keys/connections"],
      ["#/system/preferences", "#/settings"],
      ["#/system/maintenance%3Aartifacts", "#/settings/maintenance/artifacts"],
    ];
    for (const [before, now] of former) {
      const route = parseRouteHash(before);
      expect(route && routeHash(route), before).toBe(now);
    }
  });

  test("the short address of an area opens its first page", () => {
    for (const section of SECTIONS) {
      const route = parseRouteHash(`#/${section.id}`);
      expect(route && routeHash(route), section.id).toBe(
        routeHash(routeForPage(section.pages[0])),
      );
    }
  });

  test("an unknown address is not mistaken for a page", () => {
    expect(parseRouteHash("#/nowhere/at-all")).toBeNull();
    expect(parseRouteHash("#/share/id/secret")).toBeNull();
    expect(routeHash(parseRouteHash("#/fleet/not-a-page")!)).toBe("#/servers");
  });
});

test.describe("with a finger", () => {
  test.use({ hasTouch: true });

  test("a tap explains what the pointer finds by hovering", async ({ page }) => {
    await installConsoleApiMock(page, { storedAuthSession: true });
    await page.goto("/#/settings/control-plane");
    await waitForConsoleShell(page);
    const text = page.locator(".tooltip");
    const help = page.getByRole("button", { name: /^About / }).first();
    await help.tap();
    await expect(text).toBeVisible();
    const tip = page.getByRole("main").getByRole("tooltip");
    await expect(tip).toBeInViewport();
    await expect(help).toHaveAttribute(
      "aria-describedby",
      (await tip.getAttribute("id"))!,
    );
    await page.getByRole("heading", { level: 1 }).tap();
    await expect(text).toHaveCount(0);

    // A button that is off says why, instead of doing nothing at all.
    await page.evaluate(() => {
      window.location.hash =
        "#/network/tunnel/dddddddd-eeee-4fff-8000-111111111111/edit";
    });
    // Forced, because Playwright does not press what is off.
    await page
      .getByRole("button", { name: "Save and apply" })
      .tap({ force: true });
    await expect(text).toBeVisible();
  });
});

declare global {
  /** The live connections the mock has opened, newest last. */
  function sockets(): Array<{ close: () => void }>;
}

test.describe("shell", () => {
  test.beforeEach(async ({ page }) => {
    await installConsoleApiMock(page, { storedAuthSession: true });
    await page.addInitScript(() => {
      Object.assign(window, {
        sockets: () =>
          (
            window as typeof window & {
              __vpsmanTestWebSockets: Array<{ close: () => void }>;
            }
          ).__vpsmanTestWebSockets,
      });
    });
  });

  test("the sidebar and the header tabs reach every page", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "the phone menu has its own test");
    await page.goto("/");
    await waitForConsoleShell(page);
    const sidebar = page.getByRole("navigation", { name: "Main" });
    for (const section of SECTIONS) {
      await sidebar
        .getByRole("link", { name: new RegExp(`^${section.label}`) })
        .click();
      await expect(
        page.getByRole("heading", { level: 1, name: section.label }),
      ).toBeVisible();
      const tabs = section.pages.filter((candidate) => !candidate.linkOnly);
      if (tabs.length < 2) continue;
      for (const tab of tabs) {
        const link = page
          .getByRole("navigation", { name: section.label })
          .getByRole("link", { exact: true, name: tab.label });
        await link.click();
        await expect(link).toHaveAttribute("aria-current", "page");
        await expect(page).toHaveURL(
          new RegExp(`${routeHash(routeForPage(tab)).replace("#", "#")}$`),
        );
      }
    }
  });

  test("Back, Forward and reload keep the place", async ({ page }) => {
    await page.goto("/#/network/tunnels");
    await waitForConsoleShell(page);
    await openConsoleSubpage(page, "Jobs", "history");
    await page.goBack();
    await expect(page).toHaveURL(/#\/network\/tunnels$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Network" }),
    ).toBeVisible();
    await page.goForward();
    await expect(page).toHaveURL(/#\/jobs$/);
    await page.reload();
    await waitForConsoleShell(page);
    await expect(
      page.getByRole("heading", { level: 1, name: "Jobs" }),
    ).toBeVisible();
  });

  test("the palette finds a server and leaves the scope alone", async ({
    page,
  }) => {
    await page.goto("/");
    await waitForConsoleShell(page);
    await page.keyboard.press("ControlOrMeta+k");
    const palette = page.getByRole("dialog", { name: "Search and commands" });
    await palette.getByRole("combobox").fill("edge-sfo");
    await palette
      .getByRole("group", { name: "Servers" })
      .getByRole("option")
      .first()
      .click();
    await expect(page).toHaveURL(/#\/server\/[^/]+$/);
    expect(
      await page.evaluate(
        () =>
          JSON.parse(localStorage.getItem("vpsman.fleetViews") ?? "{}").query,
      ),
    ).toBe("");
  });

  test("“terminal” and a name open that server's terminal", async ({
    page,
  }) => {
    await page.goto("/");
    await waitForConsoleShell(page);
    await page.keyboard.press("ControlOrMeta+k");
    const palette = page.getByRole("dialog", { name: "Search and commands" });
    await palette.getByRole("combobox").fill("terminal sfo");
    await expect(
      palette.getByRole("option", { name: /^Terminal on edge-sfo-01/ }),
    ).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#\/server\/[^/]+\/terminal$/);
  });

  test("service and storage shortcuts go to the requested tool on that server", async ({page})=>{
    await page.goto("/");
    await waitForConsoleShell(page);
    for(const tool of ["services","storage","config","network","processes"]){
      await page.keyboard.press("ControlOrMeta+k");
      const palette = page.getByRole("dialog",{name:"Search and commands"});
      await palette.getByRole("combobox").fill(tool+" sfo");
      await expect(palette.getByRole("option", { selected: true })).toContainText("edge-sfo-01");
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(new RegExp("#/server/agent-sfo-01/"+tool+"$"));
    }
  });

  test("the palette reaches pages, actions and places seen before", async ({
    page,
  }) => {
    await page.goto("/#/network/tunnels");
    await waitForConsoleShell(page);
    const palette = page.getByRole("dialog", { name: "Search and commands" });
    const find = async (text: string) => {
      await page.keyboard.press("ControlOrMeta+k");
      await palette.getByRole("combobox").fill(text);
    };

    // The words people know from before lead to the page that has it now.
    await find("sessions");
    await expect(
      palette
        .getByRole("group", { name: "Pages" })
        .getByRole("option", { name: /My account/ }),
    ).toBeVisible();
    await palette.getByRole("combobox").fill("new schedule");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#\/automation\/schedules\/new$/);

    await openConsoleSubpage(page, "Jobs", "history");
    await find("");
    await expect(
      palette
        .getByRole("group", { name: "Recent" })
        .getByRole("option", { name: /Tunnels/ }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);
  });

  test("the list of a server field is never covered or cut off", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "same list on every width");
    await page.goto("/#/network/tunnels/new");
    await waitForConsoleShell(page);
    const field = page.getByRole("combobox", { name: "First server" });
    await field.fill("edge");
    const option = page.getByRole("option", { name: /^edge-sfo-01/ });
    await expect(option).toBeVisible();
    const box = (await option.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(900);
    await option.click();
    await expect(field).toHaveValue(/^edge-sfo-01/);
  });

  test("unlocking from the sidebar lasts until it is locked again", async ({
    page,
  }) => {
    await page.goto("/");
    await unlockPrivilegeFromTop(page);
    await lockPrivilegeFromVault(page);
  });

  test("appearance choices apply at once and survive a reload", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "same menu, reached through More");
    await page.goto("/");
    await waitForConsoleShell(page);
    await page.getByRole("button", { name: /^Account/ }).click();
    await page.getByRole("menuitemcheckbox", { name: "Dark" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });

  test("an address that is not a page opens Home, a wrong subpage its area", async ({
    page,
  }) => {
    await page.goto("/#/network/tunnels");
    await waitForConsoleShell(page);
    await page.evaluate(() => {
      window.location.hash = "#/not-a-page/at-all";
    });
    await expect(page).toHaveURL(/#\/home$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Home" }),
    ).toBeVisible();
    await page.evaluate(() => {
      window.location.hash = "#/fleet/not-a-subpage";
    });
    await expect(page).toHaveURL(/#\/servers$/);
  });

  test("everything in the frame can be reached with the keyboard", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "phones have no Tab key");
    await page.goto("/#/network/tunnels");
    await waitForConsoleShell(page);
    await page.evaluate(() => {
      document.body.tabIndex = -1;
      document.body.focus();
      document.body.removeAttribute("tabindex");
    });
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Skip to content" });
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
    const reached: string[] = [];
    for (let step = 0; step < 24; step += 1) {
      await page.keyboard.press("Tab");
      reached.push(
        await page.evaluate(() => {
          const active = document.activeElement;
          const text = active?.getAttribute("aria-label") || active?.textContent;
          return text?.trim() ?? "";
        }),
      );
    }
    for (const name of [
      /^Search or jump/,
      /^Showing All servers/,
      /^Servers/,
      /^Settings/,
      /^Locked/,
      /^Account/,
    ]) {
      expect(reached.some((text) => name.test(text)), String(name)).toBe(true);
    }

    await skip.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#console-main-content")).toBeFocused();
    await page.keyboard.press("/");
    await expect(
      page.locator(".gridSearch").getByRole("combobox"),
    ).toBeFocused();
  });

  test("the chosen servers apply everywhere until they are cleared", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "same control, reached through More");
    await page.goto("/#/home");
    await waitForConsoleShell(page);
    await page.getByRole("button", { name: /^Showing All servers/ }).click();
    const editor = page.getByRole("dialog", { name: "Choose servers to show" });
    await editor.getByRole("combobox", { name: "Servers to show" }).fill("sfo");
    await editor.getByRole("button", { name: "Save this filter" }).click();
    await editor.getByRole("textbox", { name: "Name" }).fill("West coast");
    await editor.getByRole("button", { exact: true, name: "Save" }).click();
    await page.keyboard.press("Escape");
    const chosen = page.getByRole("button", {
      name: "Showing West coast, 1 of 3 servers. Change",
    });
    await expect(chosen).toBeVisible();
    await openConsoleSubpage(page, "Network", "tunnel_plans");
    await page.reload();
    await waitForConsoleShell(page);
    await expect(chosen).toBeVisible();

    await chosen.click();
    await editor
      .getByRole("button", { name: "Delete saved view West coast" })
      .click();
    // The panel stays open: Undo is about the view that was deleted in it.
    await page.getByRole("button", { exact: true, name: "Undo" }).click();
    await expect(
      editor.getByRole("button", { name: /^West coast/ }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Show all servers" }).click();
    await expect(
      page.getByRole("button", { name: /^Showing All servers, 3 servers/ }),
    ).toBeVisible();
  });

  test("a long filter can be scrolled and read while it is edited", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "keyboard and wheel belong to a desktop");
    await page.goto("/#/home");
    await waitForConsoleShell(page);
    await page.getByRole("button", { name: /^Showing All servers/ }).click();
    const input = page.getByRole("combobox", { name: "Servers to show" });
    await input.fill(
      "provider:alpha && country:US && status:online || id:agent-sfo-01 || id:agent-fra-02 || name:edge-sfo-01",
    );
    const scrolled = () => input.evaluate((element) => element.scrollLeft);
    await input.press("Home");
    await expect.poll(scrolled).toBeLessThanOrEqual(2);
    await input.press("End");
    await expect.poll(scrolled).toBeGreaterThan(20);
  });

  test("suggestions stay above the panel they belong to", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "same list on every width");
    await page.goto("/#/home");
    await waitForConsoleShell(page);
    await page.getByRole("button", { name: /^Showing All servers/ }).click();
    const input = page.getByRole("combobox", { name: "Servers to show" });
    await input.fill("provider:");
    const option = page.getByRole("option", { name: /^provider:alpha/ });
    await expect(option).toBeVisible();
    // What the pointer would hit there is the suggestion itself.
    expect(
      await option.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const hit = document.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2,
        );
        return element.contains(hit);
      }),
    ).toBe(true);
    await option.click();
    await expect(input).toHaveValue(/^provider:alpha/);
  });

  test("a lost connection is announced once it lasts, and only then", async ({
    page,
  }) => {
    await page.goto("/#/home");
    await waitForConsoleShell(page);
    await expect(page.locator(".home")).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => sockets().length))
      .toBeGreaterThan(0);
    const notice = page.getByText("Live updates are paused.");

    // A short interruption reconnects by itself and is not worth a word.
    await page.evaluate(() => sockets().at(-1)?.close());
    await page.waitForTimeout(1_500);
    await expect(notice).toHaveCount(0);

    // Sockets that never open again.
    await page.evaluate(() => {
      const working = window.WebSocket;
      const stuck: EventTarget[] = [];
      class Stuck extends EventTarget {
        constructor() {
          super();
          stuck.push(this);
        }
        close() {}
        send() {}
      }
      Object.assign(window, {
        __recover: () => {
          Object.defineProperty(window, "WebSocket", {
            configurable: true,
            value: working,
          });
          for (const socket of stuck) socket.dispatchEvent(new Event("close"));
        },
      });
      Object.defineProperty(window, "WebSocket", {
        configurable: true,
        value: Stuck,
      });
      sockets().at(-1)?.close();
    });
    await expect(notice).toBeVisible({ timeout: 10_000 });
    await page.evaluate(() =>
      (window as typeof window & { __recover: () => void }).__recover(),
    );
    await expect(notice).toHaveCount(0, { timeout: 15_000 });
  });

  test("Back asks before it drops what was typed into a form", async ({
    page,
  }) => {
    await page.goto("/#/automation/schedules");
    await waitForConsoleShell(page);
    await page.getByRole("button", { name: "New schedule" }).first().click();
    const form = page.getByRole("dialog", { name: "New schedule" });
    await form.getByRole("textbox", { name: "Name" }).fill("nightly");
    await page.goBack();
    const question = page.getByRole("dialog", { name: "Leave without saving?" });
    await question.getByRole("button", { name: "Stay here" }).click();
    await expect(form.getByRole("textbox", { name: "Name" })).toHaveValue(
      "nightly",
    );
    await page.goBack();
    await question.getByRole("button", { name: "Leave without saving" }).click();
    await expect(form).toHaveCount(0);
    await expect(page).toHaveURL(/#\/automation\/schedules$/);
  });

  test("the question about leaving goes once the form is saved", async ({
    page,
  }) => {
    await page.goto("/#/jobs");
    await waitForConsoleShell(page);
    await page.goto("/#/alerts/notifications");
    await page.getByRole("button", { name: "Add webhook" }).first().click();
    const form = page.getByRole("dialog", { name: "New webhook" });
    await form.getByRole("textbox", { name: "Name" }).fill("status page");
    await form
      .getByRole("textbox", { name: "Address" })
      .fill("https://status.example.com/hook");
    await form.getByRole("checkbox", { name: "Turn on now" }).uncheck();
    const held = await holdRequests(page, "/webhook-rules");
    await form.getByRole("button", { name: "Add webhook" }).click();
    await held.waiting();
    await page.goBack();
    const question = page.getByRole("dialog", { name: "Leave without saving?" });
    await expect(question).toBeVisible();
    await held.release();
    // It is saved, so nothing would be lost: Back does what it was asked to.
    await expect(question).toHaveCount(0);
    await expect(form).toHaveCount(0);
  });

  test("Esc closes the open list of a field before the form around it", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "phones have no Esc key");
    await page.goto("/#/network/port-forwarding/new");
    await waitForConsoleShell(page);
    const form = page.getByRole("dialog").first();
    await form.getByRole("combobox").first().fill("edge");
    const list = page.getByRole("option", { name: /^edge-sfo-01/ });
    await expect(list).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(list).toHaveCount(0);
    await expect(form).toBeVisible();
  });

  test("a double click that opens a dialog closes nothing", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "a finger does not double click");
    await page.goto("/#/automation/os-updates/agent-sfo-01");
    await waitForConsoleShell(page);
    const sheet = page.getByRole("dialog").first();
    await sheet.getByRole("button", { name: "Check again" }).dblclick();
    const unlock = page.getByRole("dialog", { name: /unlock/i });
    await expect(unlock).toBeVisible();
    // Long after the second click has been handled, both are still open.
    await page.waitForTimeout(600);
    await expect(unlock).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(unlock).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Check again" }),
    ).toBeVisible();
  });

  test("a message never lies on the buttons of a form", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "on phones messages show at the top");
    await page.goto("/#/home");
    await waitForConsoleShell(page);
    await page.getByRole("button", { name: /^Showing All servers/ }).click();
    const scope = page.getByRole("dialog", { name: "Choose servers to show" });
    await scope.getByRole("combobox", { name: "Servers to show" }).fill("sfo");
    await scope.getByRole("button", { name: "Save this filter" }).click();
    await scope.getByRole("button", { exact: true, name: "Save" }).click();
    const message = page.getByRole("region", { name: "Notifications" });
    // A message stays for as long as the pointer rests on it.
    await message.hover();
    await page.evaluate(() => {
      window.location.hash = "#/automation/schedules/new";
    });
    const form = page.getByRole("dialog", { name: "New schedule" });
    const save = form.getByRole("button", { name: "Review schedule" });
    await expect(save).toBeVisible();
    await expect(message).toContainText("saved");
    const [above, button] = await Promise.all([
      message.boundingBox(),
      save.boundingBox(),
    ]);
    expect(above!.y + above!.height).toBeLessThan(button!.y);
    // Answering the message says nothing about the form.
    await form.getByRole("textbox", { name: "Name" }).fill("nightly");
    await message.getByRole("button", { name: "Dismiss" }).click();
    await expect(message.getByRole("button")).toHaveCount(0);
    await expect(form.getByRole("textbox", { name: "Name" })).toHaveValue(
      "nightly",
    );
  });

  test("a pinned page stays in the sidebar", async ({ page, isMobile }) => {
    test.skip(isMobile, "pins are set on wide screens");
    await page.goto("/#/network/tunnels");
    await waitForConsoleShell(page);
    const pin = page.getByRole("button", { name: "Pin to the sidebar" });
    await pin.click();
    // Something being made is not a place to come back to.
    await page.goto("/#/network/tunnels/new");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("New");
    await expect(pin).toHaveCount(0);
    await page.reload();
    await waitForConsoleShell(page);
    await expect(
      page
        .getByRole("navigation", { name: "Main" })
        .getByRole("link", { name: "Network: Tunnels" }),
    ).toBeVisible();
  });
});
