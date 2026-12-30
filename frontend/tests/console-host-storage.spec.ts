import { readFile } from "node:fs/promises";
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
  await expect(details.getByRole("link", { name: /files/i })).toHaveAttribute(
    "href",
    `/?path=%2Fsrv%2Farchive#/remote/files/${EDGE}`,
  );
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
  await expect(
    page
      .locator("[data-row-id]")
      .first()
      .getByText("Not reported", { exact: true }),
  ).toHaveCount(2);
  await expect(page.locator("[data-row-id]").first()).not.toContainText(
    /537 GB|107 GB/,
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

test("the reported snapshot includes the mount policy and a path with spaces stays one argument in Run", async ({
  page,
}) => {
  const inventory = hostStorageInventory(EDGE);
  const path = "/srv/store for ops";
  const device = inventory.devices.find((item) => item.path === "/dev/vdb")!;
  device.mount_points = [path];
  const mount = inventory.mounts.find((item) => item.source === device.path)!;
  mount.target = path;
  mount.source = "/dev/disk/by-label/archive";
  await installConsoleApiMock(page, {
    storedAuthSession: true,
    hostStorageInventoryOverride: inventory,
  });
  await openAddress(page, `/#/remote/storage/${EDGE}`);
  const pending = page.waitForEvent("download");
  await page
    .getByRole("button", {
      name: "Download reported storage inventory as JSON",
    })
    .click();
  const result = await pending;
  expect(JSON.parse(await readFile(await result.path(), "utf8"))).toMatchObject(
    {
      client_id: EDGE,
      devices_truncated: false,
      mounts_truncated: false,
      mounts: expect.arrayContaining([
        expect.objectContaining({ target: path, read_only: true }),
      ]),
    },
  );
  const first = page.locator("[data-row-id]").first();
  await expect(first).toContainText("Read-only");
  await first.click();
  const details = dialog(page, path);
  await details.getByText("Related devices and mounts").click();
  await expect(details).toContainText("inode64");
  await details.getByText("Storage commands").click();
  await expect(details.getByRole("combobox", { name: "Command" })).toHaveValue(
    "Space by subfolder",
  );
  expect(await pageProblems(page)).toEqual([]);
  await details.getByRole("button", { name: "Edit in Run…" }).click();
  await expect(page.getByRole("textbox", { name: "Command" })).toHaveValue(
    "du -x -h -d 1 -- '/srv/store for ops'",
  );
  expect(await sentJobs(page, "shell_argv")).toHaveLength(0);
});

test("opening a mount from a server tab keeps the same server and folder in Files", async ({
  page,
}) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  await openAddress(page, `/#/server/${EDGE}/storage`);
  await page
    .locator("[data-row-id]")
    .filter({ hasText: "/srv/archive" })
    .first()
    .click();
  const link = dialog(page, "/srv/archive").getByRole("link", {
    name: "Open the files here",
  });
  const address = `/?path=%2Fsrv%2Farchive#/server/${EDGE}/files`;
  await expect(link).toHaveAttribute("href", address);
  await link.click();
  await expect(page).toHaveURL(address);
  await expect(
    page.locator(".pageObjectTabs").getByRole("link", show("Files")),
  ).toHaveAttribute("aria-current", "page");
  await page.goBack();
  await expect(page).toHaveURL(`/#/server/${EDGE}/storage`);
  await expect(
    page.locator("[data-row-id]").filter({ hasText: "/srv/archive" }).first(),
  ).toBeVisible();
});
