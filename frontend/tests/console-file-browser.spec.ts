import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import type { JobOperation } from "../src/types";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import {
  fillUnlockDialog,
  waitForConsoleShell,
  waitForPageReady,
} from "./support/consoleNavigation";
import { pageProblems } from "./support/pageChecks";
import {
  installRemoteServers,
  type RemoteServers,
} from "./support/remoteServerMock";

const SERVER = "agent-sfo-01";

type Operation<Type extends JobOperation["type"]> = Extract<
  JobOperation,
  { type: Type }
>;

const sha256 = (data: Buffer | string) =>
  createHash("sha256").update(data).digest("hex");

/** Opens a folder of the first server, unlocked, as after a click on a link. */
async function openFiles(page: Page, search = "") {
  await installConsoleApiMock(page, { storedAuthSession: true });
  const servers = await installRemoteServers(page);
  await page.goto(`/${search}#/remote/files/${SERVER}`);
  await waitForConsoleShell(page);
  await waitForPageReady(page);
  await page
    .locator(".pageBody")
    .getByRole("button", { exact: true, name: "Unlock" })
    .click();
  await fillUnlockDialog(page);
  return { server: servers.server(SERVER), servers };
}

/** Rows are known by their whole path, so this cannot match a longer name. */
const row = (page: Page, name: string) =>
  page.locator(`[data-row-id$="/${name}"]`);
const editor = (page: Page) => page.getByRole("textbox", { name: /^Text of/ });
/** The editor itself is loaded with the first file. */
const EDITOR_LOADS = { timeout: 20_000 };
const dialog = (page: Page, name: string | RegExp) =>
  page.getByRole("dialog", { name });

function sent<Type extends JobOperation["type"]>(
  servers: RemoteServers,
  type: Type,
): Operation<Type>[] {
  return servers.sent(type) as Operation<Type>[];
}

async function choose(page: Page, name: string, action: string) {
  await row(page, name).hover();
  await row(page, name)
    .getByRole("button", { name: /^Actions for/ })
    .click();
  await page.getByRole("menuitem", { exact: true, name: action }).click();
}

async function typeAtTheStart(page: Page, text: string) {
  await editor(page).click();
  await page.keyboard.press("Control+Home");
  await page.keyboard.type(text);
}

async function expectNoProblems(page: Page) {
  expect(await pageProblems(page)).toEqual([]);
}

test.describe("files of one server", () => {
  test.beforeEach(({ isMobile }) => {
    test.skip(isMobile, "requests and guards do not depend on width");
  });

  test("asks for the unlock first, then reads folders as signed jobs for this server only", async ({
    page,
  }) => {
    const { servers } = await openFiles(page, "?path=/srv/app");
    await expect(row(page, "app.py")).toBeVisible();
    // Hidden files stay out until they are asked for.
    await expect(row(page, ".env")).toHaveCount(0);
    expect(servers.requests).toHaveLength(1);
    expect(servers.requests[0]).toMatchObject({
      command: "file_list_dir",
      confirmed: true,
      destructive: false,
      force_unprivileged: false,
      operation: {
        limit: 75,
        offset: 0,
        path: "/srv/app",
        show_hidden: false,
        type: "file_list_dir",
      },
      privileged: true,
      selector_expression: "id:agent-sfo-01",
      target_client_ids: [SERVER],
    });
    expect(servers.requests[0].privilege_assertion).toBeTruthy();

    await page.getByRole("switch", { name: "Hidden files" }).click();
    await expect(row(page, ".env")).toBeVisible();
    expect(sent(servers, "file_list_dir").at(-1)).toMatchObject({
      show_hidden: true,
    });

    // The way up and the tree lead to other folders, Back returns.
    await page.getByRole("button", { name: "Up one folder" }).click();
    await expect(row(page, "current")).toContainText("to app");
    // Only the way to this folder is known until somebody asks for the rest.
    await expect(page.getByRole("treeitem", { name: "etc" })).toHaveCount(0);
    await page
      .getByRole("treeitem", { exact: true, name: "Show all folders in /" })
      .click();
    await page.getByRole("treeitem", { name: "etc" }).click();
    await expect(row(page, "nginx")).toBeVisible();
    await page.goBack();
    await expect(row(page, "current")).toBeVisible();
    await expect(page).toHaveURL(/path=%2Fsrv(&|#)/);
    // The console goes on where it was when the tool is opened again.
    await page.goto(`/#/remote/files/${SERVER}`);
    await page.reload();
    await waitForPageReady(page);
    await expect(
      page.getByRole("button", { exact: true, name: "srv" }),
    ).toBeVisible();
  });

  test("Back returns to the folder that the tool opened with", async ({
    page,
  }) => {
    await openFiles(page);
    await row(page, "srv").click();
    await expect(row(page, "app")).toBeVisible();
    await row(page, "app").click();
    await expect(row(page, "app.py")).toBeVisible();
    await page.goBack();
    await expect(row(page, "app.py")).toHaveCount(0);
    await expect(row(page, "app")).toBeVisible();
    await page.goBack();
    await expect(row(page, "srv")).toBeVisible();
    await page.goForward();
    await expect(row(page, "app")).toBeVisible();
  });

  test("closing a file is the step back to its folder", async ({ page }) => {
    await openFiles(page, "?path=/srv");
    await row(page, "app").click();
    await row(page, "app.py").click();
    await expect(editor(page)).toBeVisible(EDITOR_LOADS);
    await expect(page).toHaveURL(/file=/);
    const close = page.getByRole("button", { name: "Close the file" });
    await close.click();
    await expect(row(page, "app.py")).toBeVisible();
    await page.goBack();
    await expect(row(page, "app")).toBeVisible();
    // Opened by its address, no step leads back to the folder.
    await page.goForward();
    await expect(row(page, "app.py")).toBeVisible();
    await page.goForward();
    await expect(editor(page)).toBeVisible(EDITOR_LOADS);
    await page.reload();
    await expect(editor(page)).toBeVisible(EDITOR_LOADS);
    await close.click();
    await expect(row(page, "app.py")).toBeVisible();
    await expect(page).not.toHaveURL(/file=/);
  });

  test("saves exactly what was edited over exactly the version that was opened", async ({
    page,
  }) => {
    const { server, servers } = await openFiles(page, "?path=/srv/app");
    const windows = "[service]\r\nname=app\r\n";
    await expect(row(page, "app.py")).toBeVisible();
    server.file("/srv/app/windows.ini", windows, { mode: 0o640 });
    await page.getByRole("button", { exact: true, name: "Refresh" }).click();
    await row(page, "windows.ini").click();
    await expect(editor(page)).toContainText("name=app", EDITOR_LOADS);
    await expect(page).toHaveURL(/file=%2Fsrv%2Fapp%2Fwindows.ini/);
    const save = page.getByRole("button", { exact: true, name: "Save" });
    await expect(save).toHaveAttribute("aria-disabled", "true");

    await typeAtTheStart(page, "# note\n");
    await page.keyboard.press("Control+s");
    const review = dialog(page, "Save changes to windows.ini?");
    await expect(review).toContainText("1 line added.");
    await expect(review).toContainText("Added: # note");
    expect(sent(servers, "file_write_text")).toEqual([]);
    // Enter saves.
    await page.keyboard.press("Enter");
    await expect(page.getByText("Saved windows.ini")).toBeVisible();
    await expect(review).toBeHidden();

    const edited = `# note\r\n${windows}`;
    expect(server.text("/srv/app/windows.ini")).toBe(edited);
    expect(sent(servers, "file_write_text")).toEqual([
      {
        content_base64: Buffer.from(edited).toString("base64"),
        expected_sha256_hex: sha256(windows),
        mode: 0o640,
        path: "/srv/app/windows.ini",
        policy: "fail",
        sha256_hex: sha256(edited),
        size_bytes: edited.length,
        type: "file_write_text",
      },
    ]);
    expect(servers.requests.at(-1)).toMatchObject({
      confirmed: true,
      destructive: true,
      privileged: true,
    });
    await expect(save).toHaveAttribute("aria-disabled", "true");
  });

  test("never overwrites what somebody else has changed without showing it", async ({
    page,
  }) => {
    const { server, servers } = await openFiles(page, "?path=/srv/app");
    const path = "/srv/app/config.yaml";
    await row(page, "config.yaml").click();
    await expect(editor(page)).toContainText("workers: 4", EDITOR_LOADS);
    await typeAtTheStart(page, "# mine\n");
    server.file(path, "workers: 8\n");
    await page.getByRole("button", { exact: true, name: "Save" }).click();
    await page.getByRole("button", { name: "Save changes" }).click();

    const conflict = dialog(page, "config.yaml was changed on the server");
    await expect(conflict).toContainText("Removed: workers: 8");
    await expect(conflict).toContainText("Added: # mine");
    expect(server.text(path)).toBe("workers: 8\n");
    await conflict.getByRole("button", { name: "Keep editing mine" }).click();
    await expect(editor(page)).toContainText("# mine");

    // The next save names the version that was just shown, and only that one.
    server.file(path, "workers: 16\n");
    await editor(page).click();
    await page.keyboard.press("Control+s");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(conflict).toContainText("Removed: workers: 16");
    await conflict.getByRole("button", { name: "Replace with mine" }).click();
    await expect(page.getByText("Saved config.yaml")).toBeVisible();
    expect(
      sent(servers, "file_write_text").map(
        (operation) => operation.expected_sha256_hex,
      ),
    ).toEqual([
      sha256("listen: 0.0.0.0:3000\nworkers: 4\n"),
      sha256("workers: 8\n"),
      sha256("workers: 16\n"),
    ]);
    expect(server.text(path)).toMatch(/^# mine\n/);

    await typeAtTheStart(page, "# again\n");
    server.file(path, "theirs: true\n");
    await page.keyboard.press("Control+s");
    await page.getByRole("button", { name: "Save changes" }).click();
    await conflict
      .getByRole("button", { name: "Use the server's version" })
      .click();
    await expect(editor(page)).toHaveText(/^theirs: true/);
    expect(server.text(path)).toBe("theirs: true\n");
  });

  test("reads large folders in pages, and larger texts complete", async ({
    page,
  }) => {
    const { server, servers } = await openFiles(page, "?path=/var/log/journal");
    // Four jobs: the first page alone, then the others side by side.
    await expect(page.getByText("Showing 300 of 420")).toBeVisible({
      timeout: 20_000,
    });
    await page.getByRole("button", { name: "Load more" }).click();
    await expect(page.getByText("1–100 of 420")).toBeVisible();
    await expect(page.getByRole("button", { name: "Load more" })).toHaveCount(0);
    const pages = sent(servers, "file_list_dir");
    expect(Math.max(...pages.map((page) => page.limit))).toBeLessThanOrEqual(75);
    expect(pages.reduce((sum, page) => sum + page.limit, 0)).toBe(420);

    // 139 KB arrive as parts of 64 KiB, which the list of outputs cuts.
    await page.goto(`/?path=/srv/app#/remote/files/${SERVER}`);
    await row(page, "access.log").click();
    await expect(editor(page)).toContainText("/page/0 ", EDITOR_LOADS);
    // Only the lines in sight are in the page. While the editor still measures
    // them, the first jump may stop a little short.
    await expect(async () => {
      await page.keyboard.press("Control+End");
      await expect(editor(page)).toContainText("/page/2399 ", { timeout: 1_000 });
    }).toPass();
    expect(sent(servers, "file_read_text")).toEqual([]);
    expect(sent(servers, "file_download")).toEqual([
      {
        follow_symlinks: false,
        max_bytes: 1024 * 1024,
        path: "/srv/app/access.log",
        type: "file_download",
      },
    ]);
    // Nothing in between is missing: only the new line is new.
    const before = server.text("/srv/app/access.log")!;
    await page.keyboard.type("last\n");
    await page.keyboard.press("Control+s");
    await expect(dialog(page, "Save changes to access.log?")).toContainText(
      "1 line added.",
    );
    await page.keyboard.press("Enter");
    await expect(page.getByText("Saved access.log")).toBeVisible();
    expect(server.text("/srv/app/access.log")).toBe(`${before}last\n`);
  });

  test("a folder whose names do not fit is read again in smaller pages", async ({
    page,
  }) => {
    const { server, servers } = await openFiles(page, "?path=/tmp");
    await expect(page.getByText("This folder is empty")).toBeVisible();
    for (let index = 0; index < 70; index += 1) {
      server.file(`/tmp/${String(index).padStart(3, "0")}-${"x".repeat(200)}`);
    }
    await page.getByRole("button", { exact: true, name: "Refresh" }).click();
    await expect(page.locator("[data-row-id]")).toHaveCount(70, {
      timeout: 20_000,
    });
    const limits = sent(servers, "file_list_dir").map((page) => page.limit);
    expect(limits.slice(0, 3)).toEqual([75, 75, 20]);
  });

  test("later oversized pages are split without skipping names", async ({page}) => {
    const { server, servers } = await openFiles(page, "?path=/tmp");
    await expect(page.getByText("This folder is empty")).toBeVisible();
    for (let index = 0; index < 150; index += 1) {
      const suffix = index < 75 ? "" : "文".repeat(75);
      server.file(`/tmp/${String(index).padStart(3, "0")}-${suffix}`);
    }
    await page.getByRole("button", { exact: true, name: "Refresh" }).click();
    await expect(page.getByText("1–100 of 150")).toBeVisible({ timeout: 25_000 });
    const pages = sent(servers, "file_list_dir").slice(1);
    expect(pages).toContainEqual(expect.objectContaining({ offset: 75, limit: 75 }));
    expect(pages.filter(({offset}) => offset === 75)).toHaveLength(2);
    await expectNoProblems(page);
  });

  test("a link is opened where it leads, because saving through links is refused", async ({
    page,
  }) => {
    const { server, servers } = await openFiles(
      page,
      "?path=/etc/nginx/sites-enabled",
    );
    await row(page, "default").click();
    await expect(editor(page)).toContainText("listen 80;", EDITOR_LOADS);
    await expect(
      page.getByText("opened through /etc/nginx/sites-enabled/default"),
    ).toBeVisible();
    await typeAtTheStart(page, "# site\n");
    await page.keyboard.press("Control+s");
    await expect(dialog(page, "Save changes to default?")).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Saved default")).toBeVisible();
    expect(sent(servers, "file_write_text")[0].path).toBe(
      "/etc/nginx/sites-available/default",
    );
    expect(server.text("/etc/nginx/sites-available/default")).toMatch(
      /^# site\n/,
    );

    await page.getByRole("button", { exact: true, name: "/" }).click();
    await row(page, "srv").click();
    await row(page, "current").click();
    await expect(row(page, "app.py")).toBeVisible();
    await expect(page).toHaveURL(/path=%2Fsrv%2Fcurrent/);
    await page.goBack();
    await row(page, "gone").click();
    await expect(page.getByText("Could not open gone")).toBeVisible();
    await expect(
      page.getByText(
        "This link points to /srv/nothing-here, which does not exist.",
      ),
    ).toBeVisible();
  });

  test("says why something cannot be opened", async ({ page }) => {
    await openFiles(page, "?path=/root");
    await row(page, "blocked").click();
    await expect(page.getByText("Could not read /root/blocked")).toBeVisible();
    await expect(
      page.getByText("The agent is not allowed to do this on the server."),
    ).toBeVisible();
    // Nothing can be put into a folder that cannot be read.
    await expect(page.getByRole("button", { name: "Upload" })).toHaveCount(0);
    await page.getByRole("button", { name: "Go up" }).click();
    await expect(row(page, "blocked")).toBeVisible();

    await page.getByRole("button", { exact: true, name: "/" }).click();
    await row(page, "srv").click();
    await row(page, "app").click();
    await row(page, "logo.png").click();
    const details = dialog(page, "logo.png");
    await expect(details).toContainText("This is not a text file.");
    await expect(details).toContainText("/srv/app/logo.png");
    await expectNoProblems(page);
  });

  test("creates, renames, moves and copies without ever replacing something", async ({
    page,
  }) => {
    const { server, servers } = await openFiles(page, "?path=/srv/app");
    await expect(row(page, "app.py")).toBeVisible();
    const add = (item: string) =>
      page.getByRole("button", { exact: true, name: item }).click();
    await add("New folder");
    const folder = dialog(page, "New folder in /srv/app");
    await folder.getByLabel("Name").fill("releases/2026");
    await folder.getByRole("button", { name: "Create folder" }).click();
    await expect(row(page, "releases")).toBeVisible();
    expect(sent(servers, "file_mkdir")).toEqual([
      {
        mode: 0o755,
        path: "/srv/app/releases/2026",
        policy: "fail",
        recursive: true,
        type: "file_mkdir",
      },
    ]);

    await add("New file");
    const file = dialog(page, "New file in /srv/app");
    await file.getByLabel("Name").fill("app.py");
    await file.getByRole("button", { name: "Create file" }).click();
    await expect(file).toContainText(
      "Something with this name already exists here.",
    );
    await file.getByLabel("Name").fill("notes.txt");
    await file.getByRole("button", { name: "Create file" }).click();
    // It opens at once, ready to be written.
    await expect(editor(page)).toBeFocused(EDITOR_LOADS);
    expect(sent(servers, "file_write_text")[0]).toMatchObject({
      create: true,
      mode: 0o644,
      path: "/srv/app/notes.txt",
      policy: "fail",
      size_bytes: 0,
    });
    await page.getByRole("button", { name: "Close the file" }).click();

    await choose(page, "notes.txt", "Rename");
    const rename = dialog(page, "Rename notes.txt");
    await rename.getByLabel("New name").fill("readme.txt");
    await rename.getByRole("button", { name: "Rename" }).click();
    await expect(row(page, "readme.txt")).toBeVisible();
    await expect(row(page, "notes.txt")).toHaveCount(0);

    await choose(page, "readme.txt", "Copy to");
    const copy = dialog(page, "Copy readme.txt");
    await copy.getByLabel("To the folder").fill("/srv/app/releases/2026");
    await copy.getByRole("button", { exact: true, name: "Copy" }).click();
    await expect(
      page.getByText("Copied readme.txt to /srv/app/releases/2026/readme.txt"),
    ).toBeVisible();

    // Cut here, paste there, with the keyboard.
    await row(page, "readme.txt").focus();
    await page.keyboard.press("Control+x");
    await expect(
      page.getByRole("button", { name: "Move 1 item here" }),
    ).toBeVisible();
    await row(page, "releases").click();
    await expect(row(page, "2026")).toBeVisible();
    await row(page, "2026").focus();
    await page.keyboard.press("Control+v");
    await expect(row(page, "readme.txt")).toBeVisible();
    await row(page, "readme.txt").focus();
    await page.keyboard.press("Backspace");
    await expect(row(page, "app.py")).toBeVisible();
    await expect(row(page, "readme.txt")).toHaveCount(0);
    expect(server.nodes.has("/srv/app/releases/readme.txt")).toBe(true);

    for (const operation of [
      ...sent(servers, "file_rename"),
      ...sent(servers, "file_copy"),
    ]) {
      expect(operation).toMatchObject({ overwrite: false, policy: "fail" });
    }
  });

  test("a search, what was copied and the folder stay where they are still wanted", async ({
    page,
  }) => {
    const { servers } = await openFiles(page, "?path=/srv/app");
    await expect(row(page, "app.py")).toBeVisible();
    // How much there is stands beside the path.
    await expect(page.getByText("4 files, 140 KB")).toBeVisible();
    const search = page.getByPlaceholder("Search in this folder");
    await search.fill("app");
    await search.press("Escape");
    await expect(row(page, "logo.png")).toHaveCount(0);
    await row(page, "app.py").click();
    await expect(editor(page)).toBeVisible(EDITOR_LOADS);
    await page.getByRole("button", { name: "Close the file" }).click();
    await expect(search).toHaveValue("app");
    // The next folder shows everything in it; Back shows what was found.
    await page.getByRole("button", { name: "Up one folder" }).click();
    await expect(row(page, "current")).toBeVisible();
    await expect(search).toHaveValue("");
    await page.goBack();
    await expect(search).toHaveValue("app");
    await expect(row(page, "logo.png")).toHaveCount(0);

    // A look at another tool, and what was copied still waits.
    await choose(page, "app.py", "Copy");
    const paste = page.getByRole("button", { name: "Paste 1 item here" });
    await expect(paste).toBeVisible();
    const main = page.getByRole("navigation", { name: "Main" });
    await main.getByRole("link", { exact: true, name: "Services" }).click();
    await expect(page).toHaveURL(/#\/remote\/services\//);
    await main.getByRole("link", { exact: true, name: "Files" }).first().click();
    await expect(paste).toBeVisible();

    // The next server opens the same folder.
    await page.locator(".remSwitcher").click();
    await page.getByRole("option", { name: /core-fra-02/ }).last().click();
    await expect(page).toHaveURL(
      /\?path=%2Fsrv%2Fapp#\/remote\/files\/agent-fra-02$/,
    );
    await expect(row(page, "app.py")).toBeVisible();
    expect(servers.requests.at(-1)).toMatchObject({
      operation: { path: "/srv/app", type: "file_list_dir" },
      target_client_ids: ["agent-fra-02"],
    });
    // It was copied on the other one.
    await expect(paste).toHaveCount(0);

    // The path is a field: a click beside the folders starts typing.
    await page.locator(".remPathFree").click();
    const path = page.getByRole("textbox", { name: "Path" });
    await expect(path).toBeFocused();
    await path.fill("/etc");
    await path.press("Enter");
    await expect(row(page, "nginx")).toBeVisible();
  });

  test("asks before deleting and before changing whole folders, and reports each failure", async ({
    page,
  }) => {
    const { server, servers } = await openFiles(page, "?path=/srv/app");
    await expect(row(page, "app.py")).toBeVisible();
    server.folder("/srv/app/old").file("/srv/app/old/a.txt", "a");
    await page.getByRole("button", { exact: true, name: "Refresh" }).click();
    await row(page, "old").getByRole("checkbox").click();
    await row(page, "logo.png").getByRole("checkbox").click();
    await page.getByRole("button", { exact: true, name: "Delete" }).click();
    const question = dialog(page, /Delete 2 items on edge-sfo-01/);
    await expect(question).toContainText("Folders go with everything inside.");
    expect(sent(servers, "file_delete")).toEqual([]);
    // Somebody else is faster with one of them.
    server.nodes.delete("/srv/app/logo.png");
    await question.getByRole("button", { name: "Delete 2 items" }).click();
    await expect(page.getByText("Deleting: 1 of 2 did not work")).toBeVisible();
    await expect(page.getByText("Deleted 1 item")).toBeVisible();
    await expect(row(page, "old")).toHaveCount(0);
    expect(
      sent(servers, "file_delete").map(({ path, recursive }) => [
        path,
        recursive,
      ]),
    ).toEqual([
      ["/srv/app/old", true],
      ["/srv/app/logo.png", false],
    ]);

    await page.getByRole("button", { name: "Up one folder" }).click();
    await choose(page, "app", "Permissions");
    const permissions = dialog(page, "Permissions of app");
    await expect(permissions.getByLabel("As a number")).toHaveValue("0755");
    await permissions.getByLabel("Everybody else: Read").uncheck();
    await permissions.getByLabel("Everybody else: Run or enter").uncheck();
    await expect(permissions.getByLabel("As a number")).toHaveValue("0750");
    await permissions.getByLabel("Also everything inside").check();
    await expectNoProblems(page);
    await permissions
      .getByRole("button", { name: "Change permissions" })
      .click();
    const all = dialog(page, "Change the permissions of everything in app?");
    await expect(all).toBeVisible();
    expect(sent(servers, "file_chmod")).toEqual([]);
    await all.getByRole("button", { name: "Change everything" }).click();
    await expect(page.getByText("Changed permissions of app")).toBeVisible();
    expect(sent(servers, "file_chmod")).toEqual([
      {
        follow_symlinks: false,
        mode: 0o750,
        path: "/srv/app",
        policy: "fail",
        recursive: true,
        type: "file_chmod",
      },
    ]);

    await choose(page, "app", "Owner");
    const owner = dialog(page, "Owner of app");
    await owner.getByLabel("User").fill("nobody-here");
    await owner.getByRole("button", { name: "Change owner" }).click();
    await expect(
      page.getByText("This user or group does not exist on the server."),
    ).toBeVisible();
    await choose(page, "app", "Owner");
    await owner.getByLabel("User").fill("www-data");
    await owner.getByLabel("Group").fill("www-data");
    await owner.getByRole("button", { name: "Change owner" }).click();
    await expect(row(page, "app")).toContainText("33");
    expect(sent(servers, "file_chown").at(-1)).toMatchObject({
      group: "www-data",
      owner: "www-data",
      ownership_policy: "fail",
      recursive: false,
    });
  });

  test("folders, files and questions work with the keyboard alone", async ({
    page,
  }) => {
    const { servers } = await openFiles(page, "?path=/srv");
    await row(page, "app").focus();
    // Into the folder: the first row is next. Back up: the folder again.
    await page.keyboard.press("Enter");
    await expect(row(page, "access.log")).toBeFocused();
    await page.keyboard.press("Backspace");
    await expect(row(page, "app")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(row(page, "access.log")).toBeFocused();

    // A form closes with Escape, and the row has the focus again.
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("F2");
    const rename = dialog(page, "Rename app.py");
    await expect(rename.getByRole("textbox")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(rename).toHaveCount(0);
    await expect(row(page, "app.py")).toBeFocused();

    // In the editor, Escape closes the search and not the file.
    await page.keyboard.press("Enter");
    await expect(editor(page)).toBeFocused(EDITOR_LOADS);
    await page.keyboard.press("Control+f");
    const find = page.locator(".cm-search");
    await expect(find).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(find).toHaveCount(0);
    await expect(editor(page)).toBeFocused();
    await page.getByRole("button", { name: "Close the file" }).focus();
    await page.keyboard.press("Enter");
    await expect(row(page, "app.py")).toBeFocused();

    // What is deleted leaves the focus to the row that takes its place.
    await page.keyboard.press("Delete");
    const question = dialog(page, /^Delete app\.py/);
    await expect(question).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(row(page, "app.py")).toBeFocused();
    expect(sent(servers, "file_delete")).toEqual([]);
    await page.keyboard.press("Delete");
    await question.getByRole("button", { name: /^Delete/ }).focus();
    await page.keyboard.press("Enter");
    await expect(row(page, "app.py")).toHaveCount(0);
    await expect(row(page, "config.yaml")).toBeFocused();
    expect(sent(servers, "file_delete")).toHaveLength(1);
  });

  test("keeps what was typed when the editor is left", async ({ page }) => {
    const { servers } = await openFiles(page, "?path=/srv/app");
    await row(page, "config.yaml").click();
    await expect(editor(page)).toContainText("workers: 4", EDITOR_LOADS);
    await typeAtTheStart(page, "# draft\n");
    // Back only leaves the editor.
    await page.goBack();
    await expect(
      page.getByText("config.yaml has changes that are not saved"),
    ).toBeVisible();
    await page.getByRole("button", { name: "Continue editing" }).click();
    await expect(editor(page)).toContainText("# draft");

    // Another page asks, and so does another file.
    await page.getByRole("link", { exact: true, name: "Services" }).click();
    const leave = page.getByRole("dialog").filter({ hasText: "config.yaml" });
    await expect(leave).toContainText("not saved");
    await page.keyboard.press("Escape");
    await expect(leave).toBeHidden();
    await expect(editor(page)).toContainText("# draft");
    await page.goBack();
    await row(page, "app.py").click();
    const discard = dialog(page, "Discard the changes to config.yaml?");
    await discard.getByRole("button", { name: "Keep editing" }).click();
    await page.getByRole("button", { name: "Continue editing" }).click();
    await page.getByRole("button", { name: "Close the file" }).click();
    await discard.getByRole("button", { name: "Discard changes" }).click();
    await expect(row(page, "config.yaml")).toBeVisible();
    await expect(page.getByText("has changes that are not saved")).toHaveCount(0);
    expect(sent(servers, "file_write_text")).toEqual([]);
    expect(sent(servers, "file_read_text")).toHaveLength(1);
  });

  test("says beside the folder how far an upload is", async ({ page }) => {
    const { servers } = await openFiles(page, "?path=/srv/app");
    await expect(row(page, "app.py")).toBeVisible();
    const part = 64 * 1024;
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    servers.before = async ({ operation }) => {
      if (
        operation?.type === "file_transfer_chunk" &&
        operation.offset === 2 * part
      ) {
        await held;
      }
    };
    await page.getByRole("button", { exact: true, name: "Upload" }).click();
    const form = dialog(page, /Upload to edge-sfo-01/);
    await form.locator("input[type=file]").setInputFiles({
      buffer: Buffer.alloc(5 * part),
      mimeType: "application/octet-stream",
      name: "release.bin",
    });
    // Only a transfer in parts can keep to a speed, and shows its progress.
    await form.getByLabel(/Speed limit/).fill("80");
    await form.getByRole("button", { exact: true, name: "Upload" }).click();
    const transfers = page.getByRole("button", { name: /^Transfers/ });
    await expect(transfers).toHaveText("Transfers uploading 40%");
    release();
    await expect(row(page, "release.bin")).toBeVisible();
    await expect(transfers).toHaveText("Transfers");
  });

  test("uploads several files and leaves existing ones alone unless told otherwise", async ({
    page,
  }) => {
    const { server, servers } = await openFiles(page, "?path=/srv/app");
    await expect(row(page, "app.py")).toBeVisible();
    const files = [
      { buffer: Buffer.from("new\n"), mimeType: "text/plain", name: "new.txt" },
      { buffer: Buffer.from("own\n"), mimeType: "text/plain", name: "app.py" },
    ];
    const upload = page.getByRole("button", { exact: true, name: "Upload" });
    await upload.click();
    const form = dialog(page, /Upload to edge-sfo-01/);
    await form.locator("input[type=file]").setInputFiles(files);
    await expect(form.getByRole("listitem").nth(1)).toContainText("exists there");
    await expectNoProblems(page);
    await form.getByRole("button", { name: "Upload 2 files" }).click();
    await expect(row(page, "new.txt")).toBeVisible();
    await expect(page.getByText("app.py was not uploaded")).toBeVisible();
    expect(server.text("/srv/app/app.py")).toContain("http.server");
    expect(
      sent(servers, "file_push")
        .map((operation) => [
          operation.path,
          operation.existing_policy,
          operation.mode,
          operation.ownership_policy,
        ])
        .sort(),
    ).toEqual([
      ["/srv/app/app.py", "skip", 0o644, "fail"],
      ["/srv/app/new.txt", "skip", 0o644, "fail"],
    ]);

    await upload.click();
    await form.locator("input[type=file]").setInputFiles(files[1]);
    await form.getByRole("button", { name: "Replace them" }).click();
    await form.getByRole("button", { exact: true, name: "Upload" }).click();
    const question = dialog(page, /Replace 1 file on edge-sfo-01/);
    await question.getByRole("button", { name: "Upload and replace" }).click();
    await expect.poll(() => server.text("/srv/app/app.py")).toBe("own\n");
    await page.getByRole("button", { name: /^Transfers/ }).click();
    const transfers = dialog(page, "Transfers");
    await expect(transfers.getByRole("listitem")).toHaveCount(3);
    await expect(transfers).toContainText("Not uploaded");
    await expectNoProblems(page);
  });

  test("says what comes first when the server is busy with another job", async ({
    page,
  }) => {
    const { servers } = await openFiles(page, "?path=/srv/app");
    await expect(row(page, "app.py")).toBeVisible();
    servers.block();
    await page.getByRole("navigation", { name: "Folder" }).getByText("srv").click();
    const reason = page
      .locator(".remNotice")
      .filter({ hasText: "The server has not started this yet" });
    await expect(reason).toContainText(
      /edge-sfo-01 \(fo01\) is busy: Apply settings, started by .* 12 min ago/,
      { timeout: 10_000 },
    );
    await expect(reason.getByRole("link", { name: "Apply settings" })).toHaveAttribute(
      "href",
      /#\/job\/b10cb10c-/,
    );
    await expectNoProblems(page);
    servers.proceed();
    await expect(row(page, "current")).toBeVisible();
    await expect(reason).toHaveCount(0);
  });

  test("a download is complete and checked, or it is not saved", async ({
    page,
  }) => {
    const { server, servers } = await openFiles(page, "?path=/srv/app");
    const { content } = server.nodes.get("/srv/app/access.log")!;
    expect(content.length).toBeGreaterThan(2 * 64 * 1024);
    const saving = page.waitForEvent("download");
    await choose(page, "access.log", "Download");
    const saved = await saving;
    expect(saved.suggestedFilename()).toBe("access.log");
    expect((await readFile(await saved.path())).equals(content)).toBe(true);
    await expect(page.getByText("Downloaded access.log")).toBeVisible();

    // The same file, damaged on the way through the control plane.
    const handle = servers.handle.bind(servers);
    servers.handle = async (method, address, body) => {
      const answer = await handle(method, address, body);
      return answer && address.endsWith("/file-download")
        ? { ...answer, body: Buffer.from("damaged").toString("base64") }
        : answer;
    };
    const downloads: string[] = [];
    page.on("download", (download) =>
      downloads.push(download.suggestedFilename()),
    );
    await choose(page, "access.log", "Download");
    await expect(page.getByText("Could not download access.log")).toBeVisible();
    expect(downloads).toEqual([]);
  });
});

test("a locked console reads nothing and says what the unlock is for", async ({
  page,
}) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  const servers = await installRemoteServers(page);
  await page.goto(`/?path=/srv/app#/remote/files/${SERVER}`);
  await waitForConsoleShell(page);
  await expect(
    page.getByText("Unlock to see the files of edge-sfo-01 (fo01)"),
  ).toBeVisible();
  await page.waitForTimeout(300);
  expect(servers.requests).toEqual([]);
  await expectNoProblems(page);
});

test("the list, a form and the editor are readable, fit and are named", async ({
  page,
}) => {
  await openFiles(page, "?path=/srv/app");
  await expect(row(page, "app.py")).toBeVisible();
  await expectNoProblems(page);
  await page.getByRole("button", { exact: true, name: "New file" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expectNoProblems(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await row(page, "app.py").click();
  await expect(editor(page)).toContainText("import http.server", EDITOR_LOADS);
  await expectNoProblems(page);
  await page.getByRole("button", { name: "Close the file" }).click();
  await expect(row(page, "app.py")).toBeVisible();
});
