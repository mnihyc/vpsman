import { expect, test, type Page } from "@playwright/test";
import type { CreateJobRequest, JobOperation } from "../src/types";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import { pageProblems } from "./support/pageChecks";
import {
  installRemoteServers,
  ordinaryServer,
  type FakeServer,
  type RemoteServers,
} from "./support/remoteServerMock";
import {
  chooseRowAction,
  clickTwice,
  dialog,
  openAddress,
  unlockWhenAsked,
} from "./support/remoteTools";
import { answeredBodies, answerWith } from "./support/runHelpers";

const ALL = ["agent-fra-02", "agent-nyc-03", "agent-sfo-01"];
const FLEET = Array.from({ length: 24 }, (_, index) => ({
  capabilities: {
    can_apply_process_limits: true,
    can_attempt_privileged_ops: true,
    can_manage_runtime_tunnels: true,
    effective_uid: 0,
    port_forwarding: { nft_version: null, reason: null, status: "supported" },
    privilege_mode: "root",
    unprivileged_hint: null,
  },
  display_name: `edge-us-${String(index).padStart(2, "0")}`,
  id: `target-${String(index).padStart(2, "0")}`,
  last_ip: `198.51.100.${index + 1}`,
  last_seen_at: new Date().toISOString(),
  process_incarnation_id: `incarnation-${index}`,
  registration_ip: `192.0.2.${index + 1}`,
  status: "online",
  tags: ["provider:alpha", "country:US", "edge"],
}));

async function openManyFiles(
  page: Page,
  {
    build,
    fleet,
  }: { build?: (clientId: string) => FakeServer; fleet?: typeof FLEET } = {},
): Promise<RemoteServers> {
  await installConsoleApiMock(page, {
    storedAuthSession: true,
    ...(fleet ? { agentListOverride: fleet as never } : {}),
  });
  const servers = await installRemoteServers(page, build);
  await openAddress(page, "/#/run/files");
  return servers;
}

const form = (page: Page) =>
  page.getByRole("form", { name: "Files on many servers" });
const submit = (page: Page) => form(page).locator("footer button[type=submit]");

async function chooseAllServers(page: Page) {
  await form(page).getByRole("button", { exact: true, name: "Servers" }).click();
  await page.getByRole("option", { name: /All servers/ }).first().click();
  await page.keyboard.press("Escape");
}

/** All of them stand above the form. */
const chooseAction = (page: Page, name: string) =>
  form(page).getByRole("button", { exact: true, name }).click();

const last = (servers: RemoteServers) =>
  servers.requests.at(-1)! as (typeof servers.requests)[number] & {
    operation: JobOperation;
  };

function resolved(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      (
        window as unknown as { __vpsmanTestRequests: { bulkResolve: unknown[] } }
      ).__vpsmanTestRequests.bulkResolve.length,
  );
}

test("collects a file, shows who has which version, and spreads one of them", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the flow does not depend on width");
  const servers = await openManyFiles(page, {
    build: (clientId) => {
      const server = ordinaryServer(clientId);
      return clientId === "agent-nyc-03"
        ? server.file("/etc/nginx/mime.types", "types {\n  text/css css;\n}\n")
        : server;
    },
  });
  await chooseAllServers(page);
  await form(page).getByLabel("File or folder").fill("/etc/nginx/mime.types");
  // Reading changes nothing, so there is nothing to confirm.
  await submit(page).click();
  await unlockWhenAsked(page);
  await expect(page).toHaveURL(/#\/run\/files\/[0-9a-f-]{36}$/);
  // It could have been a folder, so the files were counted first.
  expect(servers.counts).toHaveLength(1);
  expect(servers.requests).toHaveLength(1);
  expect(last(servers)).toMatchObject({
    command: "file_download",
    destructive: false,
    force_unprivileged: false,
    max_timeout_secs: 60,
    operation: {
      follow_symlinks: false,
      max_bytes: 16 * 1024 * 1024,
      path: "/etc/nginx/mime.types",
      type: "file_download",
    },
    privileged: true,
    selector_expression: "id:*",
    target_client_ids: ALL,
  });
  await expect(
    page.getByRole("heading", { name: "/etc/nginx/mime.types from 3 servers" }),
  ).toBeVisible();
  const first = page.getByRole("listitem", { name: "Version 1" });
  const second = page.getByRole("listitem", { name: "Version 2" });
  await expect(first).toContainText("on 2 servers");
  await expect(second).toContainText("backup-nyc-03");
  expect(await pageProblems(page)).toEqual([]);

  await second.getByRole("button", { name: "Compare with version 1" }).click();
  const difference = dialog(page, "mime.types: from version 1 to version 2");
  await expect(difference).toContainText("Removed: text/html html;");
  await expect(difference).toContainText("Added: text/css css;");
  await page.keyboard.press("Escape");
  await expect(difference).toBeHidden();

  const saving = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save all 3 files" }).click();
  expect((await saving).suggestedFilename()).toBe("mime.types-3-servers.tar");

  // The results have an address of their own and survive a reload.
  await page.reload();
  await expect(second).toContainText("backup-nyc-03");
  await first.getByRole("button", { name: "Send to the others" }).click();
  await expect(page).toHaveURL(/#\/run\/files$/);
  await expect(form(page).getByLabel("Save it as")).toHaveValue(
    "/etc/nginx/mime.types",
  );
  await expect(form(page)).toContainText("mime.types");
  await submit(page).click();
  const review = dialog(page, "Send mime.types to 1 server?");
  await expect(review).toContainText("what is in it now is lost");
  await review.getByRole("button", { name: "Send mime.types to 1 server" }).click();
  await expect(page.getByText("1 succeeded")).toBeVisible();
  expect(last(servers)).toMatchObject({
    operation: {
      existing_policy: "replace",
      path: "/etc/nginx/mime.types",
      type: "file_push",
    },
    target_client_ids: ["agent-nyc-03"],
  });
  expect(servers.server("agent-nyc-03").text("/etc/nginx/mime.types")).toBe(
    servers.server("agent-sfo-01").text("/etc/nginx/mime.types"),
  );
});

test("a server without the file can be sent one like the others", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the flow does not depend on width");
  const servers = await openManyFiles(page, {
    build: (clientId) => {
      const server = ordinaryServer(clientId);
      if (clientId === "agent-fra-02") server.nodes.delete("/etc/hosts");
      return server;
    },
  });
  await chooseAllServers(page);
  await form(page).getByLabel("File or folder").fill("/etc/hosts");
  await submit(page).click();
  await unlockWhenAsked(page);
  await expect(page.getByText("1 failed, 2 succeeded")).toBeVisible();
  await expect(page.getByText("It is not there.")).toBeVisible();
  await expect(
    page.getByRole("listitem", { name: "Not there" }),
  ).toContainText("core-fra-02");
  await page
    .getByRole("listitem", { name: "Version 1" })
    .getByRole("button", { name: "Send to the others" })
    .click();
  await submit(page).click();
  await dialog(page, "Send hosts to 1 server?")
    .getByRole("button", { name: "Send hosts to 1 server" })
    .click();
  await expect(page.getByText("1 succeeded")).toBeVisible();
  expect(last(servers).target_client_ids).toEqual(["agent-fra-02"]);
  expect(servers.server("agent-fra-02").text("/etc/hosts")).toBe(
    servers.server("agent-sfo-01").text("/etc/hosts"),
  );
});

test("a change is resolved again, frozen, and shown once before it runs", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "requests and guards do not depend on width");
  const servers = await openManyFiles(page);
  await submit(page).click();
  await expect(form(page)).toContainText("Choose servers");
  await expect(form(page).getByLabel("File or folder")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await chooseAllServers(page);
  await chooseAction(page, "Delete");
  await form(page).getByLabel("File or folder").fill("/srv/app/logo.png");
  await submit(page).click();
  await unlockWhenAsked(page);
  const review = dialog(page, "Delete logo.png on 3 servers?");
  await expect(review).toContainText("/srv/app/logo.png is deleted.");
  await expect(review).toContainText("This cannot be undone.");
  expect(servers.requests).toEqual([]);
  expect(await pageProblems(page)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(review).toBeHidden();

  // An edit while the review is being prepared ends it.
  await page.evaluate(() => {
    const previous = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/bulk/resolve")) {
        await new Promise((resolve) => window.setTimeout(resolve, 400));
      }
      return previous(input, init);
    };
  });
  await submit(page).click();
  await form(page)
    .getByLabel("File or folder")
    .fill("/srv/app/config.yaml");
  await page.waitForTimeout(900);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const before = await resolved(page);
  await submit(page).click();
  const next = dialog(page, "Delete config.yaml on 3 servers?");
  await expect(next).toBeVisible();
  expect(await resolved(page)).toBe(before + 1);
  await clickTwice(
    next.getByRole("button", { name: "Delete config.yaml on 3 servers" }),
  );
  await expect(page.getByText("3 succeeded")).toBeVisible();
  expect(servers.requests).toHaveLength(1);
  expect(last(servers)).toMatchObject({
    confirmed: true,
    destructive: true,
    operation: {
      path: "/srv/app/config.yaml",
      policy: "fail",
      recursive: false,
      type: "file_delete",
    },
    privileged: true,
    target_client_ids: ALL,
  });
  expect(JSON.stringify(last(servers))).not.toContain("local-super-password");
});

test("the root folder is only taken when somebody says that it is meant", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the guard does not depend on width");
  const servers = await openManyFiles(page);
  await chooseAllServers(page);
  const path = form(page).getByLabel("File or folder");
  await path.fill("//");
  await submit(page).click();
  await expect(form(page)).toContainText("This is the whole file system.");
  const meant = form(page).getByRole("checkbox", {
    name: "Yes, I mean the whole file system",
  });
  await meant.check();
  await expect(form(page)).not.toContainText("This is the whole file system.");
  // Another path, and back: that is a new decision.
  await path.fill("/etc");
  await expect(meant).toHaveCount(0);
  await path.fill("/");
  await expect(meant).not.toBeChecked();
  await submit(page).click();
  await expect(form(page)).toContainText("This is the whole file system.");
  expect(servers.requests).toEqual([]);
});

test("every action sends what the form says, and nothing risky by itself", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the requests do not depend on width");
  test.slow();
  const servers = await openManyFiles(page);
  await chooseAllServers(page);
  let unlocked = false;
  const run = async (title: string) => {
    await submit(page).click();
    if (!unlocked) {
      await unlockWhenAsked(page);
      unlocked = true;
    }
    const review = dialog(page, `${title}?`);
    await review.getByRole("button", { name: title }).click();
    await expect(page).toHaveURL(/#\/run\/files\/.+/);
    await expect(page.getByText(/^3 succeeded/)).toBeVisible();
    const { operation } = last(servers);
    await page.getByRole("button", { name: "Change and run again" }).click();
    await expect(submit(page)).toBeVisible();
    return operation;
  };
  const path = (label = "File or folder") =>
    form(page).getByLabel(label, { exact: true });

  await chooseAction(page, "Send a file");
  await form(page).locator("input[type=file]").setInputFiles({
    buffer: Buffer.from("listen=9443\n"),
    mimeType: "text/plain",
    name: "app.conf",
  });
  await path("Save it as").fill("/srv/app/");
  await expect(form(page)).toContainText("It becomes /srv/app/app.conf.");
  expect(await run("Send app.conf to 3 servers")).toMatchObject({
    data_base64: Buffer.from("listen=9443\n").toString("base64"),
    existing_policy: "skip",
    mode: 0o644,
    ownership_policy: "fail",
    path: "/srv/app/app.conf",
    size_bytes: 12,
    type: "file_push",
  });

  await chooseAction(page, "Text file");
  await path("New file").fill("/etc/motd");
  await form(page).getByLabel("Text", { exact: true }).fill("Welcome\n");
  expect(await run("Create motd on 3 servers")).toMatchObject({
    content_base64: Buffer.from("Welcome\n").toString("base64"),
    create: true,
    mode: 0o644,
    path: "/etc/motd",
    policy: "fail",
    type: "file_write_text",
  });

  await chooseAction(page, "Folder");
  await path("Folder").fill("/srv/data/new");
  await form(page).getByLabel(/folders on the way/).check();
  await form(page)
    .getByLabel("If the folder exists already")
    .selectOption({ label: "Accept it" });
  expect(await run("Create the folder new on 3 servers")).toEqual({
    mode: 0o755,
    path: "/srv/data/new",
    policy: "ensure",
    recursive: true,
    type: "file_mkdir",
  });

  await chooseAction(page, "Copy");
  await path().fill("/srv/app");
  await form(page).getByLabel("Copy to").fill("/srv/app/inside");
  await submit(page).click();
  await expect(form(page)).toContainText(
    "A folder cannot be placed inside itself.",
  );
  await form(page).getByLabel("Copy to").fill("/srv/app.old");
  await form(page).getByLabel(/Folders with everything inside/).check();
  expect(await run("Copy app on 3 servers")).toEqual({
    follow_symlinks: false,
    new_path: "/srv/app.old",
    overwrite: false,
    path: "/srv/app",
    policy: "fail",
    recursive: true,
    type: "file_copy",
  });

  await chooseAction(page, "Move or rename");
  await path().fill("/srv/app.old");
  await form(page).getByLabel("Move to").fill("/srv/app.older");
  expect(await run("Move app.old on 3 servers")).toEqual({
    new_path: "/srv/app.older",
    overwrite: false,
    path: "/srv/app.old",
    policy: "fail",
    type: "file_rename",
  });

  await chooseAction(page, "Permissions");
  await path().fill("/srv/app.older");
  await form(page).getByLabel("As a number").fill("750");
  await form(page).getByLabel("Also everything inside").check();
  expect(await run("Change permissions of app.older on 3 servers")).toEqual({
    follow_symlinks: false,
    mode: 0o750,
    path: "/srv/app.older",
    policy: "fail",
    recursive: true,
    type: "file_chmod",
  });

  await chooseAction(page, "Owner");
  await path().fill("/srv/app.older");
  await submit(page).click();
  await expect(form(page)).toContainText("Enter a user, a group, or both.");
  await form(page).getByLabel("User", { exact: true }).fill("www-data");
  expect(await run("Change the owner of app.older on 3 servers")).toEqual({
    group: null,
    owner: "www-data",
    ownership_policy: "fail",
    path: "/srv/app.older",
    policy: "fail",
    recursive: false,
    type: "file_chown",
  });
});

test("groups 24 servers by what happened, and repeats it only where it failed", async ({
  page,
}) => {
  const servers = await openManyFiles(page, {
    build: (clientId) => {
      const index = Number(clientId.slice(-2));
      const server = ordinaryServer(clientId);
      // Two servers without the folder, and two that differ in one file.
      if (index >= 22) server.nodes.delete("/etc/nginx");
      if (index === 3) server.file("/etc/nginx/mime.types", "types {}\n");
      if (index === 4) server.nodes.delete("/etc/nginx/mime.types");
      return server;
    },
    fleet: FLEET,
  });
  await chooseAllServers(page);
  await form(page).getByLabel("File or folder").fill("/etc/nginx");
  await submit(page).click();
  await unlockWhenAsked(page);
  await expect(page.getByText("2 failed, 22 succeeded")).toBeVisible();
  const paths = page
    .getByRole("listitem")
    .filter({ has: page.getByText("mime.types", { exact: true }) });
  await expect(page.getByText("One path is not the same everywhere.")).toBeVisible();
  await expect(paths.first()).toContainText("Not there: edge-us-04");
  await expect(paths.first()).toContainText("edge-us-03");
  const failed = page.getByRole("listitem").filter({ hasText: "Failed" });
  await expect(failed).toContainText("edge-us-22");
  await expect(failed).toContainText("edge-us-23");
  const collected = page.getByRole("listitem").filter({ hasText: "Collected" });
  const show = collected.getByRole("button", { name: "and 14 more" });
  await show.focus();
  await page.keyboard.press("Enter");
  await expect(
    collected.getByRole("link", { name: "edge-us-08" }),
  ).toBeFocused();
  const lastHost = collected.getByRole("link", { name: "edge-us-21" });
  await lastHost.scrollIntoViewIfNeeded();
  await expect(lastHost).toBeInViewport({ ratio: 0.99 });
  const links = collected.getByRole("link");
  await expect(links).toHaveCount(22);
  expect(
    await links.evaluateAll((items) =>
      items.every((link) => link.getClientRects().length === 1),
    ),
  ).toBe(true);
  await collected.getByRole("button", { name: "Show fewer" }).click();
  await expect(lastHost).toHaveCount(0);
  await expect(show).toBeInViewport({ ratio: 0.99 });
  // The phone's page title scrolls away while exploring a long result.
  await page.getByRole("heading", { level: 1 }).scrollIntoViewIfNeeded();
  expect(await pageProblems(page)).toEqual([]);

  await page
    .getByRole("button", { name: "Run again on the 2 that failed" })
    .click();
  await expect(form(page).getByLabel("File or folder")).toHaveValue("/etc/nginx");
  await expect(submit(page)).toHaveText("Collect from 2 servers");
  await submit(page).click();
  await expect(page.getByText("2 failed", { exact: true })).toBeVisible();
  expect(last(servers).target_client_ids).toEqual(["target-22", "target-23"]);
});

test("a folder is not asked for where its answer would be too large", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the guard does not depend on width");
  const servers = await openManyFiles(page, {
    build: (clientId) => {
      const server = ordinaryServer(clientId);
      if (clientId !== "agent-sfo-01") {
        for (const path of [...server.nodes.keys()]) {
          if (/journal\/system-0(?!00[1-3])/.test(path)) server.nodes.delete(path);
        }
      }
      return server;
    },
  });
  await chooseAllServers(page);
  await form(page).getByLabel("File or folder").fill("/var/log/journal/");
  await submit(page).click();
  await unlockWhenAsked(page);
  const notice = form(page).getByText("Too many files in this folder");
  await expect(notice).toBeVisible();
  await expect(form(page)).toContainText("edge-sfo-01 (fo01) has many more");
  expect(servers.requests).toEqual([]);
  expect(servers.counts).toHaveLength(1);
  expect(servers.counts[0]).toMatchObject({
    max_timeout_secs: 20,
    operation: {
      argv: [
        "/bin/sh",
        "-c",
        'find "$1" 2>/dev/null | head -n 400 | wc -lc',
        "count-files",
        "/var/log/journal",
      ],
      pty: false,
      type: "shell",
    },
    target_client_ids: ALL,
  });
  expect(await pageProblems(page)).toEqual([]);

  // Another path is another question.
  await form(page).getByLabel("File or folder").fill("/var/log/journal");
  await expect(notice).toHaveCount(0);
  await submit(page).click();
  await form(page)
    .getByRole("button", { name: "Collect from the other 2 servers" })
    .click();
  await expect(page.getByText("2 succeeded")).toBeVisible();
  expect(servers.requests).toHaveLength(1);
  expect(last(servers)).toMatchObject({
    operation: { path: "/var/log/journal", type: "file_download" },
    target_client_ids: ["agent-fra-02", "agent-nyc-03"],
  });
});

test("one bad moment of the control plane does not end a collection", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the requests do not depend on width");
  const servers = await openManyFiles(page);
  await chooseAllServers(page);
  await form(page).getByLabel("File or folder").fill("/etc/hostname");
  await answerWith(
    page,
    { method: "POST", path: /\/api\/v1\/jobs$/ },
    {
      body: {
        error: "job_recording_failed",
        message: "The job could not be recorded for dispatch.",
      },
      status: 500,
    },
  );
  await submit(page).click();
  await unlockWhenAsked(page);
  await expect(page.getByText("3 succeeded")).toBeVisible();
  const [refused] = await answeredBodies<CreateJobRequest>(page);
  expect(servers.counts).toHaveLength(1);
  expect(servers.requests).toHaveLength(1);
  // The same job, so it cannot run twice, but a signature of its own.
  expect(servers.counts[0].job_id).toBe(refused.job_id);
  expect(servers.counts[0].privilege_assertion).not.toEqual(
    refused.privilege_assertion,
  );
});

test("a large file goes to all servers together, and on without one that fails", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the requests do not depend on width");
  const servers = await openManyFiles(page);
  await chooseAllServers(page);
  await chooseAction(page, "Send a file");
  const content = Buffer.alloc(3 * 64 * 1024 + 5, "vpsman ");
  await form(page).locator("input[type=file]").setInputFiles({
    buffer: content,
    mimeType: "application/octet-stream",
    name: "image.raw",
  });
  await form(page).getByLabel("Save it as").fill("/srv/");
  await form(page).getByLabel(/Speed limit/).fill("100");
  await submit(page).click();
  await unlockWhenAsked(page);
  const question = dialog(page, "Send image.raw to 3 servers?");
  await expect(question).toContainText("/srv/image.raw");
  await expect(question).toContainText("edge-sfo-01");
  expect(await pageProblems(page)).toEqual([]);
  // One server is lost after the first part.
  const lost = servers.server("agent-nyc-03");
  const execute = lost.execute.bind(lost);
  lost.execute = (operation) => {
    if (operation.type === "file_transfer_chunk" && operation.offset > 0) {
      throw new Error("no space left on device (os error 28)");
    }
    return execute(operation);
  };
  await question.getByRole("button", { name: "Send to 3 servers" }).click();
  await expect(page).toHaveURL(/#\/remote\/transfers$/);
  const upload = page.locator("[data-row-id]").first();
  await expect(upload).toContainText("3 servers");
  await expect(upload).toContainText("Uploaded");
  await expect(upload).toContainText("Not on backup-nyc-03");
  await upload.click();
  await expect(dialog(page, "image.raw")).toContainText(
    "There is no space left on the server.",
  );
  for (const id of ["agent-fra-02", "agent-sfo-01"]) {
    expect(
      servers.server(id).nodes.get("/srv/image.raw")!.content.equals(content),
    ).toBe(true);
  }
  expect(lost.nodes.has("/srv/image.raw")).toBe(false);
  // One job per part for everybody, then only for those still in it.
  expect(
    servers.requests.map(({ command, target_client_ids }) => [
      command,
      target_client_ids.length,
    ]),
  ).toEqual([
    ["file_transfer_start", 3],
    ["file_transfer_chunk", 3],
    ["file_transfer_chunk", 3],
    ["file_transfer_chunk", 2],
    ["file_transfer_chunk", 2],
    ["file_transfer_commit", 2],
  ]);
});

test("a file job that was started ends its draft, but not the choice of servers", async ({
  page,
}) => {
  await openManyFiles(page);
  await chooseAllServers(page);
  const path = form(page).getByLabel("File or folder");
  await path.fill("/etc/nginx/mime.types");
  await submit(page).click();
  await unlockWhenAsked(page);
  await expect(page).toHaveURL(/#\/run\/files\/[0-9a-f-]{36}$/);
  await page.evaluate(() => {
    window.location.hash = "#/run/files";
  });
  await expect(path).toHaveValue("");
  await expect(submit(page)).toHaveText("Collect from 3 servers");
  // The step before the results still says what was collected.
  await page.goBack();
  await page.goBack();
  await expect(path).toHaveValue("/etc/nginx/mime.types");
});

test("the last file jobs on several servers stand beside the form", async ({
  page,
}) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  await installRemoteServers(page);
  await openAddress(page, "/#/jobs/artifacts");
  const job = (id: string, command_type: string, status: string) => ({
    actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
    command_type,
    completed_at: status === "completed" ? new Date().toISOString() : null,
    created_at: new Date(Date.now() - 5_000).toISOString(),
    id,
    preview_target_client_ids: ALL.slice(0, 2),
    status,
    target_count: ALL.length,
  });
  await answerWith(
    page,
    { method: "POST", path: /\/jobs\/search$/, times: 9 },
    {
      status: 200,
      body: {
        as_of: new Date().toISOString(),
        next_cursor: null,
        rollouts: [
          {
            canary_count: 1,
            current_batch: 1,
            job_id: "staged",
            status: "paused",
            total_batches: 3,
          },
        ],
        rows: [
          job("collected", "file_download", "completed"),
          job("staged", "file_chmod", "running"),
        ],
        total: 2,
      },
    },
  );
  await page.goto("/#/run/files");
  const recent = form(page).getByRole("region", {
    name: "Your recent file jobs",
  });
  // What was read opens side by side. Only its job can continue the stages.
  const collected = recent.getByRole("link", { name: /Succeeded/ });
  await expect(collected).toContainText("Download file, 3 servers");
  await expect(collected).toHaveAttribute("href", /#\/run\/files\/collected$/);
  const staged = recent.getByRole("link", { name: /Waiting for you/ });
  await expect(staged).toContainText("stage 1 of 2");
  await expect(staged).toHaveAttribute("href", /#\/job\/staged$/);
  const [asked] = await answeredBodies<{ q: string }>(page);
  expect(asked.q).toContain("target_count > 1");
});

test("a file of one server can be taken to many", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the hand-over does not depend on width");
  await installConsoleApiMock(page, { storedAuthSession: true });
  await installRemoteServers(page);
  await openAddress(page, "/?path=/srv/app#/remote/files/agent-sfo-01");
  await page
    .locator(".pageBody")
    .getByRole("button", { exact: true, name: "Unlock" })
    .click();
  await unlockWhenAsked(page);
  await chooseRowAction(page, "/srv/app/config.yaml", "Compare with other servers");
  await expect(page).toHaveURL(/#\/run\/files$/);
  await expect(form(page).getByLabel("File or folder")).toHaveValue(
    "/srv/app/config.yaml",
  );
  await expect(submit(page)).toHaveText("Collect from 1 server");
  // It waits there, also while another area is open.
  await page.goto("/#/home");
  await page.goto("/#/run/files");
  await expect(form(page).getByLabel("File or folder")).toHaveValue(
    "/srv/app/config.yaml",
  );
});
