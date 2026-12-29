import { expect, test, type Page } from "@playwright/test";
import type { ScheduleImpactRecord } from "../src/types";
import { answerWith, problemsAtRest } from "./support/accessHelpers";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import { unlockPrivilegeFromTop } from "./support/consoleNavigation";
import { answeredBodies, answerWith as answerNext } from "./support/runHelpers";
import {
  chooseForServer,
  chooseOnServerPage,
  expectSigned,
  openConsole,
  selectServers,
  sent,
  shownServers,
  signatureOf,
  toast,
  unlockAndGoOn,
  visit,
} from "./support/serverHelpers";

/** Tags of servers, and the tags themselves. Their order has its own spec. */

const SFO = "agent-sfo-01";
const FRA = "agent-fra-02";
const NYC = "agent-nyc-03";

type TagChange = Record<string, unknown> & { tag: string };

const changes = (page: Page) => sent<TagChange>(page, "bulkTagMutations");

/** A change is two requests: what would happen, then the same thing signed. */
function expectChange(
  [preview, change]: TagChange[],
  action: "add" | "remove",
  tag: string,
  ids: string[],
) {
  const same = {
    action,
    selector_expression: ids.map((id) => `id:${id}`).join(" || "),
    tag,
    target_client_ids: ids,
  };
  expect(preview).toEqual({
    ...same,
    confirmed: false,
    privilege_assertion: null,
  });
  expect(change).toMatchObject({
    ...same,
    confirmed: true,
    preview_hash: "7".repeat(64),
  });
  expectSigned(change);
}

const tagsOf = (page: Page, server: string) =>
  page.getByRole("dialog", { name: new RegExp(`^Tags of ${server}`) });

async function editTagsOf(page: Page, ids: string[]) {
  await selectServers(page, ids);
  await page
    .getByRole("toolbar", { name: "Selection" })
    .getByRole("button", { name: "Edit tags…" })
    .click();
}

test.describe("tags of servers", () => {
  test.beforeEach(({ isMobile }) => {
    test.skip(isMobile, "the same dialog and requests on every width");
  });

  test("a tag is removed with one click, and Undo puts it back", async ({
    page,
  }) => {
    await openConsole(page, "#/servers");
    await chooseForServer(page, SFO, "Edit tags…");
    const dialog = tagsOf(page, "edge-sfo-01");
    // The name of the tag is only text: nothing happens by accident.
    await dialog.getByText("role:edge").click();
    expect(await changes(page)).toHaveLength(0);

    await dialog.getByRole("button", { name: "Remove role:edge" }).click();
    await unlockAndGoOn(page);
    await expect(toast(page)).toContainText(
      "role:edge removed from edge-sfo-01",
    );
    expectChange(await changes(page), "remove", "role:edge", [SFO]);

    await toast(page).getByRole("button", { name: "Undo" }).click();
    await expect(toast(page)).toContainText("role:edge added to edge-sfo-01");
    // A message belongs to the dialog it came from; using it does not close it.
    await expect(dialog).toBeVisible();
    const all = await changes(page);
    expect(all).toHaveLength(4);
    expectChange(all.slice(2), "add", "role:edge", [SFO]);
  });

  test("every tag that was typed or pasted is added, one after another", async ({
    page,
  }) => {
    await openConsole(page, "#/servers", { bulkTagMutationDelayMs: 150 });
    await unlockPrivilegeFromTop(page);
    await chooseForServer(page, FRA, "Edit tags…");
    const dialog = tagsOf(page, "core-fra-02");
    const field = dialog.getByRole("combobox", { name: "Add a tag" });
    await field.fill("maintenance:a maintenance:b");
    await field.fill("bad:,");
    await field.fill("maintenance:c");
    await field.press("Enter");

    await expect(dialog.getByRole("alert")).toContainText(
      "Put something on both sides of the colon.",
    );
    await expect
      .poll(async () => (await changes(page)).map(({ tag }) => tag))
      .toEqual([
        "maintenance:a",
        "maintenance:a",
        "maintenance:b",
        "maintenance:b",
        "maintenance:c",
        "maintenance:c",
      ]);
    expectChange((await changes(page)).slice(4), "add", "maintenance:c", [FRA]);
  });

  test("a tag of one server goes to the others, and Undo concerns only those", async ({
    page,
  }) => {
    await openConsole(page, "#/servers");
    await unlockPrivilegeFromTop(page);
    await editTagsOf(page, [SFO, NYC]);
    const dialog = page.getByRole("dialog", { name: "Tags of 2 servers" });
    const row = (tag: string) =>
      dialog.getByRole("listitem").filter({ hasText: tag });
    await expect(row("country:US")).toContainText("all");
    await expect(row("role:edge")).toContainText("1 of 2");

    await dialog
      .getByRole("button", { name: "Add role:edge to all 2" })
      .click();
    await expect(toast(page)).toContainText("role:edge added to backup-nyc-03");
    await expect(toast(page)).toContainText("1 server already had it");
    expectChange(await changes(page), "add", "role:edge", [NYC, SFO]);

    await toast(page).getByRole("button", { name: "Undo" }).click();
    await expect(toast(page)).toContainText(
      "role:edge removed from backup-nyc-03",
    );
    expectChange((await changes(page)).slice(2), "remove", "role:edge", [NYC]);
  });

  test("an ordinary tag removal across a selection has the same one-step Undo as an addition", async ({
    page,
  }) => {
    await openConsole(page, "#/servers");
    await unlockPrivilegeFromTop(page);
    await editTagsOf(page, [SFO, NYC]);
    const dialog = page.getByRole("dialog", { name: "Tags of 2 servers" });
    await dialog.getByRole("button", { name: "Remove country:US" }).click();
    await expect(toast(page)).toContainText(
      "country:US removed from 2 servers",
    );
    expectChange(await changes(page), "remove", "country:US", [NYC, SFO]);
    await toast(page).getByRole("button", { name: "Undo" }).click();
    await expect(toast(page)).toContainText("country:US added to 2 servers");
    expectChange((await changes(page)).slice(2), "add", "country:US", [
      NYC,
      SFO,
    ]);
  });

  test("removal shows any change to a schedule before submitting", async ({
    page,
  }) => {
    await openConsole(page, "#/servers", {
      bulkTagScheduleImpacts: [
        {
          schedule_id: "60000000-0000-4000-8000-000000000001",
          name: "US maintenance",
          selector_expression: "tag:country:US",
          summary: "Two fewer servers",
          command_type: "shell",
          before_target_count: 2,
          after_target_count: 0,
          added_target_count: 0,
          added_targets: [],
          removed_target_count: 2,
          removed_targets: [],
          unchanged_target_count: 0,
        },
      ],
    });
    await unlockPrivilegeFromTop(page);
    await editTagsOf(page, [SFO, NYC]);
    const remove = page
      .getByRole("dialog", { name: "Tags of 2 servers" })
      .getByRole("button", { name: "Remove country:US" });
    const question = page.getByRole("dialog", {
      name: "Remove country:US from 2 servers?",
    });

    await remove.click();
    await expect(question).toContainText("US maintenance");
    await expect(question).toContainText("backup-nyc-03");
    await expect(question).toContainText("edge-sfo-01");
    await question.getByRole("button", { name: "Cancel" }).click();
    await expect(question).toHaveCount(0);
    // Only the look at what would happen has left the browser.
    expect((await changes(page)).map((change) => change.confirmed)).toEqual([
      false,
    ]);

    // Trying again sends what was shown, with a signature of its own.
    await remove.click();
    const confirm = question.getByRole("button", { name: "Remove tag" });
    await expect(confirm).toBeEnabled();
    await answerNext(
      page,
      { method: "POST", path: /^\/api\/v1\/tags\/bulk$/ },
      { body: { error: "tag_mutation_failed" }, status: 500 },
    );
    await confirm.click();
    await expect(question.getByRole("alert")).toBeVisible();
    await confirm.click();
    await expect(toast(page)).toContainText(
      "country:US removed from 2 servers",
    );
    const [preview, change] = (await changes(page)).slice(1);
    expectChange([preview, change], "remove", "country:US", [NYC, SFO]);
    const [failed] = await answeredBodies<TagChange>(page);
    expectChange([preview, failed], "remove", "country:US", [NYC, SFO]);
    expect(signatureOf(change)).not.toBe(signatureOf(failed));
  });

  test("schedules that choose servers by the tag are named first", async ({
    page,
  }) => {
    const impact: ScheduleImpactRecord = {
      added_target_count: 1,
      added_targets: [],
      after_target_count: 2,
      before_target_count: 1,
      command_type: "shell",
      name: "Edge maintenance",
      removed_target_count: 0,
      removed_targets: [],
      schedule_id: "60000000-0000-4000-8000-000000000001",
      selector_expression: "tag:maintenance:test",
      summary: "One VPS now matches",
      unchanged_target_count: 1,
    };
    await openConsole(page, "#/servers", { bulkTagScheduleImpacts: [impact] });
    await unlockPrivilegeFromTop(page);
    await chooseForServer(page, FRA, "Edit tags…");
    const field = tagsOf(page, "core-fra-02").getByRole("combobox");
    await field.fill("maintenance:test");
    await field.press("Enter");

    const question = page.getByRole("dialog", {
      name: /^Add maintenance:test to core-fra-02/,
    });
    await expect(question).toContainText(
      "It keeps the current servers until you update it.",
    );
    await expect(question).toContainText("1 match now, 2 after this");
    await expect(
      question.getByRole("link", { name: "Edge maintenance" }),
    ).toHaveAttribute("href", `#/automation/schedule/${impact.schedule_id}`);
    expect(await changes(page)).toHaveLength(1);

    await question.getByRole("button", { name: "Add tag" }).click();
    await expect(toast(page)).toContainText("maintenance:test added to");
    expectChange(await changes(page), "add", "maintenance:test", [FRA]);
  });

  test("an answer that comes after the dialog was closed names its server", async ({
    page,
  }) => {
    await openConsole(page, "#/servers", { bulkTagMutationDelayMs: 500 });
    await unlockPrivilegeFromTop(page);
    await chooseForServer(page, SFO, "Edit tags…");
    const first = tagsOf(page, "edge-sfo-01");
    await first.getByRole("button", { name: "Remove role:edge" }).click();
    await page.keyboard.press("Escape");
    await expect(first).toHaveCount(0);
    await chooseForServer(page, FRA, "Edit tags…");
    const second = tagsOf(page, "core-fra-02");
    await expect(second).toBeVisible();

    await expect(toast(page)).toContainText(
      "role:edge removed from edge-sfo-01",
    );
    await expect(second).not.toContainText("role:edge");
    expectChange(await changes(page), "remove", "role:edge", [SFO]);
  });
});

test("the tags of a server can be changed on a phone", async ({
  isMobile,
  page,
}) => {
  test.skip(!isMobile, "the wide dialog is used all over this file");
  await openConsole(page, `#/server/${SFO}`);
  await chooseOnServerPage(page, "Edit tags…");
  const dialog = tagsOf(page, "edge-sfo-01");
  await expect(
    dialog.getByRole("button", { name: "Remove role:edge" }),
  ).toBeVisible();
  expect(await problemsAtRest(page)).toEqual([]);
});

test.describe("the tags page", () => {
  const tag = (name: string, order: number) => ({
    clients: [],
    display_order: order,
    name,
  });
  const inventory = {
    tagOrderStateOverride: {
      namespace_natural_sort_enabled: false,
      tags: ["edge", "role:edge", "role:db", "country:US", "bgp"].map(tag),
    } as never,
  };
  const row = (page: Page, name: string) =>
    page
      .getByRole("listitem")
      .filter({
        has: page.getByRole("button", {
          exact: true,
          name: `Actions for ${name}`,
        }),
      })
      .last();

  test("each tag leads to its servers and names what uses it", async ({
    page,
  }) => {
    await openConsole(page, "#/servers/tags", inventory);
    await expect(page.locator(".pageSummary")).toContainText("5 tags");
    await expect(row(page, "role:db")).toContainText("No server");
    expect(await problemsAtRest(page)).toEqual([]);

    await row(page, "role:edge")
      .getByRole("link", { name: "1 server" })
      .click();
    await expect(page).toHaveURL(/\?q=tag%3Arole%3Aedge#\/servers/);
    await expect.poll(() => shownServers(page)).toEqual([SFO]);
  });

  test("without any tag the page says what tags are for", async ({ page }) => {
    await openConsole(page, "#/servers/tags", {
      tagOrderStateOverride: {
        namespace_natural_sort_enabled: false,
        tags: [],
      },
    });
    await expect(page.getByText("No tags yet")).toBeVisible();
    await page.getByRole("button", { name: "Create your first tag" }).click();
    await expect(
      page.getByRole("dialog", { name: "Create tag" }),
    ).toBeVisible();
  });

  test("a new tag needs a usable name and is signed", async ({
    isMobile,
    page,
  }) => {
    test.skip(isMobile, "the same dialog on every width");
    await installConsoleApiMock(page, {
      storedAuthSession: true,
      ...inventory,
    });
    const creation = await answerWith(page, "POST", "/api/v1/tags", [
      { json: {} },
    ]);
    await visit(page, "#/servers/tags");
    await page.getByRole("button", { name: "Create tag" }).click();
    const dialog = page.getByRole("dialog", { name: "Create tag" });
    const name = dialog.getByLabel("Name");
    const create = dialog.getByRole("button", { name: "Create tag" });
    for (const [value, problem] of [
      ["", "Enter a name"],
      ["role:a,role:b", "Use letters, numbers"],
      ["role:edge", "This tag already exists"],
    ]) {
      await name.fill(value);
      await create.click();
      await expect(dialog).toContainText(problem);
    }
    expect(await creation.bodies()).toHaveLength(0);

    await name.fill("simulation:created");
    await create.click();
    await unlockAndGoOn(page);
    await expect(toast(page)).toContainText("simulation:created created");
    await expect(dialog).toHaveCount(0);
    const [request] = await creation.bodies();
    expect(request).toMatchObject({
      confirmed: true,
      name: "simulation:created",
    });
    expectSigned(request);
  });

  test("deleting a tag shows who has it, and submits what was shown", async ({
    isMobile,
    page,
  }) => {
    test.skip(isMobile, "the same dialog on every width");
    await openConsole(page, "#/servers/tags", inventory);
    await unlockPrivilegeFromTop(page);
    await row(page, "edge")
      .getByRole("button", { exact: true, name: "Actions for edge" })
      .click();
    await page.getByRole("menuitem", { name: "Delete…" }).click();
    const question = page.getByRole("dialog", { name: "Delete edge?" });
    await expect(question).toContainText("It is removed from 2 servers.");
    await expect(question).toContainText("core-fra-02");
    const confirm = question.getByRole("button", { name: "Delete tag" });
    await answerNext(
      page,
      { method: "DELETE", path: /^\/api\/v1\/tags\/edge$/ },
      "no connection",
    );
    await confirm.click();
    await expect(question.getByRole("alert")).toBeVisible();
    await confirm.click();
    await expect(toast(page)).toContainText("edge deleted");

    const deletions = await sent<{
      body: Record<string, unknown>;
      tag: string;
    }>(page, "tagDeletes");
    expect(deletions.map((deletion) => deletion.tag)).toEqual(["edge", "edge"]);
    expect(deletions[0].body).toEqual({
      confirmed: false,
      preview_hash: null,
      privilege_assertion: null,
    });
    expect(deletions[1].body).toMatchObject({
      confirmed: true,
      preview_hash: "6".repeat(64),
    });
    expectSigned(deletions[1].body);
    // The first try was signed too, and a signature counts only once.
    const [lost] = await answeredBodies(page);
    expect(lost).toMatchObject({
      confirmed: true,
      preview_hash: "6".repeat(64),
    });
    expect(signatureOf(deletions[1].body)).not.toBe(signatureOf(lost));
  });

  test("only what differs from the default is remembered about the list", async ({
    isMobile,
    page,
  }) => {
    test.skip(isMobile, "a phone has the same switch in the menu");
    await openConsole(page, "#/servers/tags", inventory);
    const saved = async () =>
      (
        await sent<{ fleet_tag_visibility_overrides: unknown }>(
          page,
          "operatorPreferences",
        )
      ).map((preferences) => preferences.fleet_tag_visibility_overrides);
    const shown = (name: string) =>
      page.getByRole("switch", { name: `Show ${name} in the server list` });
    await expect(shown("role:edge")).toBeChecked();
    // Locations and providers have a column of their own.
    await expect(shown("country:US")).not.toBeChecked();

    await shown("country:US").click();
    await expect.poll(saved).toEqual([{ "country:US": true }]);
    await shown("country:US").click();
    await expect.poll(saved).toEqual([{ "country:US": true }, {}]);
  });
});
