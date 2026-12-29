import { expect, test, type Page } from "@playwright/test";
import {
  backup,
  backupId,
  backupWithoutFile,
  file,
  fileId,
  PLAN_ID,
  plan,
  scheduleOf,
} from "./support/backupFixtures";
import { requestCount, goTo, openAt } from "./support/runHelpers";
import {
  forgetRequests,
  readsOf,
  sendEvent,
  toast,
} from "./support/serverHelpers";

/** Which lists are read again after a change, and how often. */

test.beforeEach(({ isMobile }) => {
  test.skip(isMobile, "what is read does not depend on the width");
});

/** How often each list has been read since the requests were forgotten. */
async function reads(page: Page) {
  const count = async (path: string) => (await readsOf(page, path)).length;
  return {
    backups: await count("/api/v1/backups"),
    history: await requestCount(page, "POST", /\/backups\/search$/),
    coverage: await requestCount(page, "POST", /\/backups\/coverage$/),
    files: await count("/api/v1/backup-artifacts"),
    links: await count("/api/v1/migration-links"),
    plans: await count("/api/v1/backup-policies"),
    prepared: await count("/api/v1/restore-plans"),
    snapshots: (await readsOf(page, "/api/v1/fleet/snapshot")).filter(
      (query) => new URLSearchParams(query).get("mode") === "full",
    ).length,
  };
}

const NOTHING = {
  backups: 0,
  history: 0,
  coverage: 0,
  files: 0,
  links: 0,
  plans: 0,
  prepared: 0,
  snapshots: 0,
};

test("a cleanup invalidates history and the next visit reads one joined page", async ({
  page,
}) => {
  await openAt(page, `#/backups/plan/${PLAN_ID}`, {
    backupArtifactsOverride: [file(1)],
    backupPoliciesOverride: [plan()],
    backupsOverride: [backup(1)],
    schedulesOverride: [scheduleOf(plan())],
  });
  await page.getByRole("button", { exact: true, name: "More" }).click();
  await page.getByRole("menuitem", { name: "Clean up old backups" }).click();
  const sheet = page.getByRole("dialog", { name: "Clean up old backups" });
  await sheet.getByRole("button", { name: "Delete 3 backups" }).click();
  await forgetRequests(page);
  await page
    .getByRole("dialog", { name: "Delete 3 backups?" })
    .getByRole("button", { name: "Delete 3 backups" })
    .click();
  await expect(sheet).toContainText("3 backups removed");
  expect(await reads(page)).toEqual(NOTHING);
  await goTo(page, "#/backups/history");
  await expect
    .poll(() => reads(page))
    .toMatchObject({ backups: 0, files: 0, history: 1 });
});

test("a recovered file refreshes the request and its archive together", async ({
  page,
}) => {
  const waiting = backupWithoutFile(1);
  await openAt(page, `#/backups/run/${backupId(1)}`, {
    backupArtifactsOverride: [],
    backupsOverride: [waiting],
    jobsOverride: [],
  });
  const sheet = page.getByRole("dialog", { name: /Backup of/ });
  await sheet.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Recover the file" }).click();
  await forgetRequests(page);
  await page
    .getByRole("dialog", { name: "Recover the file?" })
    .getByRole("button", { name: "Recover file" })
    .click();
  await expect(toast(page)).toContainText("File recovered");
  await expect(sheet).toContainText("Ready");
  await expect(sheet.getByRole("button", { name: "Restore" })).toBeVisible();
  expect(await reads(page)).toEqual({ ...NOTHING, history: 1 });
});

test("a new backup file refreshes only the visible page, once", async ({
  page,
}) => {
  await openAt(page, "#/backups/history", {
    backupArtifactsOverride: [file(1)],
    backupsOverride: [backup(1)],
  });
  await expect(page.locator("[data-row-id]").first()).toBeVisible();
  await forgetRequests(page);
  await sendEvent(page, {
    artifact_id: fileId(2),
    backup_request_id: backupId(2),
    client_id: "agent-sfo-01",
    type: "backup_artifact_recorded",
  });
  await expect.poll(() => reads(page)).toEqual({ ...NOTHING, history: 1 });
});

/** Every list of these two areas, with what it reads. */
const LISTS = [
  { list: "schedules", path: /\/schedules$/, view: "#/automation/schedules" },
  {
    list: "update lists",
    path: /\/os-updates$/,
    view: "#/automation/os-updates",
  },
  {
    list: "registered builds",
    path: /\/agent-update-releases$/,
    view: "#/automation/agent-updates/releases",
  },
  { list: "backups", path: /\/backups\/coverage$/, view: "#/backups" },
  { list: "backup plans", path: /\/backup-policies$/, view: "#/backups/plans" },
  { list: "backups", path: /\/backups\/search$/, view: "#/backups/history" },
  { list: "backups", path: /\/backups\/search$/, view: "#/backups/restore" },
];

for (const { list, path, view } of LISTS) {
  test(`${view} claims nothing about ${list} it could not read`, async ({
    page,
  }) => {
    // Starts where none of these lists is read.
    await openAt(page, "#/settings/account");
    const mend = await breakReads(page, path);
    await goTo(page, view);
    await expect(page.getByText(`Cannot load the ${list}`)).toBeVisible();
    await expect(page.getByText("The database is busy")).toBeVisible();
    const table = page.getByRole("group", { name: /data grid$/ });
    await expect(table).toHaveCount(0);
    await mend();
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(table).toBeVisible();
    await expect(page.getByText(`Cannot load the ${list}`)).toHaveCount(0);
  });
}

// The update lists belong to their page and start anew with it.
for (const { list, path, view } of LISTS.filter(
  (entry) => entry.list !== "update lists",
)) {
  test(`${view} keeps the ${list} it has read when a refresh fails`, async ({
    page,
  }) => {
    await openAt(page, view, {
      backupPoliciesOverride: [plan()],
      schedulesOverride: [scheduleOf(plan())],
    });
    const rows = page
      .getByRole("group", { name: /data grid$/ })
      .locator("[data-row-id]");
    await expect(rows.first()).toBeVisible();
    const shown = await rows.count();
    await goTo(page, "#/settings/account");
    const mend = await breakReads(page, path);
    await goTo(page, view);
    const notice = page.getByText(`Could not refresh the ${list}`);
    await expect(notice).toBeVisible();
    await expect(rows).toHaveCount(shown);
    await mend();
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(notice).toHaveCount(0);
    await expect(rows).toHaveCount(shown);
  });
}

/** Every read of a list fails until the returned function is called. */
async function breakReads(page: Page, path: RegExp) {
  await page.evaluate((source) => {
    const original = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      const { pathname } = new URL(url, window.location.href);
      const mended = "__mended" in window;
      return mended || !new RegExp(source).test(pathname)
        ? original(input, init)
        : new Response(
            JSON.stringify({ error: "x", message: "The database is busy" }),
            {
              headers: { "Content-Type": "application/json" },
              status: 503,
            },
          );
    };
  }, path.source);
  return () => page.evaluate(() => Object.assign(window, { __mended: true }));
}

test("an exact backup remains accessible during a history outage", async ({
  page,
}) => {
  await openAt(page, "#/settings/account", {
    backupArtifactsOverride: [file(1)],
    backupsOverride: [backup(1)],
  });
  const mend = await breakReads(page, /\/backups\/search$/);
  await goTo(page, `#/backups/run/${backupId(1)}`);
  const detail = page.getByRole("dialog", { name: /^Backup of/ });
  await expect(detail).toContainText("Ready");
  await expect(
    detail.getByRole("button", { name: "Restore", exact: true }),
  ).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Cannot load the backups")).toBeVisible();
  await mend();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator(`[data-row-id="${backupId(1)}"]`)).toHaveCount(1);
});
