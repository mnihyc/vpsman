import { expect, test, type Page, type Route } from "@playwright/test";
import type {
  ArtifactCleanupPreviewRecord,
  MonitoringShareView,
  PingTargetView,
  ServerJobRecord,
} from "../src/types";
import {
  setAddress,
  onlyPhoneTestsOnPhones,
  openConsoleAt,
  sent,
} from "./support/configActions";
import { fillUnlockDialog, openListedPage } from "./support/consoleNavigation";
import { pageProblems } from "./support/pageChecks";

onlyPhoneTestsOnPhones();

const LISTS = "#/settings/maintenance";
const FILES = "#/settings/maintenance/files";
const SIGNED = expect.objectContaining({
  assertion_hex: expect.stringMatching(/^[0-9a-f]{64}$/),
});

/* Saved server lists --------------------------------------------------------------------- */

const PING = {
  id: "11111111-aaaa-4111-8111-111111111111",
  name: "Frankfurt gateway",
  selector_expression: "id:*",
  target_client_ids: ["agent-sfo-01"],
  target_update_available: true,
  target_update_evidence_available: true,
  updated_at: "2026-06-01T08:00:00Z",
} as PingTargetView;

const SHARE = {
  id: "22222222-aaaa-4222-8222-222222222222",
  name: "Status page",
  selector_expression: "id:*",
  status: "active",
  target_client_ids: ["agent-sfo-01", "agent-fra-02"],
  target_update_available: true,
  target_update_evidence_available: true,
  updated_at: "2026-06-01T08:00:00Z",
} as MonitoringShareView;

const change = {
  added_client_ids: ["agent-nyc-03"],
  removed_client_ids: [],
  selector_expression: "id:*",
  unchanged_count: 2,
};

type Updates = Array<{ body: Record<string, unknown>; kind: "ping" | "share" }>;

/** Ping targets and shared pages with one outdated list each. */
async function installLists(
  page: Page,
  answers: {
    /** Answers the confirmed update of the ping targets. */
    confirmPing?: (route: Route) => Promise<void>;
    listPing?: (route: Route) => Promise<void>;
    noChange?: boolean;
  } = {},
): Promise<Updates> {
  const updates: Updates = [];
  let pingCurrent = false;
  let shareCurrent = false;
  await page.route(/\/api\/v1\/ping-targets(?:[/?].*)?$/, async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      if (answers.listPing) return answers.listPing(route);
      return route.fulfill({ json: pingCurrent ? [] : [PING] });
    }
    const body = request.postDataJSON();
    updates.push({ body, kind: "ping" });
    if (body.confirmed && answers.confirmPing) return answers.confirmPing(route);
    pingCurrent ||= body.confirmed;
    return route.fulfill({
      json: {
        applied: body.confirmed,
        changes: [
          {
            ...change,
            added_client_ids: answers.noChange ? [] : change.added_client_ids,
            target_id: PING.id,
            target_name: PING.name,
          },
        ],
        preview_hash: "ping-hash",
        runtime_sync: [],
      },
    });
  });
  await page.route(/\/api\/v1\/monitoring-shares(?:[/?].*)?$/, async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      return route.fulfill({ json: shareCurrent ? [] : [SHARE] });
    }
    const body = request.postDataJSON();
    updates.push({ body, kind: "share" });
    shareCurrent ||= body.confirmed;
    return route.fulfill({
      json: {
        applied: body.confirmed,
        changes: [{ ...change, share_id: SHARE.id, share_name: SHARE.name }],
        preview_hash: "share-hash",
        revisions: [],
      },
    });
  });
  return updates;
}

async function scheduleUpdates(page: Page) {
  return (
    await sent<{ body: { items: unknown[] }; path: string }>(
      page,
      "scheduleActions",
    )
  ).filter(({ path }) => path.endsWith("/update-targets"));
}

const row = (page: Page, name: string) =>
  page.getByRole("row", { name: new RegExp(name) });

test("all outdated lists are reviewed by server and updated together", async ({
  page,
}) => {
  const updates = await installLists(page);
  await openConsoleAt(page, LISTS);
  await expect(page.getByText("3 lists out of date")).toBeVisible();
  await expect(row(page, "edge-health-hourly")).toContainText(
    /Removed \(1\): core-fra-02/,
  );
  await expect(row(page, "Frankfurt gateway")).toContainText("Ping target");
  await page.getByRole("button", { name: "Update all 3" }).click();

  const review = page.getByRole("dialog", {
    name: "Update the servers of 3 lists?",
  });
  const lists = review.getByRole("listitem");
  await expect(lists).toHaveCount(3);
  await expect(lists.nth(0)).toContainText(/edge-health-hourly.*core-fra-02/s);
  await expect(lists.nth(1)).toContainText(/Frankfurt gateway.*backup-nyc-03/s);
  await expect(lists.nth(2)).toContainText(/Status page.*backup-nyc-03/s);
  // Looking changes nothing.
  expect(updates.every(({ body }) => body.confirmed === false)).toBe(true);
  expect(await scheduleUpdates(page)).toEqual([]);

  await review.getByRole("button", { name: "Update 3 lists" }).click();
  await fillUnlockDialog(page);
  await expect(page.getByText("Servers of 3 lists updated")).toBeVisible();
  await expect(
    page.getByText("All saved server lists are up to date").first(),
  ).toBeVisible();

  const [schedules, ...more] = await scheduleUpdates(page);
  expect(more).toEqual([]);
  expect(schedules.body).toEqual({
    confirmed: true,
    items: [
      {
        expected_definition_revision: expect.any(Number),
        privilege_assertion: SIGNED,
        schedule_id: expect.any(String),
      },
    ],
  });
  expect(updates.filter(({ body }) => body.confirmed)).toEqual([
    {
      body: {
        confirmed: true,
        preview_hash: "ping-hash",
        target_ids: [PING.id],
      },
      kind: "ping",
    },
    {
      body: {
        confirmed: true,
        preview_hash: "share-hash",
        share_ids: [SHARE.id],
      },
      kind: "share",
    },
  ]);
});

test("ping targets and shared pages need no unlock", async ({ page }) => {
  const updates = await installLists(page);
  await openConsoleAt(page, LISTS);
  await row(page, "Status page").getByRole("checkbox").check();
  await page
    .getByRole("toolbar", { name: "Selection" })
    .getByRole("button", { name: "Update servers" })
    .click();
  const review = page.getByRole("dialog", {
    name: "Update the servers of Status page?",
  });
  await review.getByRole("button", { name: "Update servers" }).click();
  await expect(page.getByText("Servers of 1 list updated")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(updates.map(({ kind }) => kind)).toEqual(["share", "share"]);
});

test("one kind that cannot be read does not hide the others", async ({
  page,
}) => {
  await installLists(page, {
    listPing: (route) => route.fulfill({ json: { error: "x" }, status: 503 }),
  });
  await openConsoleAt(page, LISTS);
  const notice = page.getByText("Not everything could be checked");
  await expect(notice).toBeVisible();
  // So it does not say how many there are, but offers what it knows.
  await expect(page.getByText(/lists? out of date/)).toHaveCount(0);
  await expect(row(page, "edge-health-hourly")).toBeVisible();
  await expect(row(page, "Status page")).toBeVisible();
  await expect(page.getByRole("button", { name: "Update all 2" })).toBeEnabled();
});

test("what could not be updated stays in the list, with the reason", async ({
  page,
}) => {
  await installLists(page, {
    confirmPing: (route) =>
      route.fulfill({
        json: { error: "ping_target_preview_stale" },
        status: 409,
      }),
  });
  await openConsoleAt(page, LISTS);
  await page.getByRole("button", { name: "Update all 3" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Update 3 lists" })
    .click();
  await fillUnlockDialog(page);
  await expect(
    page.getByText("Servers of 2 lists updated, with problems"),
  ).toBeVisible();
  await expect(page.getByText(/^Ping targets: /)).toBeVisible();
  await expect(row(page, "Frankfurt gateway")).toBeVisible();
  await expect(row(page, "Status page")).toHaveCount(0);
});

test("a cancelled unlock sends nothing and keeps the review", async ({
  page,
}) => {
  const updates = await installLists(page);
  await openConsoleAt(page, LISTS);
  await page.getByRole("button", { name: "Update all 3" }).click();
  const review = page.getByRole("dialog", { name: /^Update the servers of 3/ });
  await review.getByRole("button", { name: "Update 3 lists" }).click();
  await page
    .getByRole("dialog", { name: /unlock/i })
    .getByRole("button", { name: "Cancel" })
    .click();
  await expect(
    review.getByRole("button", { name: "Update 3 lists" }),
  ).toBeEnabled();
  expect(await scheduleUpdates(page)).toEqual([]);
  expect(updates.filter(({ body }) => body.confirmed)).toEqual([]);
  await review.getByRole("button", { name: "Cancel" }).click();
  await expect(review).toHaveCount(0);
});

test("the control plane has the last word on what is outdated", async ({
  page,
}) => {
  await installLists(page, { noChange: true });
  await openConsoleAt(page, LISTS);
  await row(page, "Frankfurt gateway").getByRole("checkbox").check();
  await page
    .getByRole("toolbar", { name: "Selection" })
    .getByRole("button", { name: "Update servers" })
    .click();
  await expect(page.getByText("Nothing to update")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

/* Stored files ------------------------------------------------------------------------------ */

const ask = (page: Page) =>
  page.getByRole("button", { name: "See what would be deleted" });
const deletion = (page: Page) =>
  page.getByRole("button", { name: /^Delete \d+ files?$/ });

/** Every request about stored files, in order. */
function watchFiles(page: Page) {
  const asked: Array<{ body: Record<string, unknown> | null; path: string }> = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.includes("/server-jobs") && request.method() === "POST") {
      asked.push({ body: request.postDataJSON(), path: pathname });
    }
  });
  return asked;
}

test("old files are shown first and deleted exactly as shown", async ({
  page,
}) => {
  const asked = watchFiles(page);
  await openConsoleAt(page, FILES);
  await expect(page.getByText("No clean-ups yet")).toBeVisible();
  await expect(deletion(page)).toHaveCount(0);
  await page.getByRole("checkbox", { name: /^Backups/ }).check();
  const answer = page.waitForResponse(/artifact-cleanup\/preview$/);
  await ask(page).click();
  const preview = (await (
    await answer
  ).json()) as ArtifactCleanupPreviewRecord;

  // Six match, but the backup history still needs one of them.
  expect(preview).toMatchObject({
    matched_count: 6,
    reference_protected_count: 1,
  });
  await expect(
    page.getByRole("heading", { name: "5 files would be deleted" }),
  ).toBeVisible();
  await expect(
    page.getByText("1 file, still used by the backup history"),
  ).toBeVisible();
  await expect(page.getByText("To free", { exact: true })).toBeVisible();
  const transfer = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download full list" }).click();
  const download = await transfer;
  expect(download.suggestedFilename()).toMatch(/^cleanup-.*\.json$/);
  let snapshot = "";
  for await (const bytes of await download.createReadStream())
    snapshot += bytes.toString();
  expect(JSON.parse(snapshot)).toMatchObject({
    preview_hash: preview.preview_hash,
    reference_protected_count: 1,
    matched_count: 6,
  });
  expect(JSON.parse(snapshot).representative_objects).toHaveLength(6);
  await expect(
    page.getByRole("row", { name: /backups\/762d35\/8\.tar/ }),
  ).toContainText("stays, still used");

  await deletion(page).click();
  const dialog = page.getByRole("dialog", { name: "Delete 5 files?" });
  const confirm = dialog.getByRole("button", { name: "Delete 5 files" });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("Type DELETE to confirm").fill("delete");
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("Type DELETE to confirm").fill("DELETE");
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  expect(asked.at(-1)).toEqual({
    body: {
      confirmed: true,
      domains: ["job_output", "file_transfer", "backup_artifact"],
      expression: preview.expression,
      preview_hash: preview.preview_hash,
    },
    path: "/api/v1/server-jobs/artifact-cleanup",
  });

  // Done: the question starts over and the history tells the rest.
  await expect(deletion(page)).toHaveCount(0);
  const [job] = [page.getByRole("row", { name: /Transferred files/ })];
  await expect(job).toContainText("6 files to check");
  await expect(job).toContainText("5 of 6 files deleted, 1 skipped", {
    timeout: 20_000,
  });
  await job.click();
  await expect(page.getByRole("dialog", { name: "Clean-up" })).toContainText(
    "Finished",
  );
});

test("the age is asked in a way the control plane can answer", async ({
  page,
}) => {
  const asked = watchFiles(page);
  await openConsoleAt(page, FILES);
  await ask(page).click();
  await expect(
    page.getByRole("heading", { name: "4 files would be deleted" }),
  ).toBeVisible();
  expect(asked[0].body?.expression).toMatch(
    /artifact\.created_at < "\d{4}-\d{2}-\d{2}T00:00:00Z"/,
  );
  await page.getByLabel("Older than, in days").fill("1000");
  await ask(page).click();
  await expect(page.getByText("No file matches")).toBeVisible();
  await expect(deletion(page)).toHaveCount(0);
  await page.getByLabel("Older than, in days").fill("0");
  await expect(page.getByText("Files of any age")).toBeVisible();
  await ask(page).click();
  await expect(
    page.getByRole("heading", { name: "5 files would be deleted" }),
  ).toBeVisible();
});

test("a look at the saved lists keeps what was chosen for the files", async ({
  page,
}) => {
  await openConsoleAt(page, FILES);
  const path = page.getByRole("textbox", { name: "Path starts with" });
  await path.fill("job-output/");
  await page.getByLabel("Older than, in days").fill("45");
  await openListedPage(page, "Saved server lists");
  await expect(path).toHaveCount(0);
  await openListedPage(page, "Stored files");
  await expect(path).toHaveValue("job-output/");
  await expect(page.getByLabel("Older than, in days")).toHaveValue("45");
});

test("an answer to an older question is never used", async ({ page }) => {
  await openConsoleAt(page, FILES);
  const path = page.getByRole("textbox", { name: "Path starts with" });
  await path.fill("job-output/");
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/artifact-cleanup\/preview$/, async (route) => {
    if (route.request().postData()?.includes("job-output/")) await held;
    await route.fallback();
  });
  const late = page.waitForResponse(/artifact-cleanup\/preview$/);
  await ask(page).click();
  await path.fill("file-transfer-sources/");
  await expect(ask(page)).toBeEnabled();
  release();
  await late;
  await expect(page.getByRole("heading", { name: /would be deleted/ })).toHaveCount(0);

  await ask(page).click();
  await expect(
    page.getByRole("heading", { name: "1 file would be deleted" }),
  ).toBeVisible();
  // Any change makes the answer on screen an old one, too.
  await path.fill("file-transfer-sources/x");
  await expect(deletion(page)).toHaveCount(0);
});

test("a full export rechecks the reviewed exclusions and rejects a changed answer", async ({
  page,
}) => {
  await openConsoleAt(page, FILES);
  const items = Array.from({ length: 25 }, (_, i) => ({
    domain: "job_output",
    id: String(i),
    object_key: `archive/${i}.txt`,
    status: "active",
    created_at: "2026-03-01T10:00:00Z",
    size_bytes: 10,
    reference_protected: false,
  }));
  let changed = false;
  await page.route(/artifact-cleanup\/preview$/, async (route) => {
    const { expression, domains, include_all } = route.request().postDataJSON();
    await route.fulfill({
      json: {
        expression,
        domains,
        matched_bytes: 250,
        matched_count: 25,
        retained_count: 25,
        reference_protected_count: 0,
        oldest_created_at: items[0].created_at,
        newest_created_at: items[0].created_at,
        preview_hash: changed ? "b".repeat(64) : "a".repeat(64),
        representative_objects: include_all ? items : items.slice(0, 20),
      },
    });
  });
  await ask(page).click();
  const button = page.getByRole("button", { name: "Download full list" });
  const transfer = page.waitForEvent("download");
  await button.click();
  const download = await transfer;
  let text = "";
  for await (const chunk of await download.createReadStream())
    text += chunk.toString();
  expect(JSON.parse(text).representative_objects).toEqual(items);
  changed = true;
  await button.click();
  await expect(
    page.getByText("The matching files changed.", { exact: false }),
  ).toBeVisible();
  await expect(deletion(page)).toHaveCount(0);
});

test("files that changed since the answer are not deleted", async ({
  page,
}) => {
  await openConsoleAt(page, FILES);
  await ask(page).click();
  await deletion(page).click();
  // Another admin deletes the job output in the meantime.
  await page.evaluate(async () => {
    const post = (path: string, body: unknown) =>
      fetch(`/api/v1/server-jobs/artifact-cleanup${path}`, {
        body: JSON.stringify(body),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      }).then((response) => response.json());
    const question = {
      domains: ["job_output"],
      expression: 'artifact.status = "active"',
    };
    const { preview_hash } = await post("/preview", question);
    await post("", { ...question, confirmed: true, preview_hash });
    await fetch("/api/v1/server-jobs");
  });
  const dialog = page.getByRole("dialog", { name: "Delete 4 files?" });
  await dialog.getByLabel("Type DELETE to confirm").fill("DELETE");
  await dialog.getByRole("button", { name: "Delete 4 files" }).click();
  await expect(dialog.getByRole("alert")).toContainText(
    "The files changed since you looked.",
  );
});

test("a clean-up can be cancelled until it starts", async ({ page }) => {
  await openConsoleAt(page, FILES);
  await ask(page).click();
  await deletion(page).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Type DELETE to confirm").fill("DELETE");
  await dialog.getByRole("button", { name: "Delete 4 files" }).click();
  await expect(dialog).toHaveCount(0);
  const job = page.getByRole("row", { name: /files to check/ });
  await job.getByRole("button").last().click();
  await page.getByRole("menuitem", { name: "Cancel" }).click();
  const answer = page.waitForResponse(/\/cancel$/);
  await page
    .getByRole("dialog", { name: "Cancel this clean-up?" })
    .getByRole("button", { name: "Cancel clean-up" })
    .click();
  expect(((await (await answer).json()) as ServerJobRecord).status).toBe(
    "canceled",
  );
  await expect(page.getByRole("row", { name: /Nothing deleted/ })).toBeVisible();
});

test("wrong entries are named before anything is asked", async ({ page }) => {
  const asked = watchFiles(page);
  await openConsoleAt(page, FILES);
  await page.getByLabel("Older than, in days").fill("5000");
  await expect(page.getByText("Enter 0 to 3650 days.")).toBeVisible();
  await expect(ask(page)).toBeDisabled();
  await page.getByLabel("Older than, in days").fill("30");
  await page.getByRole("checkbox", { name: /^Job output/ }).uncheck();
  await page.getByRole("checkbox", { name: /^Transferred files/ }).uncheck();
  await expect(ask(page)).toBeDisabled();
  await page.getByRole("checkbox", { name: /^Job output/ }).check();
  await page.getByRole("textbox", { name: "Condition" }).fill("artifact.size >");
  await ask(page).click();
  await expect(page.getByRole("alert")).toContainText(
    "The condition cannot be read.",
  );
  await expect(page.getByRole("textbox", { name: "Condition" })).toHaveValue(
    "artifact.size >",
  );
  expect(asked).toHaveLength(1);
});

/* Who may see any of it -------------------------------------------------------------------------- */

test("other roles are told so, and nothing is asked for them", async ({
  page,
}) => {
  const asked: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (/server-jobs|monitoring-shares|ping-targets/.test(pathname)) {
      asked.push(pathname);
    }
  });
  await openConsoleAt(page, LISTS, { operatorRoleOverride: "operator" });
  await expect(page.getByText("Only admins can do maintenance")).toBeVisible();
  await setAddress(page, FILES);
  await expect(page.getByText("Only admins can do maintenance")).toBeVisible();
  await expect(ask(page)).toHaveCount(0);
  await setAddress(page, "#/settings/control-plane");
  await expect(
    page.getByText("Only admins can see the control plane settings"),
  ).toBeVisible();
  expect(asked).toEqual([]);
  expect(
    await page.evaluate(
      () =>
        (
          window as unknown as {
            __vpsmanTestRequests: { suiteConfigReads: number };
          }
        ).__vpsmanTestRequests.suiteConfigReads,
    ),
  ).toBe(0);
});

test("both views read well on a phone", async ({ page }) => {
  await page.setViewportSize({ height: 700, width: 360 });
  await installLists(page);
  await openConsoleAt(page, LISTS);
  await expect(page.getByText("3 lists out of date")).toBeVisible();
  expect(await pageProblems(page)).toEqual([]);
  await page.getByRole("button", { name: "Update all 3" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(await pageProblems(page)).toEqual([]);
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await setAddress(page, FILES);
  await ask(page).click();
  await expect(deletion(page)).toBeVisible();
  // The form is longer than the screen; its title belongs to the check.
  await page.getByRole("heading", { level: 1 }).scrollIntoViewIfNeeded();
  expect(await pageProblems(page)).toEqual([]);
});
