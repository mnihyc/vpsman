import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  fillUnlockDialog,
  openListedPage,
  waitForConsoleShell,
  waitForPageReady,
} from "./support/consoleNavigation";
import { fleetOf } from "./support/jobFixtures";
import { pageProblems } from "./support/pageChecks";
import {
  openAt,
  answeredBodies,
  answerWith,
  type SubmittedJob,
} from "./support/runHelpers";
import { readsOf } from "./support/serverHelpers";
import {
  BACKUP_ID,
  endedRestore,
  installRestoreMock,
  preparedRestore,
  savedBackup,
  savedFile,
} from "./support/restoreMock";

const SOURCE = "agent-sfo-01";
const OTHER = "agent-fra-02";
const folderOn = (serverId: string) =>
  `/var/lib/vpsman/restores/${BACKUP_ID}/${serverId}`;
/** The file travels in parts, and each of them is a job. */
const COPYING = { timeout: 20_000 };

// Every step waits for a job, so the whole way takes its time.
test.describe.configure({ timeout: 90_000 });

test("copies a backup, tests it, restores it and takes it back", async ({
  page,
}) => {
  const mock = await installRestoreMock(page);
  await open(page, "#/backups/restore");
  await expect(page.getByText("1 backup can be restored")).toBeVisible();
  await page.getByRole("link", { name: /edge-sfo-01/ }).click();
  await expect(page).toHaveURL(new RegExp(`#/backups/restore/${BACKUP_ID}$`));
  const sheet = page.getByRole("dialog", { name: /Restore edge-sfo-01/ });
  const steps = sheet.getByRole("list", { name: "Steps" });
  await expect(steps).toContainText("Into /tmp, readable by root only");
  expect(await pageProblems(page)).toEqual([]);

  // One click brings the file there and reads it, without changing anything.
  await sheet.getByRole("button", { name: "Copy and test" }).click();
  await fillUnlockDialog(page);
  await expect(steps).toContainText(
    "Passed: 2 files would be restored.",
    COPYING,
  );
  await expect(steps).toContainText(/Copied/);
  const server = mock.servers.server(SOURCE);
  const copy = `/tmp/vpsman-restore-${BACKUP_ID}.tar`;
  expect(server.text(copy)?.length).toBe(savedFile.size_bytes);
  expect(server.nodes.get(copy)?.mode).toBe(0o600);
  expect(mock.jobs).toHaveLength(1);
  expect(mock.jobs[0]).toMatchObject({
    argv: [],
    command: "restore",
    confirmed: true,
    destructive: false,
    force_unprivileged: false,
    max_timeout_secs: 900,
    operation: {
      archive_path: copy,
      archive_sha256_hex: savedFile.sha256_hex,
      archive_size_bytes: savedFile.size_bytes,
      archive_transfer_session_id: expect.any(String),
      destination_root: folderOn(SOURCE),
      dry_run: true,
      include_config: false,
      paths: savedBackup.paths,
      post_restore_argv: [],
      source_backup_request_id: BACKUP_ID,
      type: "restore",
    },
    privilege_assertion: {
      assertion_hex: expect.stringMatching(/^[0-9a-f]+$/),
    },
    privileged: true,
    selector_expression: `id:${SOURCE}`,
    target_client_ids: [SOURCE],
  });

  // The copy that is there is used again.
  await dismissToasts(page);
  await sheet.getByRole("button", { exact: true, name: "Restore" }).click();
  const question = page.getByRole("dialog", {
    name: /Restore this backup on edge-sfo-01/,
  });
  await expect(question).toContainText(
    "2 files go into a folder of their own. Files in use are not touched.",
  );
  await expect(question).toContainText(folderOn(SOURCE));
  await expect(question).toContainText("Nothing is run");
  expect(mock.jobs).toHaveLength(1);
  await question.getByRole("button", { name: /^Restore on/ }).dblclick();
  await expect(question).toBeHidden();
  await expect(steps).toContainText("2 files restored.");
  expect(mock.servers.sent("file_transfer_start")).toHaveLength(1);
  expect(mock.jobs).toHaveLength(2);
  expect(mock.jobs[1]).toMatchObject({
    destructive: true,
    operation: { ...mock.jobs[0].operation, dry_run: false },
  });
  expect(mock.jobs[1].job_id).not.toBe(mock.jobs[0].job_id);
  expect(server.text("/etc/hosts")).toContain("::1 localhost");
  expect(server.text(`${folderOn(SOURCE)}/etc/hosts`)).toContain("old-gateway");
  await expect(sheet.getByRole("button", { name: "Done" })).toBeVisible();

  await sheet.getByRole("button", { name: "Undo restore" }).click();
  const undo = page.getByRole("dialog", { name: /Undo the restore on/ });
  await undo.getByRole("button", { name: "Undo restore" }).click();
  await expect(undo).toBeHidden();
  await expect(steps).toContainText("Undone. 2 files put back as before.");
  await expect(sheet.getByRole("button", { name: "Undo restore" })).toHaveCount(
    0,
  );
  expect(server.text(`${folderOn(SOURCE)}/etc/hosts`)).toBeNull();
  expect(mock.jobs[2]).toMatchObject({
    command: "restore_rollback",
    confirmed: true,
    destructive: true,
    operation: {
      restored_files: [
        {
          archive_path: "/etc/hostname",
          destination_path: `${folderOn(SOURCE)}/etc/hostname`,
          restored_sha256_hex: expect.stringMatching(/^[0-9a-f]{64}$/),
          restored_size_bytes: 12,
          rollback_path: null,
        },
        { archive_path: "/etc/hosts" },
      ],
      source_restore_job_id: mock.jobs[1].job_id,
      type: "restore_rollback",
    },
    privileged: true,
    selector_expression: `id:${SOURCE}`,
  });
  expect(
    JSON.stringify([...mock.jobs, ...mock.servers.requests]),
  ).not.toContain("local-super-password");
});

test("opening a prepared restore keeps the exact draft when two share a target", async ({
  page,
}) => {
  const mock = await installRestoreMock(page);
  for (const note of ["First rehearsal", "Second rehearsal"]) {
    mock.plans.push(
      preparedRestore({
        note,
        paths: [savedBackup.paths[mock.plans.length]],
        target_client_id: OTHER,
      }),
    );
  }
  await open(page, "#/backups/restore/prepared");
  await page.getByText("Second rehearsal").click();
  const sheet = page.getByRole("dialog", { name: /Restore edge-sfo-01/ });
  await expect(sheet).toContainText("Second rehearsal");
  await expect(sheet).not.toContainText("First rehearsal");
  await expect(sheet).toContainText("/srv/rehearsal");
  await sheet.getByRole("button", { name: "Copy and test" }).click();
  await fillUnlockDialog(page);
  await expect.poll(() => mock.jobs.length, COPYING).toBe(1);
  expect(mock.jobs[0]).toMatchObject({
    target_client_ids: [OTHER],
    operation: {
      dry_run: true,
      destination_root: "/srv/rehearsal",
      paths: mock.plans[1].paths,
    },
  });
  expect(mock.linkRequests).toHaveLength(0);
});

test("a prepared restore keeps its destination, paths and replacement beyond the first thousand", async ({
  page,
}) => {
  const plans = Array.from({ length: 1001 }, (_, i) =>
    preparedRestore({
      destination_root: "/srv/copy/" + i,
      id: "d0000000-1111-4222-8333-" + String(i).padStart(12, "0"),
      note: "Rehearsal " + i,
      paths: [savedBackup.paths[1]],
      target_client_id: i === 1000 ? OTHER : "other-target",
    }),
  );
  const links = plans.map(({ id, ...plan }, i) => ({
    ...plan,
    id: "e" + id.slice(1),
    restore_plan_id: id,
    status: "linked_metadata_only" as const,
    note: "Moved " + i,
  }));
  await page.addInitScript(
    (id) =>
      window.localStorage.setItem(
        "vpsman.fleetViews",
        JSON.stringify({ query: "id:" + id }),
      ),
    OTHER,
  );
  await openAt(page, "#/backups/restore/prepared/" + plans[1000].id, {
    backupsOverride: [savedBackup],
    backupArtifactsOverride: [savedFile],
    restorePlansOverride: plans,
    migrationLinksOverride: links,
  });
  const sheet = page.getByRole("dialog", { name: /^Restore edge-sfo/ });
  await expect(sheet).toContainText("Rehearsal 1000");
  await expect(sheet).toContainText("Moved 1000");
  await expect(sheet).toContainText("/srv/copy/1000");
  await expect(sheet).toContainText(savedBackup.paths[1]);
  await expect(sheet).not.toContainText(savedBackup.paths[0]);
  await page.keyboard.press("Escape");
  const grid = page.getByRole("group", { name: "Prepared restores data grid" });
  await expect(grid.locator("[data-row-id]")).toHaveCount(1);
  await expect(grid).toContainText("Moved 1000");
});

test("prepared restores explain the first step before a draft is saved", async ({
  page,
}) => {
  await openAt(page, "#/backups/restore/prepared");
  await page.getByRole("link", { name: "Choose a backup" }).click();
  await expect(page).toHaveURL(/#\/backups\/restore$/);
});

test("moves a backup to a new server and records what it replaces", async ({
  page,
}) => {
  const mock = await installRestoreMock(page);
  const sheet = await openRestore(page);
  await sheet.getByRole("button", { name: "Another server" }).click();
  await sheet
    .getByRole("button", { exact: true, name: "Other server" })
    .click();
  await page.getByRole("option", { name: /core-fra-02/ }).click();
  await expect(page).toHaveURL(new RegExp(`/${BACKUP_ID}/${OTHER}$`));
  const steps = sheet.getByRole("list", { name: "Steps" });
  await expect(steps).toContainText("Copy the file to core-fra-02");

  await sheet
    .getByRole("checkbox", { name: /core-fra-02 .*replaces edge-sfo-01/ })
    .check();
  const note = sheet.getByLabel("Note (optional)", { exact: true });
  await note.fill("moved to Frankfurt");
  // A look at the old server keeps the new one and what was said about it.
  await sheet.getByRole("button", { name: /Back to edge-sfo/ }).click();
  await expect(steps).toContainText("Copy the file to edge-sfo-01");
  await expect(note).toHaveCount(0);
  await sheet.getByRole("button", { name: "Another server" }).click();
  await expect(page).toHaveURL(new RegExp(`/${BACKUP_ID}/${OTHER}$`));
  await expect(note).toHaveValue("moved to Frankfurt");
  await sheet.getByRole("button", { name: "Restore", exact: true }).click();
  await fillUnlockDialog(page);
  const question = page.getByRole("dialog", {
    name: /Restore this backup on core-fra-02/,
  });
  await expect(question).toContainText(
    /core-fra-02 .*replaces edge-sfo-01/,
    COPYING,
  );
  await question.getByRole("button", { name: /^Restore on/ }).click();
  await expect(steps).toContainText("2 files restored.");

  // The record names the same files and folder as the job, or it is refused.
  expect(mock.planRequests).toEqual([
    {
      confirmed: true,
      destination_root: folderOn(OTHER),
      include_config: false,
      note: "moved to Frankfurt",
      paths: savedBackup.paths,
      privilege_assertion: expect.anything(),
      source_backup_request_id: BACKUP_ID,
      target_client_id: OTHER,
    },
  ]);
  expect(mock.linkRequests).toEqual([
    {
      confirmed: true,
      note: "moved to Frankfurt",
      privilege_assertion: expect.anything(),
      restore_plan_id: mock.plans[0].id,
    },
  ]);
  expect(mock.jobs).toHaveLength(1);
  expect(mock.jobs[0]).toMatchObject({
    destructive: true,
    operation: {
      destination_root: folderOn(OTHER),
      include_config: false,
      paths: savedBackup.paths,
    },
    target_client_ids: [OTHER],
  });
  expect(
    mock.servers.server(SOURCE).text(`/tmp/vpsman-restore-${BACKUP_ID}.tar`),
  ).toBeNull();
});

test("keeps the files and offers the undo when the command afterwards fails", async ({
  page,
}) => {
  const mock = await installRestoreMock(page);
  mock.commandFails = true;
  const sheet = await openRestore(page);
  const command = sheet.getByRole("textbox", { name: /^Command afterwards/ });
  await command.fill("systemctl restart nginx");
  await expect(sheet).toContainText("Start with the full path of the program");
  const start = sheet.getByRole("button", { name: "Restore", exact: true });
  await expect(start).toHaveAttribute("aria-disabled", "true");
  await command.fill("/usr/bin/systemctl restart 'my app'");
  await sheet.getByLabel("Time limit", { exact: true }).fill("2");
  await start.click();
  await fillUnlockDialog(page);
  const question = page.getByRole("dialog", { name: /Restore this backup/ });
  await expect(question).toContainText(
    "/usr/bin/systemctl restart 'my app'",
    COPYING,
  );
  await question.getByRole("button", { name: /^Restore on/ }).click();
  const steps = sheet.getByRole("list", { name: "Steps" });
  await expect(steps).toContainText(
    "2 files restored, but the command afterwards ended with exit code 3.",
  );
  await expect(steps).toContainText("Unit my-app.service not found.");
  expect(mock.jobs[0]).toMatchObject({
    max_timeout_secs: 120,
    operation: {
      post_restore_argv: ["/usr/bin/systemctl", "restart", "my app"],
    },
  });

  // A changed file stops the whole preflight. Exclude it and retry only
  // the file that still belongs to the restore.
  const hosts = `${folderOn(SOURCE)}/etc/hosts`;
  mock.servers.server(SOURCE).file(hosts, "edited\n");
  await sheet.getByRole("button", { name: "Undo restore" }).click();
  await page
    .getByRole("dialog", { name: /Undo the restore/ })
    .getByRole("button", { name: "Undo restore" })
    .click();
  await expect(steps).toContainText("changed since restore");
  await expect(steps).toContainText(hosts);
  const untouched = folderOn(SOURCE) + "/etc/hostname";
  expect(mock.servers.server(SOURCE).text(untouched)).toBe("edge-sfo-01\n");
  await sheet.getByRole("button", { name: "Undo restore" }).click();
  const subset = page.getByRole("dialog", { name: /Undo the restore/ });
  await subset
    .getByRole("checkbox", {
      name: "Select " + hosts,
      exact: true,
    })
    .uncheck();
  await subset
    .getByRole("button", { name: "Undo 1 file", exact: true })
    .click();
  await expect(steps).toContainText("1 file put back. 1 file still restored.");
  expect(mock.servers.server(SOURCE).text(untouched)).toBeNull();
  expect(mock.jobs.at(-1)?.operation).toMatchObject({
    type: "restore_rollback",
    restored_files: [{ destination_path: untouched }],
  });
  expect(mock.servers.server(SOURCE).text(hosts)).toBe("edited\n");
});

test("a server that cannot be reached or written to is not offered a restore", async ({
  page,
}) => {
  const servers = fleetOf(9);
  servers[1].capabilities.can_attempt_privileged_ops = false;
  servers[1].capabilities.effective_uid = 1000;
  await installRestoreMock(page, {
    agentListOverride: servers as never,
    backupArtifactsOverride: [{ ...savedFile, client_id: "v-101" }],
    backupsOverride: [{ ...savedBackup, client_id: "v-101" }],
  });
  await open(page, `#/backups/restore/${BACKUP_ID}/v-108`);
  const sheet = page.getByRole("dialog", { name: /Restore ams-edge-01/ });
  const start = sheet.getByRole("button", { name: "Copy and test" });
  await expect(sheet).toContainText("It has to be online to receive the file");
  await expect(start).toHaveAttribute("aria-disabled", "true");
  await open(page, `#/backups/restore/${BACKUP_ID}/v-102`);
  await expect(sheet).toContainText("does not run as root");
  await expect(start).toHaveAttribute("aria-disabled", "true");
  await sheet.getByRole("checkbox", { name: "Try anyway" }).check();
  await expect(start).not.toHaveAttribute("aria-disabled", "true");
});

test("says what went wrong on the way, and goes on from there", async ({
  page,
}) => {
  const mock = await installRestoreMock(page);
  const sheet = await openRestore(page);
  mock.servers.before = (request) => {
    if (request.command === "file_transfer_start") {
      throw new Error("no space left on device");
    }
  };
  await sheet.getByRole("button", { name: "Copy and test" }).click();
  await fillUnlockDialog(page);
  await expect(sheet.getByRole("alert")).toContainText(/no space left/i);
  expect(mock.jobs).toHaveLength(0);

  // The same button tries again.
  mock.servers.before = () => undefined;
  await dismissToasts(page);
  await sheet.getByRole("button", { name: "Copy and test" }).click();
  await expect(sheet).toContainText(
    "Passed: 2 files would be restored.",
    COPYING,
  );

  // A restart has emptied /tmp, which only the agent notices.
  const { nodes } = mock.servers.server(SOURCE);
  const copyOnServer = `/tmp/vpsman-restore-${BACKUP_ID}.tar`;
  expect(nodes.delete(copyOnServer)).toBe(true);
  await dismissToasts(page);
  await sheet.getByRole("button", { name: "Test again" }).click();
  await expect(sheet.getByRole("alert")).toContainText(/no such file/i);
  await sheet.getByRole("button", { name: "Copy again" }).click();
  await expect.poll(() => nodes.has(copyOnServer), COPYING).toBe(true);
  await expect(sheet.getByRole("alert")).toBeHidden();
  await dismissToasts(page);
  await sheet.getByRole("button", { exact: true, name: "Test" }).click();
  await expect(sheet).toContainText("Passed: 2 files would be restored.");
});

test("a file that was sent is not sent again only because nobody has confirmed it", async ({
  page,
}) => {
  const mock = await installRestoreMock(page);
  const sheet = await openRestore(page);
  // Only the receipt of the new transfer is delayed. The prior-copy check
  // has already established that a fresh upload is needed.
  await expect(sheet).toContainText("Into /tmp");
  mock.transfersFail = true;
  await sheet.getByRole("button", { name: "Copy and test" }).click();
  await fillUnlockDialog(page);
  await expect(sheet).toContainText("Waiting for the control plane", COPYING);
  await expect(sheet.getByRole("alert")).toContainText(
    /cannot confirm it.*Transfer source failed/,
    COPYING,
  );
  mock.transfersFail = false;
  await dismissToasts(page);
  await sheet.getByRole("button", { name: "Copy and test" }).click();
  await expect(sheet).toContainText(
    "Passed: 2 files would be restored.",
    COPYING,
  );
  expect(mock.servers.sent("file_transfer_start")).toHaveLength(1);
});

test("matching a prior copy can be retried, then the actual upload is checked on its server", async ({
  page,
}) => {
  const mock = await installRestoreMock(page);
  mock.transfersFail = true;
  const sheet = await openRestore(page);
  await expect(sheet).toContainText("Could not check for a copy");
  expect(mock.servers.sent("file_transfer_start")).toHaveLength(0);
  mock.transfersFail = false;
  await sheet.getByRole("button", { name: "Check again" }).click();
  await sheet.getByRole("button", { name: "Copy and test" }).click();
  await fillUnlockDialog(page);
  await expect(sheet).toContainText(
    "Passed: 2 files would be restored.",
    COPYING,
  );
  const op = mock.jobs[0].operation;
  expect(op?.type).toBe("restore");
  if (op?.type !== "restore") throw new Error("Missing test operation");
  const check = mock.receiptQueries.find((query) => query.has("session_id"));
  expect(check?.get("session_id")).toBe(op.archive_transfer_session_id);
  expect(check?.get("client_id")).toBe(SOURCE);
  expect(check?.get("upload_sha256_hex")).toBe(savedFile.sha256_hex);
  await sheet.getByRole("button", { name: "Close" }).click();
  await page
    .getByRole("link", { name: /^edge-sfo-01/ })
    .first()
    .click();
  await expect(sheet).toContainText(op.archive_path!);
  await expect(
    sheet.getByRole("button", { name: "Test", exact: true }),
  ).toBeVisible();
  expect(mock.servers.sent("file_transfer_start")).toHaveLength(1);
});

test("a restore whose answer was lost is asked for again, not started twice", async ({
  page,
}) => {
  const mock = await installRestoreMock(page);
  const sheet = await openRestore(page);
  await sheet.getByRole("button", { name: "Copy and test" }).click();
  await fillUnlockDialog(page);
  await expect(sheet).toContainText(
    "Passed: 2 files would be restored.",
    COPYING,
  );
  await dismissToasts(page);
  const restore = sheet.getByRole("button", { exact: true, name: "Restore" });
  const question = page.getByRole("dialog", { name: /Restore this backup/ });
  const confirm = question.getByRole("button", { name: /^Restore on/ });
  await answerWith(page, { method: "POST", path: /\/jobs$/ }, "no connection");
  await restore.click();
  await confirm.click();
  await expect(question.getByRole("alert")).toContainText(
    "No answer from the control plane",
  );
  // Even when the question was closed in between.
  await question.getByRole("button", { name: "Cancel" }).click();
  await restore.click();
  await confirm.click();
  await expect(sheet).toContainText("2 files restored.");
  const [lost] = await answeredBodies<SubmittedJob>(page);
  const accepted = mock.jobs.at(-1);
  expect(accepted?.job_id).toBe(lost.job_id);
  expect(accepted?.privilege_assertion).not.toEqual(lost.privilege_assertion);
});

test("a restore goes on after its page was left, and is listed with its result", async ({
  page,
}) => {
  const mock = await installRestoreMock(page);
  let finish = () => undefined as void;
  mock.waitFor = new Promise((resolve) => {
    finish = resolve;
  });
  const sheet = await openRestore(page);
  await sheet.getByRole("button", { name: "Restore", exact: true }).click();
  await fillUnlockDialog(page);
  const question = page.getByRole("dialog", { name: /Restore this backup/ });
  await question.getByRole("button", { name: /^Restore on/ }).click(COPYING);
  await expect(sheet).toContainText("It goes on when you leave this page.");
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toBeHidden();
  await expect(page).toHaveURL(/#\/backups\/restore$/);
  finish();
  expect(mock.jobs).toHaveLength(1);

  await openListedPage(page, "Recent restores");
  const recent = page.getByRole("group", { name: "Recent restores data grid" });
  await expect(recent).toContainText("2 files restored");
  await recent.locator("[data-row-id]").click();
  const report = page.getByRole("dialog", { name: "Restore" });
  await report.getByRole("button", { name: "Undo restore" }).click();
  await page
    .getByRole("dialog", { name: /Undo the restore/ })
    .getByRole("button", { name: "Undo restore" })
    .click();
  await expect(report).toContainText("Undone. 2 files put back as before.");
});

test("older restores keep a direct job link, load one report and can undo after a read failure", async ({
  page,
}) => {
  const mock = await installRestoreMock(page);
  const sheet = await openRestore(page);
  await sheet.getByRole("button", { name: "Restore", exact: true }).click();
  await fillUnlockDialog(page);
  await page.getByRole("button", { name: /^Restore on/ }).click();
  await expect(sheet).toContainText("2 files restored.", COPYING);
  await sheet.getByRole("button", { name: "Done" }).click();
  const jobId = mock.jobs[0].job_id;
  // 25 unrelated entries fill a page, including a failed rehearsal that
  // stopped before the agent could produce any file report.
  for (let i = 0; i < 25; i++) {
    mock.newer.push(
      endedRestore({
        backup_id: crypto.randomUUID(),
        client_id: OTHER,
        exit_code: 1,
        kind: "test",
        message: "copy missing",
        name: "core-fra-02",
        status: "failed",
      }),
    );
  }
  mock.outputReads.length = 0;
  await openListedPage(page, "Recent restores");
  const grid = page.getByRole("group", { name: "Recent restores data grid" });
  await expect(grid.locator("[data-row-id]")).toHaveCount(25);
  await expect(grid.locator("[data-row-id]").first()).toContainText("Test");
  expect(mock.outputReads).toHaveLength(0);
  await grid.getByRole("button", { name: "Next page" }).click();
  await expect(grid).toContainText("2 files restored");
  expect(mock.historyQueries.at(-1)?.offset).toBe(25);
  expect(mock.outputReads).toHaveLength(0);
  mock.reportsFail = true;
  await grid.locator("[data-row-id]").click();
  const dialog = page.getByRole("dialog", { name: "Restore", exact: true });
  await expect(dialog).toContainText("Could not read the file report");
  await expect(
    dialog.getByRole("button", { name: "Undo restore" }),
  ).toHaveCount(0);
  mock.reportsFail = false;
  await dialog.getByRole("button", { name: "Try again" }).click();
  await expect(
    dialog.getByRole("button", { name: "Undo restore" }),
  ).toBeVisible();
  expect(mock.outputReads.at(-1)?.get("client_id")).toBe(SOURCE);
  expect(mock.outputReads.at(-1)?.get("stream")).toBe("status");
  const link = page.url();
  await dialog.getByRole("link", { name: "Open job" }).click();
  await expect(page).toHaveURL(
    new RegExp("/job/" + jobId + "/" + SOURCE + "$"),
  );
  await page.getByRole("link", { name: "Restore report" }).click();
  await expect(page).toHaveURL(link);
  await expect(dialog).toContainText("2 files restored.");
  const read = mock.outputReads.length;
  await dialog.getByRole("button", { name: "Undo restore" }).click();
  const undo = page.getByRole("dialog", { name: /Undo the restore/ });
  await expect(undo).toContainText("/etc/hosts");
  expect(mock.outputReads).toHaveLength(read);
  await undo.getByRole("button", { name: "Undo restore" }).click();
  await expect(dialog).toContainText("Undone. 2 files put back as before.");
  expect(mock.jobs.at(-1)?.operation).toMatchObject({
    source_restore_job_id: jobId,
  });
});

test("a restore history search sends the selected servers and does not request hidden output", async ({
  page,
}) => {
  const mock = await installRestoreMock(page, {
    operatorScopesOverride: ["fleet:read", "backups:read"],
  });
  await page.addInitScript(
    (id) =>
      window.localStorage.setItem(
        "vpsman.fleetViews",
        JSON.stringify({ query: "id:" + id }),
      ),
    SOURCE,
  );
  for (const client_id of [SOURCE, OTHER])
    mock.newer.push(endedRestore({ client_id, name: client_id }));
  await open(page, "#/backups/restore/recent");
  const grid = page.getByRole("group", { name: "Recent restores data grid" });
  await expect(grid.locator("[data-row-id]")).toHaveCount(1);
  await grid.getByPlaceholder(/Server, result/).fill(BACKUP_ID);
  await expect
    .poll(() => mock.historyQueries.at(-1))
    .toMatchObject({ q: BACKUP_ID, client_ids: [SOURCE] });
  await grid.locator("[data-row-id]").click();
  const report = page.getByRole("dialog", { name: "Restore", exact: true });
  await expect(report).toContainText(
    "Reading file reports requires job details access.",
  );
  expect(mock.outputReads).toHaveLength(0);
});

test("closing a restore leads back to where it was opened", async ({
  page,
}) => {
  await installRestoreMock(page);
  await open(page, "#/backups/history");
  await page
    .getByRole("button", { name: /^Restore: edge-sfo-01/ })
    .first()
    .click();
  const sheet = page.getByRole("dialog", { name: /Restore edge-sfo-01/ });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toBeHidden();
  await expect(page).toHaveURL(/#\/backups\/history$/);

  // Opened from the list of backups to restore, or after a reload, it closes
  // to that list.
  await openRestore(page);
  await page.reload();
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(page).toHaveURL(/#\/backups\/restore$/);
});

test("the lists of restores ask for no plans or schedules", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the requests do not depend on the width");
  await installRestoreMock(page);
  for (const [address, title] of [
    ["recent", "Recent restores"],
    ["prepared", "Prepared restores"],
  ]) {
    await open(page, `#/backups/restore/${address}`);
    await expect(
      page.getByRole("group", { name: `${title} data grid` }),
    ).toBeVisible();
    for (const list of ["backup-policies", "schedules"]) {
      expect(await readsOf(page, `/api/v1/${list}`), title).toEqual([]);
    }
    await page.goto("about:blank");
  }
});

test("a backup without a file cannot be restored or downloaded", async ({
  page,
}) => {
  await installRestoreMock(page, {
    backupArtifactsOverride: [
      { ...savedFile, content_available: false, status: "missing" },
    ],
  });
  await open(page, "#/backups/restore");
  await expect(page.getByText("No backup can be restored")).toBeVisible();
  await page.getByRole("link", { name: "Show all backups" }).click();
  await page.getByRole("link", { name: /edge-sfo-01/ }).click();
  const backup = page.getByRole("dialog", { name: /Backup of edge-sfo-01/ });
  await expect(backup).toBeVisible();
  for (const name of ["Restore", "Download"]) {
    await expect(backup.getByRole("button", { exact: true, name })).toHaveCount(
      0,
    );
  }
  await open(page, `#/backups/restore/${BACKUP_ID}`);
  await expect(page.getByText("This backup cannot be restored")).toBeVisible();
});

async function open(page: Page, hash: string) {
  await page.goto(`/${hash}`);
  await waitForConsoleShell(page);
  await waitForPageReady(page);
}

/** They appear above the buttons at the bottom of the sheet. */
async function dismissToasts(page: Page) {
  const dismiss = page
    .getByRole("region", { name: "Notifications" })
    .getByRole("button", { name: "Dismiss" });
  while (await dismiss.first().isVisible()) {
    // It may leave by itself in the meantime.
    await dismiss
      .first()
      .click({ timeout: 2_000 })
      .catch(() => undefined);
  }
}

async function openRestore(page: Page): Promise<Locator> {
  await open(page, `#/backups/restore/${BACKUP_ID}`);
  const sheet = page.getByRole("dialog", { name: /Restore edge-sfo-01/ });
  await expect(sheet).toBeVisible();
  return sheet;
}

test("canceling a direct restore copies nothing, and a partial restore keeps its folder and paths", async ({
  page,
}) => {
  const mock = await installRestoreMock(page);
  const sheet = await openRestore(page);
  const direct = sheet.getByRole("button", { name: "Restore", exact: true });
  await sheet.getByRole("button", { name: "Another server" }).click();
  await expect(direct).toBeDisabled();
  await sheet.getByRole("button", { name: /Back to edge-sfo/ }).click();
  await direct.click();
  await fillUnlockDialog(page);
  const review = page.getByRole("dialog", { name: /Restore this backup on/ });
  await review.getByRole("button", { name: "Cancel" }).click();
  expect(mock.servers.requests).toHaveLength(0);
  expect(mock.jobs).toHaveLength(0);

  await sheet.getByLabel("Destination folder").fill("/srv/verify");
  await sheet
    .getByRole("checkbox", { name: "/etc/hosts", exact: true })
    .uncheck();
  await direct.click();
  await expect(review).toContainText("/srv/verify");
  await expect(review).toContainText("/etc/hostname");
  await expect(review).not.toContainText("/etc/hosts");
  await review.getByRole("button", { name: /Restore on/ }).click();
  await expect(sheet).toContainText("1 file restored.");
  expect(mock.jobs).toHaveLength(1);
  expect(mock.jobs[0].operation).toMatchObject({
    paths: ["/etc/hostname"],
    destination_root: "/srv/verify",
    dry_run: false,
  });
  const files = sheet.getByRole("link", { name: "Open files there" });
  await expect(files).toHaveAttribute(
    "href",
    /path=%2Fsrv%2Fverify.*#\/remote\/files/,
  );
  expect(await pageProblems(page)).toEqual([]);
});

test("reopening a partial undo skips destinations already put back", async ({
  page,
}) => {
  const mock = await installRestoreMock(page);
  const sheet = await openRestore(page);
  await sheet.getByRole("button", { name: "Restore", exact: true }).click();
  await fillUnlockDialog(page);
  await page.getByRole("button", { name: /^Restore on/ }).click();
  await sheet.getByRole("button", { name: "Undo restore" }).click();
  const undo = page.getByRole("dialog", { name: /Undo the restore/ });
  await undo.getByPlaceholder("Find a destination or action").fill("hostname");
  await undo.getByRole("button", { name: /Only matches/ }).click();
  await undo.getByRole("button", { name: "Undo 1 file" }).click();
  await expect(sheet).toContainText("1 file still restored");
  await sheet.getByRole("button", { name: "Undo restore" }).click();
  await expect(undo).toContainText("1 already undone");
  await undo.getByRole("button", { name: "Undo restore" }).click();
  await expect(sheet).toContainText("Undone.");
  const selections = mock.jobs.flatMap(({ operation }) =>
    operation?.type === "restore_rollback"
      ? [operation.restored_files.map((f) => f.archive_path)]
      : [],
  );
  expect(selections).toEqual([["/etc/hostname"], ["/etc/hosts"]]);
});
