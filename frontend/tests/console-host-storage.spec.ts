import { expect, test } from "@playwright/test";
import {
  hostStorageInventory,
  installConsoleApiMock,
} from "./support/consoleLayoutFixtures";
import { pageProblems } from "./support/pageChecks";
import {
  dialog,
  EDGE,
  openAddress,
  refreshTwice,
  row,
  sentJobs,
} from "./support/remoteTools";

const show = (name: string) => ({ exact: true, name }) as const;

test("shows the fullest filesystem first, the disks below it, and every mount", async ({
  page,
}) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  // An address from before the redesign opens the same view.
  await openAddress(
    page,
    `/?storage_client=${EDGE}&storage_view=mounts#/remote/storage`,
  );
  await expect(page).toHaveURL(
    new RegExp(`/\\?view=mounts#/remote/storage/${EDGE}$`),
  );
  const rows = page.locator("[data-row-id]");
  await expect(rows.filter({ hasText: "/srv/archive" })).toContainText("xfs");

  await page.getByRole("button", show("Filesystems")).click();
  await expect(page).not.toHaveURL(/view=/);
  await expect(rows.first()).toContainText("/srv/archive");
  await expect(rows.first()).toContainText("91%");
  await expect(rows.first()).toContainText("Read-only");
  await expect(rows.nth(1)).toContainText("72%");
  await rows.first().click();
  const details = dialog(page, "/srv/archive");
  await expect(details).toContainText("/dev/vdb");
  await details.getByText("Technical details").click();
  await expect(details).toContainText("cloud-archive-001");
  expect(await pageProblems(page)).toEqual([]);
  // A look at a disk often ends in its files.
  await expect(
    details.getByRole("link", { name: /files/i }),
  ).toHaveAttribute("href", `/?path=%2Fsrv%2Farchive#/remote/files/${EDGE}`);
  await page.keyboard.press("Escape");

  await page.getByRole("button", show("Disks")).click();
  await expect(rows.first()).toContainText("vda");
  await expect(rows.nth(1)).toContainText("vda1");
  await expect(page.getByText("2 disks, 644 GB")).toBeVisible();
  await page.reload();
  await expect(rows.nth(1)).toContainText("vda1");
});

test("system mounts are part of what is read from the server", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the request does not depend on width");
  await installConsoleApiMock(page, { storedAuthSession: true });
  await openAddress(page, `/?view=mounts#/remote/storage/${EDGE}`);
  // The list is old, so it is read once by itself.
  await expect.poll(() => sentJobs(page, "storage_inventory")).toHaveLength(1);
  await expect(page.getByRole("button", show("Refresh"))).toBeEnabled();
  const systemMounts = page.getByRole("switch", { name: "System mounts" });
  await expect(systemMounts).not.toBeChecked();
  await systemMounts.click();
  await expect.poll(() => sentJobs(page, "storage_inventory")).toHaveLength(2);
  expect((await sentJobs(page, "storage_inventory"))[1]).toMatchObject({
    confirmed: false,
    destructive: false,
    operation: {
      include_pseudo_mounts: true,
      limit: 2048,
      type: "storage_inventory",
    },
    privileged: false,
    selector_expression: `id:${EDGE}`,
    target_client_ids: [EDGE],
  });
  await refreshTwice(page);
  await expect.poll(() => sentJobs(page, "storage_inventory")).toHaveLength(3);
  await page.waitForTimeout(300);
  expect(await sentJobs(page, "storage_inventory")).toHaveLength(3);
});

test("never invents how full a disk is", async ({ page }) => {
  const legacy = hostStorageInventory(EDGE);
  legacy.capability = {
    ...legacy.capability!,
    can_report_filesystem_usage: false,
    provider: "lsblk_pairs",
    provider_version: "lsblk from util-linux 2.23.2",
    reason:
      "device inventory is supported; this lsblk version does not report FSAVAIL and FSUSE%",
  };
  legacy.devices = legacy.devices.map((device) => ({
    ...device,
    filesystem_available_bytes: null,
    filesystem_used_percent: null,
  }));
  await installConsoleApiMock(page, {
    hostStorageInventoryOverride: legacy,
    storedAuthSession: true,
  });
  await openAddress(page, `/#/remote/storage/${EDGE}`);
  await expect(
    page.getByText(/does not report how full its filesystems are/),
  ).toBeVisible();
  await expect(page.locator("[data-row-id]").first()).toContainText(
    "Not reported",
  );
  await expect(page.getByRole("meter")).toHaveCount(0);
  await expect(page.getByText(/\d%/)).toHaveCount(0);
});

test("says when a server cannot list its disks", async ({ page }) => {
  const unsupported = hostStorageInventory(EDGE);
  unsupported.capability = {
    available_columns: [],
    can_report_filesystem_usage: false,
    provider: null,
    provider_version: null,
    reason: "lsblk is not installed in a standard executable path or PATH",
    status: "unsupported",
  };
  unsupported.devices = [];
  unsupported.mounts = [];
  await installConsoleApiMock(page, {
    hostStorageInventoryOverride: unsupported,
    storedAuthSession: true,
  });
  await openAddress(page, `/#/remote/storage/${EDGE}`);
  await expect(page.getByText(/lsblk is not installed/)).toBeVisible();
  await expect(row(page, "/dev/vda")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /format|unmount|resize/i }),
  ).toHaveCount(0);
  expect(await pageProblems(page)).toEqual([]);
});
