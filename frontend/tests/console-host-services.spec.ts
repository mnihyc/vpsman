import { expect, test } from "@playwright/test";
import {
  hostServiceInventory,
  installConsoleApiMock,
} from "./support/consoleLayoutFixtures";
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

test("shows what failed first, why, and its log", async ({ page }) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  // An address from before the redesign still leads to the same server.
  await openAddress(page, `/?service_client=${EDGE}#/remote/services`);
  await expect(page).toHaveURL(new RegExp(`/#/remote/services/${EDGE}$`));

  const rows = page.locator("[data-row-id]");
  await expect(rows.first()).toContainText("example-worker");
  await expect(rows.first()).toContainText("Failed");
  await expect(row(page, "sshd.service")).toContainText("Running");
  await expect(row(page, "maintenance.service")).toContainText("Stopped");
  // The list is old, so the server is asked again, without the unlock.
  await expect.poll(() => sentJobs(page, "service_inventory")).toHaveLength(1);
  await refreshTwice(page);
  await expect.poll(() => sentJobs(page, "service_inventory")).toHaveLength(2);
  expect((await sentJobs(page, "service_inventory"))[1]).toMatchObject({
    confirmed: false,
    destructive: false,
    operation: {
      expected_provider: "systemd",
      limit: 1024,
      type: "service_inventory",
    },
    privileged: false,
    selector_expression: `id:${EDGE}`,
    target_client_ids: [EDGE],
  });

  await page.getByRole("button", { name: /^Failed/ }).click();
  await expect(rows).toHaveCount(1);
  await rows.first().click();
  const details = dialog(page, "example-worker");
  await expect(details).toContainText("Result: exit-code");
  const log = details.getByRole("region", { name: "Log of example-worker" });
  await expect(log).toContainText("Accepted publickey for operator");
  expect((await sentJobs(page, "service_logs"))[0]).toMatchObject({
    confirmed: false,
    operation: {
      max_lines: 500,
      provider: "systemd",
      service: "example-worker.service",
      type: "service_logs",
    },
    privileged: false,
    target_client_ids: [EDGE],
  });
  expect(await pageProblems(page)).toEqual([]);

  await page.keyboard.press("Escape");
  await expect(details).toBeHidden();
  await page.reload();
  await expect(row(page, "sshd.service")).toBeVisible();
});

test("changes a service once, and only in the state that was seen", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the request does not depend on width");
  await installConsoleApiMock(page, { storedAuthSession: true });
  await openAddress(page, `/#/remote/services/${EDGE}`);
  await chooseRowAction(page, "sshd.service", "Restart");
  await unlockWhenAsked(page);
  const question = dialog(page, "Restart sshd on edge-sfo-01 (fo01)?");
  await expect(question).toBeVisible();
  await expect(await sentJobs(page, "service_action")).toEqual([]);
  expect(await pageProblems(page)).toEqual([]);
  await clickTwice(question.getByRole("button", { name: "Restart sshd" }));
  await expect(question).toBeHidden();
  await expect(
    page.getByRole("region", { name: "Notifications" }),
  ).toContainText("sshd restarted");

  const jobs = await sentJobs(page, "service_action");
  expect(jobs).toHaveLength(1);
  expect(jobs[0]).toMatchObject({
    confirmed: true,
    operation: {
      action: "restart",
      expected_active_state: "active",
      expected_enabled_state: "enabled",
      provider: "systemd",
      service: "sshd.service",
      type: "service_action",
    },
    privileged: true,
    selector_expression: `id:${EDGE}`,
    target_client_ids: [EDGE],
  });
  expect(JSON.stringify(jobs[0])).not.toContain("local-super-password");
});

test("offers nothing where the service manager is not known", async ({
  page,
}) => {
  const unsupported = hostServiceInventory(EDGE);
  unsupported.capability = {
    can_enable_disable: false,
    can_inventory: false,
    can_read_logs: false,
    can_start_stop_restart: false,
    enable_backend: null,
    provider: null,
    provider_version: null,
    reason:
      'PID 1 is "tini"; no active supported provider was confirmed (systemd, OpenRC, or SysV init)',
    status: "unsupported",
  };
  unsupported.services = [];
  unsupported.source_job_id = null;
  unsupported.observed_at = null;
  await installConsoleApiMock(page, {
    hostServiceInventoryOverride: unsupported,
    storedAuthSession: true,
  });
  await openAddress(page, `/#/remote/services/${EDGE}`);
  await expect(page.getByText(/PID 1 is "tini"/)).toBeVisible();
  await expect(page.locator("[data-row-id]")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /restart|stop|start$/i }),
  ).toHaveCount(0);
  expect(await sentJobs(page, "service_action")).toEqual([]);
  expect(await pageProblems(page)).toEqual([]);
});

test("temporary enablement is distinct from boot and a log query hands off only this unit", async ({
  page,
}) => {
  const inventory = hostServiceInventory(EDGE);
  inventory.services[0].enabled_state = "enabled-runtime";
  await installConsoleApiMock(page, {
    storedAuthSession: true,
    hostServiceInventoryOverride: inventory,
  });
  await openAddress(page, `/#/remote/services/${EDGE}`);
  const ssh = row(page, "sshd.service");
  await expect(ssh).toContainText("Enabled until reboot");
  await page.getByRole("button", { name: /^Start at boot \d+$/ }).click();
  await expect(ssh).toHaveCount(0);
  await page.getByRole("button", { name: "Show all services" }).click();
  await ssh.click();
  const details = dialog(page, "sshd");
  await expect(
    details.getByRole("button", { name: "Turn on start at boot" }),
  ).toBeVisible();
  await expect(
    details.getByRole("button", { name: "Turn off start at boot" }),
  ).toHaveCount(0);
  await expect(
    details.getByRole("region", { name: "Log of sshd" }),
  ).toContainText("Accepted publickey");
  await details.getByLabel("How much to read").selectOption("custom");
  await details.getByLabel("Last lines").fill("2001");
  await expect(
    details.getByRole("button", { name: "Read lines" }),
  ).toBeDisabled();
  await details.getByLabel("Last lines").fill("89");
  await details.getByRole("button", { name: "Read lines" }).click();
  await expect
    .poll(async () =>
      (await sentJobs(page, "service_logs")).map(
        (job) => job.operation?.max_lines,
      ),
    )
    .toEqual([500, 89]);
  await details
    .getByRole("combobox", { name: "Command" })
    .selectOption({ label: "Errors since yesterday" });
  expect(await pageProblems(page)).toEqual([]);
  await details.getByRole("button", { name: "Edit in Run" }).click();
  await expect(page).toHaveURL(/#\/run$/);
  await expect(page.getByRole("textbox", { name: "Command" })).toHaveValue(
    "journalctl --no-pager --unit sshd.service --priority=err --since=yesterday",
  );
  await expect(page.getByText(/edge-sfo-01/).first()).toBeVisible();
  expect(await sentJobs(page, "shell_argv")).toHaveLength(0);
  expect(await sentJobs(page, "service_action")).toHaveLength(0);
});

test("redetect the service manager after a failed provider check", async ({
  page,
}) => {
  const inventory = hostServiceInventory(EDGE);
  inventory.observed_at = new Date().toISOString();
  inventory.last_attempt = {
    ...inventory.last_attempt!,
    status: "failed",
    message: "host_service_provider_changed",
  };
  await installConsoleApiMock(page, {
    storedAuthSession: true,
    hostServiceInventoryOverride: inventory,
  });
  await openAddress(page, `/#/remote/services/${EDGE}`);
  await page
    .getByRole("button", { name: "Detect service manager again" })
    .click();
  await expect.poll(() => sentJobs(page, "service_inventory")).toHaveLength(1);
  expect((await sentJobs(page, "service_inventory"))[0]).toMatchObject({
    target_client_ids: [EDGE],
    operation: { type: "service_inventory", expected_provider: null },
  });
});

for (const [status, told] of [
  ["failed", "Could not refresh"],
  ["running", null],
] as const) {
  test(`a list whose last refresh is ${status} says ${told ? "why it is old" : "nothing about it"}`, async ({
    page,
  }) => {
    const inventory = hostServiceInventory(EDGE);
    inventory.observed_at = new Date().toISOString();
    inventory.last_attempt = {
      ...inventory.last_attempt!,
      message: "systemctl did not answer within 10 seconds",
      status,
    };
    await installConsoleApiMock(page, {
      hostServiceInventoryOverride: inventory,
      storedAuthSession: true,
    });
    await openAddress(page, `/#/remote/services/${EDGE}`);
    await expect(page.locator("main [data-row-id]").first()).toBeVisible();
    const notice = page
      .locator("main .notice")
      .filter({ hasText: "Could not refresh" });
    await expect(notice).toHaveCount(told ? 1 : 0);
    if (told) {
      await expect(notice).toContainText(
        "Systemctl did not answer within 10 seconds.",
      );
    }
  });
}

test("the next server and the next visit start with what was looked for", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the rules do not depend on width");
  await installConsoleApiMock(page, { storedAuthSession: true });
  await openAddress(page, `/#/remote/services/${EDGE}`);
  const services = page.getByPlaceholder("Search services");
  const failed = page.getByRole("button", { name: /^Failed \d+$/ });
  await services.fill("worker");
  await services.press("Escape");
  await failed.click();
  const switchTo = async (name: RegExp) => {
    await page.locator(".remSwitcher").click();
    await page.getByRole("option", { name }).last().click();
  };
  const visit = (name: string) =>
    page
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { exact: true, name })
      .click();
  await switchTo(/core-fra-02/);
  await expect(page).toHaveURL(/#\/remote\/services\/agent-fra-02$/);
  await expect(services).toHaveValue("worker");
  await expect(failed).toHaveAttribute("aria-pressed", "true");

  // Another tool goes on with the same server, and keeps its own view.
  await visit("Storage");
  await expect(page).toHaveURL(/#\/remote\/storage\/agent-fra-02$/);
  await page.getByRole("button", { name: /^Disks \d+$/ }).click();
  const disks = page.getByPlaceholder("Search devices");
  await disks.fill("vda");
  await disks.press("Escape");
  await switchTo(/edge-sfo-01/);
  await expect(page).toHaveURL(
    new RegExp(`\\?view=disks#/remote/storage/${EDGE}$`),
  );
  await expect(disks).toHaveValue("vda");
  await visit("Services");
  await expect(page).toHaveURL(new RegExp(`#/remote/services/${EDGE}$`));
  await expect(services).toHaveValue("worker");
  await expect(failed).toHaveAttribute("aria-pressed", "true");
  await visit("Storage");
  await expect(
    page.getByRole("button", { name: /^Disks \d+$/ }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(disks).toHaveValue("vda");
});
