import { expect, test, type Page } from "@playwright/test";
import { fleetOf, JOB_IDS, jobStories } from "./support/jobFixtures";
import {
  hostPackageUpdatePlans,
  installConsoleApiMock,
} from "./support/consoleLayoutFixtures";
import {
  fillUnlockDialog,
  openConsoleSubpage,
  rowBox,
  unlockPrivilegeFromTop,
  waitForConsoleShell,
  waitForPageReady,
} from "./support/consoleNavigation";
import { pageProblems } from "./support/pageChecks";
import { answerWith, goTo, holdRequests, openAt } from "./support/runHelpers";

const PLAN_HASH = "a".repeat(64);

test("installs the reviewed updates of one server and goes on to the next", async ({
  page,
}) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  await page.goto("/");
  await openConsoleSubpage(page, "Automation", "os_updates");
  await expect(
    page.getByText("2 of 3 servers have updates, 1 not checked"),
  ).toBeVisible();

  const list = page.getByRole("group", { name: "OS updates data grid" });
  await expect(list).toContainText("edge-sfo-01");
  await expect(list).toContainText("Not checked");
  await list.getByRole("link", { name: /edge-sfo-01/ }).click();
  await expect(page).toHaveURL(/#\/automation\/os-updates\/agent-sfo-01$/);
  const sheet = page.getByRole("dialog", { name: /edge-sfo-01/ });
  await expect(sheet).toContainText("Ubuntu 22.04");
  await expect(sheet).toContainText("with new package lists");
  await expect(sheet).toContainText("openssl");
  await expect(sheet).toContainText("systemd");
  expect(await pageProblems(page)).toEqual([]);

  // Fetching new lists changes files on the server, so it is signed.
  await sheet.getByRole("button", { name: "Check again" }).dblclick();
  await fillUnlockDialog(page);
  await expect
    .poll(() => sentJobs(page, "package_update_plan"))
    .toHaveLength(1);
  expect((await sentJobs(page, "package_update_plan"))[0]).toMatchObject({
    confirmed: false,
    destructive: false,
    max_timeout_secs: 900,
    operation: {
      expected_provider: "apt",
      refresh_metadata: true,
      type: "package_update_plan",
    },
    privileged: true,
    privilege_assertion: expect.anything(),
    selector_expression: "id:agent-sfo-01",
    target_client_ids: ["agent-sfo-01"],
  });

  await sheet.getByRole("button", { name: "Install 2 updates" }).click();
  const review = page.getByRole("dialog", {
    name: /Install 2 updates on edge-sfo-01/,
  });
  const versions = review.getByRole("group", { name: "Package versions" });
  await expect(versions).toContainText("openssl");
  await expect(versions).toContainText("systemd");
  await expect(review).toContainText("(APT), checked");
  await expect(review).toContainText("installs nothing if they differ");
  await expect(review).toContainText("not restarted");
  expect(await sentJobs(page, "package_update_apply")).toHaveLength(0);
  await review.getByRole("button", { name: "Install 2 updates" }).dblclick();
  await expect(review).toBeHidden();
  await expect(sheet).toContainText("2 updates installed");
  await expect(sheet).toContainText("Restart needed");
  await expect(sheet).toContainText("Up to date");
  const installs = await sentJobs(page, "package_update_apply");
  expect(installs).toHaveLength(1);
  expect(installs[0]).toMatchObject({
    confirmed: true,
    destructive: true,
    max_timeout_secs: 3600,
    operation: {
      plan_hash: PLAN_HASH,
      provider: "apt",
      type: "package_update_apply",
    },
    privileged: true,
    selector_expression: "id:agent-sfo-01",
    target_client_ids: ["agent-sfo-01"],
  });
  // The list is read once more afterwards, without new package lists.
  expect((await sentJobs(page, "package_update_plan")).at(-1)).toMatchObject({
    operation: { expected_provider: "apt", refresh_metadata: false },
    privileged: false,
  });

  await sheet.getByRole("button", { name: "Next server" }).click();
  await expect(page).toHaveURL(/#\/automation\/os-updates\/agent-fra-02$/);
  const arch = page.getByRole("dialog", { name: /core-fra-02/ });
  await expect(arch).toContainText("Arch Linux");
  await expect(arch).toContainText(
    /checked .+ ago with the existing package lists/,
  );
  await expect(arch).toContainText(
    "Checks here use the existing package lists.",
  );
  await expect(
    arch.getByRole("button", { name: "Check without new lists" }),
  ).toHaveCount(0);
  await arch.getByRole("button", { name: /Why no new package lists/ }).focus();
  await expect(page.getByRole("tooltip")).toContainText("full system upgrade");

  await page.reload();
  await waitForConsoleShell(page);
  await waitForPageReady(page);
  await expect(arch).toContainText("linux", { timeout: 15_000 });
  await page.keyboard.press("Escape");
  await expect(arch).toBeHidden();
  await expect(page).toHaveURL(/#\/automation\/os-updates$/);
});

test("a refused installation is explained in the review and changes nothing", async ({
  page,
}) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  await page.goto("/#/automation/os-updates/agent-sfo-01");
  const sheet = page.getByRole("dialog", { name: /edge-sfo-01/ });
  await sheet.getByRole("button", { name: "Install 2 updates" }).click();
  await refuseJobs(page, {
    error: "package_update_plan_stale",
    message: "The reviewed package candidate set changed after confirmation.",
    recovery: "Check for updates again and review the new list.",
  });
  const review = page.getByRole("dialog", { name: /Install 2 updates on/ });
  await review.getByRole("button", { name: "Install 2 updates" }).click();
  await fillUnlockDialog(page);
  await expect(review.getByRole("alert")).toContainText("review the new list");
  await review.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet).toContainText("openssl");
  await expect(
    sheet.getByRole("button", { name: "Install 2 updates" }),
  ).toBeEnabled();
});

test("one click checks all servers, with new package lists where that works", async ({
  page,
}) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  await page.goto("/#/automation/os-updates");
  await page
    .getByRole("button", { exact: true, name: "Check for updates" })
    .dblclick();
  await fillUnlockDialog(page);
  await expect
    .poll(() => sentJobs(page, "package_update_plan"))
    .toHaveLength(2);
  const [fetching, asking] = await sentJobs(page, "package_update_plan");
  expect(fetching).toMatchObject({
    operation: { refresh_metadata: true },
    privileged: true,
    target_client_ids: ["agent-sfo-01"],
  });
  expect(asking).toMatchObject({
    max_timeout_secs: 180,
    operation: { expected_provider: null, refresh_metadata: false },
    privileged: false,
  });
  expect([...(asking.target_client_ids as string[])].sort()).toEqual([
    "agent-fra-02",
    "agent-nyc-03",
  ]);
  expect(asking.privilege_assertion).toBeUndefined();
});

test("a click before the lists have arrived counts once they are there", async ({
  page,
}) => {
  await openAt(page, "#/automation/schedules");
  const release = await holdRequests(page, {
    method: "GET",
    path: /\/os-updates$/,
  });
  await goTo(page, "#/automation/os-updates");
  const check = page.getByRole("button", {
    exact: true,
    name: "Check for updates",
  });
  await check.click();
  await expect(check).toHaveAttribute("aria-busy", "true");
  expect(await sentJobs(page, "package_update_plan")).toHaveLength(0);
  await release();
  await fillUnlockDialog(page);
  await expect
    .poll(() => sentJobs(page, "package_update_plan"))
    .toHaveLength(2);
});

test("selected servers can be checked without unlocking", async ({ page }) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  await page.goto("/#/automation/os-updates");
  await rowBox(page, "agent-sfo-01").check();
  await page
    .getByRole("toolbar", { name: "Selection" })
    .getByRole("button", { name: "Check without new lists" })
    .click();
  await expect
    .poll(() => sentJobs(page, "package_update_plan"))
    .toHaveLength(1);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect((await sentJobs(page, "package_update_plan"))[0]).toMatchObject({
    operation: { expected_provider: "apt", refresh_metadata: false },
    privileged: false,
    target_client_ids: ["agent-sfo-01"],
  });
});

test("the list names the packages and installs or checks from the row", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "a phone shows the same as cards");
  await page.setViewportSize({ width: 1440, height: 900 });
  await openAt(page, "#/automation/os-updates");
  const list = page.getByRole("group", { name: "OS updates data grid" });
  const row = list.locator('[data-row-id="agent-sfo-01"]');
  for (const text of [
    "2 updates",
    "openssl",
    "systemd",
    "APT",
    "New package lists",
  ]) {
    await expect(row).toContainText(text);
  }
  await expect(list.locator('[data-row-id="agent-fra-02"]')).toContainText(
    "Existing package lists",
  );
  await expect(
    page.getByRole("group", { name: "Show" }).getByRole("button"),
  ).toHaveText([
    /^All3/,
    /^With updates2/,
    /^Restart needed/,
    /^Not checked1/,
    /^Needs attention0/,
  ]);
  const again = page.getByRole("button", {
    exact: true,
    name: "Check without new lists",
  });
  await expect(again).toBeInViewport({ ratio: 1 });
  await again.hover();
  await expect(page.getByRole("tooltip")).toContainText(
    "Uses the existing package lists.",
  );
  await expect(
    row.getByRole("button", { name: /^Check for updates/ }),
  ).toBeVisible();
  await row.getByRole("button", { name: /^Install updates/ }).click();
  await expect(
    page.getByRole("dialog", { name: /Install 2 updates on edge-sfo-01/ }),
  ).toBeVisible();
});

async function sentJobs(
  page: Page,
  command: string,
): Promise<Array<Record<string, unknown>>> {
  return page.evaluate(
    (wanted) =>
      (
        window as unknown as {
          __vpsmanTestRequests: { jobs: Array<Record<string, unknown>> };
        }
      ).__vpsmanTestRequests.jobs.filter((job) => job.command === wanted),
    command,
  );
}

async function refuseJobs(page: Page, body: Record<string, string>) {
  await page.evaluate((answer) => {
    const send = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      const method =
        init?.method ?? (input instanceof Request ? input.method : "GET");
      return method === "POST" &&
        new URL(url, window.location.href).pathname === "/api/v1/jobs"
        ? new Response(JSON.stringify(answer), {
            headers: { "content-type": "application/json" },
            status: 409,
          })
        : send(input, init);
    };
  }, body);
}

test("on a phone everything to do with all servers fits on one line", async ({
  isMobile,
  page,
}) => {
  test.skip(!isMobile, "a wide header has room for all of it");
  await openAt(page, "#/automation/os-updates");
  const lines = new Set<number>();
  for (const name of [
    "Install on 2 servers",
    "Check without new lists",
    "Check for updates",
  ]) {
    const button = page.getByRole("button", { exact: true, name });
    await expect(button).toBeInViewport({ ratio: 1 });
    lines.add((await button.boundingBox())!.y);
  }
  expect(lines.size).toBe(1);
});

test("servers with as many updates stand in order of their names", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "cards follow the same order");
  const agents = fleetOf(8);
  await openAt(page, "#/automation/os-updates", {
    agentListOverride: agents as never,
    hostPackageUpdatePlansOverride: [],
  });
  const names = page
    .getByRole("group", { name: "OS updates data grid" })
    .getByRole("link", { name: /-edge-/ });
  await expect(names).toHaveCount(8);
  const shown = (await names.allInnerTexts()).map((text) => text.trim());
  expect(shown).toEqual([...shown].sort());
});

test("ten hosts take one review and keep ten distinct package plans across a refresh", async ({
  page,
}) => {
  const agents = fleetOf(10).map((agent) => ({
    ...agent,
    status: "online",
    suspension: null,
  }));
  const plans = agents.map((agent, index) => ({
    ...hostPackageUpdatePlans()[index % 2],
    client_id: agent.id,
    plan_hash: index.toString(16).repeat(64),
  }));
  // The request follows the list, which is in order of the names.
  const nameOf = new Map(agents.map((agent) => [agent.id, agent.display_name]));
  const listed = [...plans].sort((left, right) =>
    nameOf.get(left.client_id)!.localeCompare(nameOf.get(right.client_id)!),
  );
  await page.clock.install();
  await openAt(page, "#/automation/os-updates", {
    agentListOverride: agents as never,
    hostPackageUpdatePlansOverride: plans,
  });
  await unlockPrivilegeFromTop(page);
  await page.getByRole("button", { name: "Install on 10 servers" }).click();
  const review = page.getByRole("dialog", {
    name: "Install 15 updates on 10 servers?",
  });
  await expect(review.locator(".autoPlans details")).toHaveCount(10);
  await expect(
    review.getByRole("button", { name: "All at once" }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(await pageProblems(page)).toEqual([]);
  await answerWith(
    page,
    { method: "GET", path: /\/os-updates$/ },
    {
      status: 200,
      body: plans.map((plan) => ({ ...plan, plan_hash: "f".repeat(64) })),
    },
  );
  await page.clock.fastForward(121_000);
  await review
    .getByRole("button", { name: "Install on 10 servers" })
    .dblclick();
  await expect(page).toHaveURL(/#\/job\//);
  const jobs = await sentJobs(page, "package_update_batch");
  expect(jobs).toHaveLength(1);
  expect(jobs[0]).toMatchObject({
    target_client_ids: listed.map((plan) => plan.client_id),
    rollout: null,
    confirmed: true,
    privileged: true,
    privilege_assertion: expect.anything(),
    operation: {
      type: "package_update_batch",
      plans: listed.map((plan) => ({
        client_id: plan.client_id,
        plan_hash: plan.plan_hash,
        provider: plan.capability!.provider,
      })),
    },
  });
});

test("install excludes unchecked hosts, supports optional stages and binds the first server", async ({
  page,
}) => {
  await openAt(page, "#/automation/os-updates");
  for (const id of ["agent-sfo-01", "agent-fra-02", "agent-nyc-03"])
    await rowBox(page, id).check();
  await page
    .getByRole("toolbar", { name: "Selection" })
    .getByRole("button", { name: "Install selected" })
    .click();
  const review = page.getByRole("dialog", {
    name: "Install 3 updates on 2 servers?",
  });
  await expect(review).toContainText("Leaving out 1 server");
  await expect(review).toContainText("Check for updates first");
  await review.getByRole("button", { name: "In stages" }).click();
  await review
    .getByLabel("First server", { exact: true })
    .selectOption("agent-fra-02");
  await review.getByLabel("Then at a time").fill("1");
  await review.getByRole("button", { name: "Install on 2 servers" }).click();
  await fillUnlockDialog(page);
  await expect(
    page.getByRole("button", { name: "Continue", exact: true }),
  ).toBeVisible();
  expect((await sentJobs(page, "package_update_batch"))[0]).toMatchObject({
    target_client_ids: ["agent-sfo-01", "agent-fra-02"],
    rollout: {
      batch_size: 1,
      pause_after_canary: true,
      canary_client_ids: ["agent-fra-02"],
    },
  });
});

test("one package-filtered list offers the matching host and preserves a custom time limit", async ({
  page,
}) => {
  await openAt(page, "#/automation/os-updates");
  await page
    .getByPlaceholder("Filter by server, system or package")
    .fill("openssl");
  await page.getByRole("button", { name: "Install on 1 server" }).click();
  const review = page.getByRole("dialog", {
    name: /Install 2 updates on edge-sfo/,
  });
  await expect(review.getByText("In stages")).toHaveCount(0);
  await review.getByRole("spinbutton").fill("1");
  await review.getByRole("combobox").selectOption("minutes");
  await review.getByRole("button", { name: "Install 2 updates" }).click();
  await fillUnlockDialog(page);
  await expect
    .poll(() => sentJobs(page, "package_update_apply"))
    .toHaveLength(1);
  expect((await sentJobs(page, "package_update_apply"))[0]).toMatchObject({
    target_client_ids: ["agent-sfo-01"],
    max_timeout_secs: 60,
    rollout: null,
  });
});

test("one server's recent updates use its own status, scope and link, also after a failed read", async ({
  page,
}) => {
  const id = "agent-sfo-01";
  const otherCase = id.toUpperCase();
  const data = jobStories([id, otherCase]);
  const mixed = data.jobsOverride.find((job) => job.id === JOB_IDS.mixed)!;
  mixed.command_type = "package_update_batch";
  mixed.status = "partial_success";
  mixed.target_count = 2;
  const [ours, other] = data.jobTargetsOverride[mixed.id];
  const elsewhere = { ...mixed, id: JOB_IDS.failed, status: "failed" as const };
  await openAt(page, "#/settings/account", {
    jobsOverride: [mixed, elsewhere],
    jobTargetsOverride: {
      [mixed.id]: [
        { ...ours, client_id: id, status: "completed" },
        { ...other, client_id: otherCase, status: "failed" },
      ],
      [elsewhere.id]: [
        {
          ...other,
          job_id: elsewhere.id,
          client_id: otherCase,
          status: "failed",
        },
      ],
    },
  });
  await answerWith(
    page,
    { method: "POST", path: /\/job-targets\/statuses$/, times: 1 },
    { status: 503, body: { error: "unavailable", message: "Try again soon." } },
  );
  await goTo(page, "#/automation/os-updates/" + id);
  const sheet = page.getByRole("dialog", { name: /edge-sfo-01/ });
  await expect(sheet).toContainText("Cannot read results for this server");
  await expect(sheet).not.toContainText("Partly succeeded");
  await sheet.getByRole("button", { name: "Try again", exact: true }).click();
  const link = sheet.locator(`a[href*="${mixed.id}"]`).first();
  await expect(link).toHaveAttribute(
    "href",
    new RegExp(`#/job/${mixed.id}/${id}$`),
  );
  await expect(link).toContainText("Succeeded");
  await expect(sheet.locator(`a[href*="${elsewhere.id}"]`)).toHaveCount(0);
});

test("a failed batch checks only failures and requires a fresh plan before retry", async ({
  page,
}) => {
  const ids = ["agent-sfo-01", "agent-fra-02"];
  const story = jobStories(ids);
  const id = JOB_IDS.mixed;
  const job = story.jobsOverride.find((x) => x.id === id)!;
  job.command_type = "package_update_batch";
  job.target_count = 2;
  story.jobTargetsOverride[id] = story.jobTargetsOverride[id].map(
    (t, index) => ({
      ...t,
      status: index === 0 ? "completed" : "failed",
      exit_code: index === 0 ? 0 : 1,
      message: index === 0 ? "completed" : "package_update_confirmation_stale",
    }),
  );
  await openAt(page, "#/job/" + id, story);
  await page.getByRole("button", { name: "Recheck 1 failed" }).click();
  const review = page.getByRole("dialog", {
    name: /Install 1 update on core-fra/,
  });
  await expect(review).toBeVisible();
  expect(await sentJobs(page, "package_update_plan")).toMatchObject([
    { target_client_ids: [ids[1]], privileged: false },
  ]);
  expect(await sentJobs(page, "package_update_apply")).toHaveLength(0);
  await review.getByRole("button", { name: "Install 1 update" }).click();
  await fillUnlockDialog(page);
  await expect
    .poll(() => sentJobs(page, "package_update_apply"))
    .toHaveLength(1);
  expect((await sentJobs(page, "package_update_apply"))[0]).toMatchObject({
    target_client_ids: [ids[1]],
    operation: { provider: "pacman", plan_hash: "b".repeat(64) },
  });
});
