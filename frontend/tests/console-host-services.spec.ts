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
