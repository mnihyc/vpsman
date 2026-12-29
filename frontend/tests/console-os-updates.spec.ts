import { expect, test, type Page } from "@playwright/test";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import {
  fillUnlockDialog,
  openConsoleSubpage,
  waitForConsoleShell,
  waitForPageReady,
} from "./support/consoleNavigation";
import { pageProblems } from "./support/pageChecks";
import { goTo, holdRequests, openAt } from "./support/runHelpers";

const PLAN_HASH = "a".repeat(64);

test("installs the reviewed updates of one server and goes on to the next", async ({
  page,
}) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  await page.goto("/");
  await openConsoleSubpage(page, "Automation", "OS updates");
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
  await expect(review).toContainText("openssl, systemd");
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
    "Checks here use the package lists the server already has",
  );
  await expect(
    arch.getByRole("button", { name: "More ways to check" }),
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
  await expect(review.getByRole("alert")).toContainText(
    "review the new list",
  );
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
    target_client_ids: ["agent-fra-02", "agent-nyc-03"],
  });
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
  await page.getByLabel("Select OS updates row agent-sfo-01").check();
  await page
    .getByRole("toolbar", { name: "Selection" })
    .getByRole("button", { name: "Check without new package lists" })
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
