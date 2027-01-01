import { expect, test } from "@playwright/test";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import { fillUnlockDialog } from "./support/consoleNavigation";
import { pageProblems } from "./support/pageChecks";
import {
  chooseRowAction,
  clickTwice,
  dialog,
  EDGE,
  openAddress,
  refreshTwice,
  row,
  sentJobs,
  unlockWhenAsked,
} from "./support/remoteTools";

const WORKER = `${EDGE}:ospf-worker`;

test.beforeEach(async ({ page }) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
});

test("lists what runs on a server, the most memory first", async ({ page }) => {
  // An address from before the redesign still leads to the same server.
  await openAddress(page, `/?process_client=${EDGE}#/remote/processes`);
  await expect(page).toHaveURL(new RegExp(`/#/remote/processes/${EDGE}$`));
  const rows = page.locator("[data-row-id]");
  await expect(rows.first()).toContainText("node");
  await expect(rows.nth(1)).toContainText("sshd");
  await expect.poll(() => sentJobs(page, "process_list")).toHaveLength(1);
  await refreshTwice(page);
  await expect.poll(() => sentJobs(page, "process_list")).toHaveLength(2);
  expect((await sentJobs(page, "process_list"))[1]).toMatchObject({
    confirmed: false,
    destructive: false,
    operation: { limit: 512, type: "process_list" },
    privileged: false,
    selector_expression: `id:${EDGE}`,
    target_client_ids: [EDGE],
  });

  await rows.first().click();
  const details = dialog(page, "node");
  await expect(details).toContainText(
    "/usr/bin/node /srv/dashboard/server.js --listen 127.0.0.1:3000",
  );
  await expect(details).toContainText("1000");
  expect(await pageProblems(page)).toEqual([]);
  // Nothing is killed from here; the command is only prepared.
  await details.getByRole("button", { name: "Stop with a command" }).click();
  await expect(page).toHaveURL(/#\/run$/);
  await expect(page.getByRole("textbox", { name: "Command" })).toHaveValue(
    "/bin/kill 4242",
  );
  expect(await sentJobs(page, "shell_argv")).toEqual([]);
  await page.goBack();
  await expect(rows.first()).toBeVisible();
  await page.getByRole("button", { exact: true, name: "Managed" }).click();
  await expect(row(page, WORKER)).toBeVisible();
  await expect(page).toHaveURL(/view=managed/);
});

test("says when the clock of a server cannot be right, instead of an uptime", async ({
  page,
}) => {
  await openAddress(
    page,
    `/?process_client=${EDGE}&process_mode=managed#/remote/processes`,
  );
  await expect(page).toHaveURL(
    new RegExp(`/\\?view=managed#/remote/processes/${EDGE}$`),
  );
  const worker = row(page, WORKER);
  await expect(worker).toContainText("Running");
  await expect(worker).toContainText("The server's clock looks wrong");
  await worker.click();
  const details = dialog(page, "ospf-worker");
  await expect(details).toContainText("Code 7");
  await expect(details).toContainText("1.0 MB");
  await expect(details.getByText("Started", { exact: true })).toHaveCount(0);
  await details.getByText("Technical details").click();
  await expect(details).toContainText("Not enforced");
  await expect(details).toContainText("2 processes");
  expect(await pageProblems(page)).toEqual([]);
});

test("restarts and stops after one question each, and reads the whole log", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the requests do not depend on width");
  test.slow();
  await openAddress(page, `/?view=managed#/remote/processes/${EDGE}`);
  await chooseRowAction(page, WORKER, "Restart");
  await unlockWhenAsked(page);
  const restart = dialog(page, "Restart ospf-worker on edge-sfo-01 (fo01)?");
  await clickTwice(restart.getByRole("button", { name: "Restart ospf-worker" }));
  await expect(restart).toBeHidden();
  await expect(page.getByText("ospf-worker restarted")).toBeVisible();
  await chooseRowAction(page, WORKER, "Stop");
  await dialog(page, "Stop ospf-worker on edge-sfo-01 (fo01)?")
    .getByRole("button", { name: "Stop ospf-worker" })
    .click();
  await expect(page.getByText("ospf-worker stopped")).toBeVisible();
  for (const action of ["restart", "stop"]) {
    const jobs = await sentJobs(page, `process_${action}`);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      confirmed: true,
      destructive: true,
      operation: { name: "ospf-worker", type: `process_${action}` },
      privileged: true,
      selector_expression: `id:${EDGE}`,
      target_client_ids: [EDGE],
    });
    expect(JSON.stringify(jobs)).not.toContain("local-super-password");
  }

  await row(page, WORKER).click();
  await expect
    .poll(() => sentJobs(page, "process_logs"))
    .toMatchObject([
      {
        confirmed: false,
        operation: {
          max_bytes: 65_536,
          name: "ospf-worker",
          type: "process_logs",
        },
        privileged: true,
        target_client_ids: [EDGE],
      },
    ]);
});

test("asks all servers for their processes and says who did not answer", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the request does not depend on width");
  await openAddress(page, "/#/remote/processes");
  // Without a server the page shows the managed processes everywhere, and
  // beside them the servers, to look at all that runs on one of them.
  await expect(row(page, WORKER)).toContainText("edge-sfo-01");
  await page.setViewportSize({ width: 1440, height: 900 });
  const servers = page.getByRole("region", { name: "Processes of a server" });
  await servers.getByRole("option", { name: /core-fra-02/ }).click();
  await expect(page).toHaveURL(/#\/remote\/processes\/agent-fra-02$/);
  await page.goBack();
  await expect(row(page, WORKER)).toBeVisible();
  await page.getByRole("button", { exact: true, name: "Refresh" }).click();
  await unlockWhenAsked(page);
  await expect
    .poll(() => sentJobs(page, "process_status"))
    .toMatchObject([
      {
        confirmed: false,
        destructive: false,
        operation: { name: null, type: "process_status" },
        privileged: true,
        target_client_ids: ["agent-fra-02", "agent-nyc-03", EDGE],
      },
    ]);
  const outcome = page.getByRole("group", { name: "Read managed processes" });
  await expect(outcome).toContainText("1 failed, 2 succeeded");
});

test("starts a process from a form that keeps secrets out of sight", async ({
  page,
}) => {
  await openAddress(page, `/?view=managed#/remote/processes/${EDGE}`);
  await page.getByRole("button", { name: "Start process" }).click();
  const form = dialog(page, "Start a process on edge-sfo-01 (fo01)");
  // The agent's rules are checked before anything is sent.
  await form.getByLabel("Name").fill("ospf-worker");
  await form.getByLabel("Command").fill("/usr/bin/env sh -c 'printf hello'");
  await form.getByLabel("Folder to start in").fill("/srv/reporting");
  await form.getByLabel("Environment").fill("REGION=eu-west\nTOKEN=s3cret");
  await expect(form.getByLabel("Name")).toHaveAttribute("aria-invalid", "true");
  await form.getByLabel("Name").fill("report-worker");
  expect(await pageProblems(page)).toEqual([]);
  await form.getByRole("button", { name: "Start process" }).click();
  await fillUnlockDialog(page);
  await expect(
    page.getByText("report-worker started on edge-sfo-01 (fo01)"),
  ).toBeVisible();
  await expect(form).toBeHidden();
  const jobs = await sentJobs(page, "process_start");
  expect(jobs).toHaveLength(1);
  expect(jobs[0]).toMatchObject({
    confirmed: true,
    force_unprivileged: false,
    operation: {
      argv: ["/usr/bin/env", "sh", "-c", "printf hello"],
      cwd: "/srv/reporting",
      env: { REGION: "eu-west", TOKEN: "s3cret" },
      name: "report-worker",
      type: "process_start",
    },
    privileged: true,
    selector_expression: `id:${EDGE}`,
    target_client_ids: [EDGE],
  });
  await expect(page.getByText("s3cret")).toHaveCount(0);
});
