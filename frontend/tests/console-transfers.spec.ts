import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import type { JobOperation } from "../src/types";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import { pageProblems } from "./support/pageChecks";
import {
  installRemoteServers,
  type RemoteServers,
} from "./support/remoteServerMock";
import {
  chooseRowAction,
  dialog,
  EDGE,
  openAddress,
  openRareTransferTool,
  row,
  unlockWhenAsked,
} from "./support/remoteTools";

const FRA_LOG = "agent-fra-02:51515151-2222-4333-8444-555555555555";
const SFO_LOG = `${EDGE}:52525252-2222-4333-8444-555555555555`;
const BROKEN = `${EDGE}:53535353-2222-4333-8444-555555555555`;
const PART = 64 * 1024;

const sha256 = (data: Buffer | string) =>
  createHash("sha256").update(data).digest("hex");
const notifications = (page: Page) =>
  page.getByRole("region", { name: "Notifications" });
/** The form for a new transfer, which stands beside the list. */
const newTransfer = (page: Page) =>
  page.getByRole("region", { name: "New transfer" });
/** The same for an upload, or a sheet where there is no room beside the list. */
async function uploadForm(page: Page, isMobile: boolean) {
  if (!isMobile) return newTransfer(page);
  await page.getByRole("button", { exact: true, name: "Upload" }).click();
  return dialog(page, "Upload files");
}
/** It is named like the direction above it. */
const submit = (form: Locator, name = "Upload") =>
  form.getByRole("button", { exact: true, name }).last();

async function chooseServer(page: Page, form: Locator, name: RegExp) {
  await form.locator(".remSwitcher").click();
  await page.getByRole("option", { name }).last().click();
}

type Recorded = {
  fileTransferHandoffs: Array<Record<string, unknown>>;
  fileTransferSourceUploads: Array<Record<string, unknown>>;
};

function recorded<Name extends keyof Recorded>(
  page: Page,
  name: Name,
): Promise<Recorded[Name]> {
  return page.evaluate(
    (key) =>
      (window as unknown as { __vpsmanTestRequests: Recorded })
        .__vpsmanTestRequests[key],
    name,
  ) as Promise<Recorded[Name]>;
}

function sent<Type extends JobOperation["type"]>(
  servers: RemoteServers,
  type: Type,
) {
  return servers.sent(type) as Extract<JobOperation, { type: Type }>[];
}

/** Bytes that are not text and never repeat within a part. */
function bytes(length: number): Buffer {
  const data = Buffer.alloc(length);
  for (let index = 0; index < length; index += 4) {
    data.writeUInt32LE((index * 2_654_435_761) >>> 0, Math.min(index, length - 4));
  }
  return data;
}

/** Upload or download, in the form for a new transfer. */
const turn = (form: Locator, name: string) =>
  form
    .getByRole("group", { name: "Direction" })
    .getByRole("button", { exact: true, name })
    .click();

test("lists what was sent and fetched, and what can still be done", async ({
  page,
}) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  await openAddress(page, "/#/remote/transfers");
  await expect(row(page, FRA_LOG)).toContainText("Ready to save");
  await expect(row(page, BROKEN)).toContainText("Stopped");
  await expect(page.locator("[data-row-id]")).toHaveCount(5);
  expect(await pageProblems(page)).toEqual([]);

  await page.getByRole("button", { name: /^Ready to save/ }).click();
  await expect(page.locator("[data-row-id]")).toHaveCount(2);
  await expect(page).toHaveURL(/#\/remote\/transfers\/ready$/);
  await row(page, SFO_LOG).getByText("routing.log").click();
  const details = dialog(page, "routing.log");
  await expect(details).toContainText("/var/log/routing/routing.log");
  await expect(details).toContainText("edge-sfo-01");
  expect(await pageProblems(page)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(details).toBeHidden();
});

test("starts empty with something to do", async ({ isMobile, page }) => {
  await installConsoleApiMock(page, {
    fileTransferSourceArtifactsOverride: [],
    fileTransfersOverride: [],
    storedAuthSession: true,
  });
  await openAddress(page, "/#/remote/transfers");
  await expect(page.getByText("No uploads or downloads yet")).toBeVisible();
  // The palette leads to the form through the address, once.
  await openAddress(page, "/#/remote/transfers/new");
  if (isMobile) await expect(dialog(page, "Upload files")).toBeVisible();
  else {
    await expect(
      newTransfer(page).getByRole("button", { name: "Choose files" }),
    ).toBeFocused();
  }
  await expect(page).toHaveURL(/#\/remote\/transfers$/);
  expect(await pageProblems(page)).toEqual([]);
});

test.describe("finished downloads", () => {
  test.beforeEach(({ isMobile }) => {
    test.skip(isMobile, "requests do not depend on width");
  });

  test("are saved again from the control plane, checked, without the unlock", async ({
    page,
  }) => {
    await installConsoleApiMock(page, { storedAuthSession: true });
    await openAddress(page, "/#/remote/transfers");
    const saving = page.waitForEvent("download");
    await row(page, FRA_LOG)
      .getByRole("button", { exact: true, name: "Save: routing.log" })
      .click();
    const saved = await saving;
    expect(saved.suggestedFilename()).toBe("routing.log");
    expect((await readFile(await saved.path())).toString()).toContain(
      "server-side transfer handoff agent-fra-02",
    );
    await expect(notifications(page)).toContainText("Saved routing.log");
    expect(await recorded(page, "fileTransferHandoffs")).toEqual([
      {
        body: { confirmed: true },
        client_id: "agent-fra-02",
        session_id: "51515151-2222-4333-8444-555555555555",
      },
    ]);
  });

  test("are saved one after another, and one that fails stops no other", async ({
    page,
  }) => {
    await installConsoleApiMock(page, { storedAuthSession: true });
    await page.addInitScript(() => {
      const previous = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        const state = window as unknown as { __refuse?: boolean };
        return state.__refuse !== false && url.includes("51515151-2222") && url.endsWith("/handoff")
          ? Promise.resolve(
              new Response(
                JSON.stringify({ error: "file_transfer_handoff_outputs_pruned" }),
                { headers: { "Content-Type": "application/json" }, status: 409 },
              ),
            )
          : previous(input, init);
      };
    });
    await openAddress(page, "/#/remote/transfers");
    for (const id of [FRA_LOG, SFO_LOG, BROKEN]) {
      await row(page, id).getByRole("checkbox").check();
    }
    const names: string[] = [];
    page.on("download", (download) => names.push(download.suggestedFilename()));
    await page
      .getByRole("toolbar", { name: "Selection" })
      .getByRole("button", { exact: true, name: "Save" })
      .click();
    await expect(
      page.getByText("1 of 2 files could not be saved"),
    ).toBeVisible();
    // Files with the same name from several servers stay apart.
    expect(names).toEqual(["edge-sfo-01 (fo01)-52525252-routing.log"]);
    await page.evaluate(() => {
      (window as unknown as { __refuse: boolean }).__refuse = false;
    });
    await page.getByRole("button", { name: "Try again" }).click();
    await expect.poll(() => names).toHaveLength(2);
    await expect(page.getByText("could not be saved")).toHaveCount(0);
  });

  test("a large one goes straight to disk, and nothing is kept of a damaged one", async ({
    page,
  }) => {
    await installConsoleApiMock(page, { storedAuthSession: true });
    await page.addInitScript(() => {
      const state = { aborted: false, closed: false, name: "" };
      Object.assign(window, {
        __disk: state,
        showSaveFilePicker: async (options: { suggestedName: string }) => {
          state.name = options.suggestedName;
          return {
            createWritable: async () => ({
              abort: async () => void (state.aborted = true),
              close: async () => void (state.closed = true),
              write: async () => undefined,
            }),
          };
        },
      });
      const previous = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const answer = await previous(input, init);
        const url = input instanceof Request ? input.url : String(input);
        if (!url.endsWith("/handoff")) return answer;
        // The control plane promises 200 MiB; far less arrives.
        const body = { ...(await answer.json()), size_bytes: 200 * 1024 * 1024 };
        return new Response(JSON.stringify(body), {
          headers: { "Content-Type": "application/json" },
        });
      };
    });
    await openAddress(page, "/#/remote/transfers");
    await chooseRowAction(page, FRA_LOG, "Save");
    await expect(page.getByText("Could not save routing.log")).toBeVisible();
    await expect(page.getByText(/did not arrive complete/)).toBeVisible();
    expect(
      await page.evaluate(
        () => (window as unknown as { __disk: unknown }).__disk,
      ),
    ).toEqual({ aborted: true, closed: false, name: "routing.log" });
  });
});

test.describe("transfers of this browser", () => {
  test.beforeEach(({ isMobile }) => {
    test.skip(isMobile, "requests and guards do not depend on width");
  });

  test("an upload in parts shows progress, can be stopped, and goes on where it was", async ({
    page,
  }) => {
    await installConsoleApiMock(page, { storedAuthSession: true });
    const servers = await installRemoteServers(page);
    await openAddress(page, "/#/remote/transfers");
    const form = newTransfer(page);
    const content = bytes(5 * PART + 100);
    await form.locator("input[type=file]").setInputFiles({
      buffer: content,
      mimeType: "application/octet-stream",
      name: "release.bin",
    });
    await expect(submit(form)).toHaveAttribute("aria-disabled", "true");
    await form.getByRole("button", { name: "Choose a server" }).click();
    await page.getByRole("option", { name: /edge-sfo-01/ }).last().click();
    await form.getByLabel("To the folder").fill("/srv/app");
    await form.getByLabel("Permissions", { exact: true }).fill("0755");
    // A limit is only possible in parts; it is entered as everywhere else.
    await form.getByLabel(/Speed limit/).fill("0.01");
    await submit(form).click();
    await expect(form.getByText(/Enter a number from 0.1/)).toBeVisible();
    await form.getByLabel(/Speed limit/).fill("80");
    expect(await pageProblems(page)).toEqual([]);

    // Holds the third part until the person has pressed Stop.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    servers.before = async ({ operation }) => {
      if (operation?.type === "file_transfer_chunk" && operation.offset === 2 * PART) {
        await held;
      }
    };
    await submit(form).click();
    await unlockWhenAsked(page);
    const upload = page.locator("[data-row-id]").first();
    await expect(upload).toContainText("release.bin");
    await expect(upload).toContainText(/Uploading\s*131 KB of 328 KB/);
    await expect(
      upload.getByRole("meter", { name: "39% of release.bin" }),
    ).toBeVisible();
    // The next file mostly goes to the same place.
    await expect(form.getByRole("list", { name: "Files to upload" })).toHaveCount(0);
    await expect(form.getByLabel("To the folder")).toHaveValue("/srv/app");
    await upload
      .getByRole("button", { exact: true, name: "Stop: release.bin" })
      .click();
    release();
    await expect(upload).toContainText("Stopped");
    expect(sent(servers, "file_transfer_commit")).toEqual([]);
    expect(servers.server(EDGE).nodes.has("/srv/app/release.bin")).toBe(false);

    await upload
      .getByRole("button", { exact: true, name: "Continue: release.bin" })
      .click();
    await expect(upload).toContainText("Uploaded");
    expect(
      servers.server(EDGE).nodes.get("/srv/app/release.bin")!.content.equals(content),
    ).toBe(true);
    const [start, again] = sent(servers, "file_transfer_start");
    expect(again).toEqual(start);
    expect(start).toMatchObject({
      chunk_size_bytes: PART,
      existing_policy: "skip",
      mode: 0o755,
      path: "/srv/app/release.bin",
      rate_limit_kbps: 80_000,
      sha256_hex: sha256(content),
      size_bytes: content.length,
    });
    // Every part exactly once, in order, each with its own hash.
    const parts = sent(servers, "file_transfer_chunk");
    expect(parts.map(({ offset }) => offset)).toEqual(
      [0, 1, 2, 3, 4, 5].map((part) => part * PART),
    );
    for (const { chunk, offset } of parts) {
      const part = content.subarray(offset, offset + PART);
      expect(chunk).toMatchObject({
        data_base64: part.toString("base64"),
        offset,
        sha256_hex: sha256(part),
        size_bytes: part.length,
      });
    }
    expect(sent(servers, "file_transfer_commit")).toHaveLength(1);
    for (const request of servers.requests) {
      expect(request).toMatchObject({
        confirmed: true,
        privileged: true,
        target_client_ids: [EDGE],
      });
    }
    // Whoever looks at another page meanwhile is told when it is done.
    await expect(notifications(page)).toContainText(
      "Uploaded release.bin to edge-sfo-01",
    );
  });

  test("one that waits for a busy server says so, and stops at once", async ({
    page,
  }) => {
    await installConsoleApiMock(page, { storedAuthSession: true });
    const servers = await installRemoteServers(page);
    servers.block();
    await openAddress(page, "/#/remote/transfers");
    const form = newTransfer(page);
    await form.locator("input[type=file]").setInputFiles({
      buffer: bytes(9 * 1024 * 1024),
      mimeType: "application/octet-stream",
      name: "large.bin",
    });
    await form.getByRole("button", { name: "Choose a server" }).click();
    await page.getByRole("option", { name: /edge-sfo-01/ }).last().click();
    await form.getByLabel("To the folder").fill("/srv/app");
    await submit(form).click();
    await unlockWhenAsked(page);
    const upload = page.locator("[data-row-id]").first();
    await expect(upload).toContainText("Waiting for the server", {
      timeout: 10_000,
    });
    await upload.getByText("large.bin").first().click();
    const details = dialog(page, "large.bin");
    await expect(details).toContainText(
      /edge-sfo-01 \(fo01\) is busy: Apply settings/,
    );
    expect(await pageProblems(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await upload.getByRole("button", { name: /^Stop: / }).click();
    await expect(upload).toContainText("Stopped");
    // Nothing is left that would run there later.
    expect(servers.canceled).toEqual([
      { command: "file_transfer_start", reason: "transfer_step_given_up" },
    ]);
  });

  test("an upload that is given up leaves nothing on the server", async ({
    page,
  }) => {
    await installConsoleApiMock(page, { storedAuthSession: true });
    const servers = await installRemoteServers(page);
    servers.before = ({ operation }) => {
      if (operation?.type === "file_transfer_chunk" && operation.offset > 0) {
        throw new Error("agent_not_online");
      }
    };
    await openAddress(page, "/?path=/srv/app#/remote/files/agent-sfo-01");
    await page
      .locator(".pageBody")
      .getByRole("button", { exact: true, name: "Unlock" })
      .click();
    await unlockWhenAsked(page);
    await page
      .getByRole("button", { exact: true, name: "Upload" })
      .first()
      .click();
    const form = dialog(page, /Upload to edge-sfo-01/);
    await form.locator("input[type=file]").setInputFiles({
      buffer: bytes(9 * 1024 * 1024),
      mimeType: "application/octet-stream",
      name: "large.bin",
    });
    await form.getByRole("button", { exact: true, name: "Upload" }).click();
    await expect(notifications(page)).toContainText("Could not upload large.bin");
    await page.getByRole("button", { name: "Show transfers" }).first().click();
    const upload = page.locator("[data-row-id]").first();
    await expect(upload).toContainText("Failed");
    await page.getByRole("button", { name: /^Not finished/ }).click();
    await upload.hover();
    await upload.getByRole("button", { name: /^Actions for/ }).click();
    await page.getByRole("menuitem", { name: "Give up" }).click();
    await dialog(page, "Give up this upload?")
      .getByRole("button", { name: "Delete the unfinished file" })
      .click();
    await expect(page.getByText("Nothing has broken off")).toBeVisible();
    const [start] = sent(servers, "file_transfer_start");
    expect(sent(servers, "file_transfer_abort")).toEqual([
      {
        resume_token_hash: start.resume_token_hash,
        session_id: start.session_id,
        type: "file_transfer_abort",
      },
    ]);
  });

  test("one that was broken off earlier can be started over", async ({
    page,
  }) => {
    await installConsoleApiMock(page, {
      fileTransfersOverride: [
        interrupted("download", "/srv/app/access.log"),
        interrupted("upload", "/srv/app/release.bin"),
      ],
      storedAuthSession: true,
    });
    const servers = await installRemoteServers(page);
    await openAddress(page, "/#/remote/transfers");
    const download = page.locator("[data-row-id]").filter({ hasText: "access.log" });
    await expect(download).toContainText("Interrupted");
    await expect(download).toContainText("31% arrived");
    const saving = page.waitForEvent("download");
    await download.getByRole("button", { name: "Start over" }).click();
    await unlockWhenAsked(page);
    const saved = await saving;
    expect(
      (await readFile(await saved.path())).equals(
        servers.server(EDGE).nodes.get("/srv/app/access.log")!.content,
      ),
    ).toBe(true);
    // It had a limit of 50 Mbps, so it goes in parts again, as limited.
    expect(sent(servers, "file_transfer_download_start")[0]).toMatchObject({
      path: "/srv/app/access.log",
      rate_limit_kbps: 50_000,
    });

    // The browser has not kept the file, so an upload needs it once more.
    await page
      .locator("[data-row-id]")
      .filter({ hasText: "release.bin" })
      .getByRole("button", { name: "Start over" })
      .click();
    const form = dialog(page, /Upload to edge-sfo-01/);
    await expect(form).toContainText("Choose release.bin again.");
    await expect(form.getByLabel("To the folder")).toHaveValue("/srv/app");
  });

  test("a file kept on the control plane can be sent to any server", async ({
    page,
  }) => {
    await installConsoleApiMock(page, { storedAuthSession: true });
    const servers = await installRemoteServers(page);
    await openAddress(page, "/#/remote/transfers");
    await page.getByRole("button", { name: "Saved files" }).click();
    const kept = dialog(page, "Saved files");
    await expect(kept.getByRole("listitem")).toContainText("payload.bin");
    const content = Buffer.from("reusable source payload");
    await kept.locator("input[type=file]").setInputFiles({
      buffer: content,
      mimeType: "application/octet-stream",
      name: "source.bin",
    });
    await kept.getByLabel("Name").fill("agent.conf");
    expect(await pageProblems(page)).toEqual([]);
    await kept.getByRole("button", { name: "Save file" }).click();
    await expect(notifications(page)).toContainText("Saved agent.conf");
    expect(await recorded(page, "fileTransferSourceUploads")).toEqual([
      {
        confirmed: true,
        name: "agent.conf",
        sha256_hex: sha256(content),
        size_bytes: content.length,
        source_base64: content.toString("base64"),
      },
    ]);

    await kept
      .getByRole("listitem")
      .filter({ hasText: "payload.bin" })
      .getByRole("button", { name: "Upload to a server" })
      .click();
    const form = newTransfer(page);
    await expect(form.getByRole("listitem")).toContainText("payload.bin");
    await form.getByRole("button", { name: "Choose a server" }).click();
    await page.getByRole("option", { name: /edge-sfo-01/ }).last().click();
    await form.getByLabel("To the folder").fill("/srv/app");
    await submit(form).click();
    await unlockWhenAsked(page);
    await expect
      .poll(() => servers.server(EDGE).text("/srv/app/payload.bin"))
      .toBe("stored source artifact");
  });
});

test("a look at the other direction or another page loses nothing", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the form beside the list is a desktop layout");
  await installConsoleApiMock(page, { storedAuthSession: true });
  const servers = await installRemoteServers(page);
  await openAddress(page, "/#/remote/transfers");
  const form = newTransfer(page);
  // Beside the form the list is narrow, but nothing has to be scrolled to.
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator("[data-row-id]")).not.toHaveCount(0);
  expect(
    await page.getByRole("grid", { name: "Transfers" }).evaluate((grid) => {
      for (let part: Element | null = grid; part; part = part.parentElement) {
        if (part.scrollWidth > part.clientWidth) return part.className;
      }
      return null;
    }),
  ).toBeNull();
  await chooseServer(page, form, /edge-sfo-01/);
  await form.getByLabel("To the folder").fill("/srv/app");
  await form.getByLabel(/Speed limit/).fill("80");
  await turn(form, "Download");
  // The same server, the same place, the same limit.
  await expect(form.locator(".remSwitcher")).toContainText("edge-sfo-01");
  const path = form.getByLabel("File on the server");
  await expect(path).toHaveValue("/srv/app/");
  await expect(form.getByLabel(/Speed limit/)).toHaveValue("80");
  await path.fill("/srv/app/config.yaml");
  await turn(form, "Upload");
  await expect(form.getByLabel("To the folder")).toHaveValue("/srv/app");
  await turn(form, "Download");
  await expect(path).toHaveValue("/srv/app/config.yaml");

  // The filters count what they would show, and stay with the search.
  const direction = page.getByLabel("Direction", { exact: true }).last();
  await expect(direction.locator("option")).toHaveText([
    "Any",
    "Uploads (2)",
    "Downloads (3)",
  ]);
  await direction.selectOption("download");
  await expect(page.locator("[data-row-id]")).toHaveCount(3);
  await expect(page.getByRole("button", { name: "All 3" })).toBeVisible();
  const search = page.getByPlaceholder("Search transfers");
  await search.fill("routing");
  await expect(page.locator("[data-row-id]")).toHaveCount(2);
  await search.press("Escape");
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { exact: true, name: "Services" })
    .click();
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { exact: true, name: "Transfers" })
    .click();
  await expect(search).toHaveValue("routing");
  await expect(direction).toHaveValue("download");
  await expect(page.locator("[data-row-id]")).toHaveCount(2);
  await expect(path).toHaveValue("/srv/app/config.yaml");

  // After another area the list starts afresh. What was entered waits.
  await page.goto("/#/jobs");
  await page.goto("/#/remote/transfers");
  await expect(search).toHaveValue("");
  await expect(path).toHaveValue("/srv/app/config.yaml");
  await expect(form.getByLabel(/Speed limit/)).toHaveValue("80");

  // Without a way through the folders, and as limited.
  await path.fill("/srv/app/none.log");
  await submit(form, "Download").click();
  await unlockWhenAsked(page);
  await expect(form.getByText("Could not download none.log")).toBeVisible();
  await path.fill("/srv/app/config.yaml");
  await expect(form.getByText(/Could not download/)).toHaveCount(0);
  const saving = page.waitForEvent("download");
  await submit(form, "Download").click();
  expect((await saving).suggestedFilename()).toBe("config.yaml");
  expect(sent(servers, "file_transfer_download_start")[0]).toMatchObject({
    path: "/srv/app/config.yaml",
    rate_limit_kbps: 80_000,
  });
  await expect(form.getByText(/Could not download/)).toHaveCount(0);
});

test("chosen files stay for a look at another tool, and a name stays with its file", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the form beside the list is a desktop layout");
  await installConsoleApiMock(page, { storedAuthSession: true });
  const servers = await installRemoteServers(page);
  await openAddress(page, "/#/remote/transfers/broken");
  const form = newTransfer(page);
  const file = (name: string) => ({
    buffer: Buffer.from(name),
    mimeType: "text/plain",
    name,
  });
  await chooseServer(page, form, /edge-sfo-01/);
  await form.getByLabel("To the folder").fill("/srv/app");
  await form.locator("input[type=file]").setInputFiles(file("app-2026.conf"));
  const nameThere = form.getByLabel("Name there");
  await nameThere.fill("app.conf");
  const sidebar = page.getByRole("navigation", { name: "Main" });
  await sidebar.getByRole("link", { exact: true, name: "Storage" }).click();
  await sidebar.getByRole("link", { exact: true, name: "Transfers" }).click();
  const chosen = form.getByRole("list", { name: "Files to upload" });
  await expect(chosen).toContainText("app-2026.conf");
  await expect(nameThere).toHaveValue("app.conf");

  // Another file never goes under the name that was typed for the first.
  await form.locator("input[type=file]").setInputFiles(file("backup.sql"));
  await chosen
    .getByRole("button", { name: "Leave out app-2026.conf" })
    .click();
  await expect(chosen).toContainText("backup.sql");
  await expect(nameThere).toHaveValue("backup.sql");
  await submit(form).click();
  await unlockWhenAsked(page);
  await expect
    .poll(() => servers.server(EDGE).text("/srv/app/backup.sql"))
    .toBe("backup.sql");
  await expect(chosen).toHaveCount(0);
});

test("a message about a transfer leads to it, whatever was listed before", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the rules do not depend on the width");
  await installConsoleApiMock(page, { storedAuthSession: true });
  await installRemoteServers(page);
  await openAddress(page, "/#/remote/transfers/broken");
  await expect(
    page.getByRole("button", { name: /^Not finished/ }),
  ).toHaveAttribute("aria-pressed", "true");
  const direction = page.getByLabel("Direction", { exact: true }).last();
  const search = page.getByPlaceholder("Search transfers");
  await direction.selectOption("download");
  await search.fill("nothing like it");
  await page.evaluate((server) => {
    window.location.hash = `#/remote/files/${server}`;
  }, EDGE);
  await page
    .locator(".pageBody")
    .getByRole("button", { exact: true, name: "Unlock" })
    .click();
  await unlockWhenAsked(page);
  await page
    .getByRole("button", { exact: true, name: "Upload" })
    .first()
    .click();
  const form = dialog(page, /Upload to edge-sfo-01/);
  await form.getByLabel("To the folder").fill("/srv/app");
  await form.locator("input[type=file]").setInputFiles({
    buffer: Buffer.from("hello"),
    mimeType: "text/plain",
    name: "note.txt",
  });
  await form.getByRole("button", { exact: true, name: "Upload" }).click();
  await notifications(page)
    .getByRole("button", { name: "Show transfers" })
    .click();
  await expect(page).toHaveURL(/#\/remote\/transfers$/);
  const note = page.locator("[data-row-id]").filter({ hasText: "note.txt" });
  await expect(note).toBeVisible();

  // The same from the list of transfers in the file browser.
  await direction.selectOption("download");
  await search.fill("nothing like it");
  await page.goBack();
  await page.getByRole("button", { name: /^Transfers/ }).first().click();
  await page.getByRole("link", { name: "All transfers" }).click();
  await expect(note).toBeVisible();
  await expect(search).toHaveValue("");
  await expect(direction).toHaveValue("");
});

test("an advanced transfer keeps what each direction needs", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the rules do not depend on width");
  await installConsoleApiMock(page, { storedAuthSession: true });
  await openAddress(page, "/#/remote/transfers");
  await page.getByRole("button", { name: "Advanced transfer" }).click();
  const form = dialog(page, "Advanced transfer");
  await form.getByRole("button", { exact: true, name: "Servers" }).click();
  await page.getByRole("option", { name: /edge-sfo-01/ }).first().click();
  await page.keyboard.press("Escape");
  await form.getByLabel("Server file path").fill("/srv/app/a.bin");
  await form.getByLabel("Original file").setInputFiles({
    buffer: Buffer.from("a"),
    mimeType: "application/octet-stream",
    name: "a.bin",
  });
  const token = form.getByLabel(/^Resume token/);
  await token.fill("only for the upload");
  await turn(form, "Download");
  // One server fits both. A token belongs to one transfer.
  await expect(
    form.getByRole("button", { name: /^Remove edge-sfo-01/ }),
  ).toBeVisible();
  await expect(form.getByLabel("Server file path")).toHaveValue("/srv/app/a.bin");
  await expect(token).toHaveValue("");
  await turn(form, "Upload");
  await expect(token).toHaveValue("only for the upload");
  expect(
    await form
      .getByLabel("Original file")
      .evaluate((input: HTMLInputElement) => input.files?.[0]?.name),
  ).toBe("a.bin");
});

test("an advanced transfer starts with what the form beside it says", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the form beside the list is a desktop layout");
  await installConsoleApiMock(page, { storedAuthSession: true });
  const servers = await installRemoteServers(page);
  await openAddress(page, "/#/remote/transfers");
  const pane = newTransfer(page);
  await chooseServer(page, pane, /edge-sfo-01/);
  await pane.getByLabel("To the folder").fill("/srv/app");
  await pane.getByRole("button", { name: "Replace them" }).click();
  await pane.getByLabel("Permissions").fill("0600");
  await pane.getByLabel(/^User/).fill("www-data");
  await pane.getByLabel(/Speed limit/).fill("80");
  const openAdvanced = async () => {
    await page.getByRole("button", { name: "Advanced transfer" }).click();
    return dialog(page, "Advanced transfer");
  };

  // Without a file yet, the path says where it goes.
  let form = await openAdvanced();
  const path = form.getByLabel("Server file path");
  await expect(path).toHaveValue("/srv/app/");
  await form.getByLabel("Original file").setInputFiles({
    buffer: Buffer.from("a"),
    mimeType: "application/octet-stream",
    name: "other.bin",
  });
  await expect(form).toContainText("It becomes /srv/app/other.bin.");
  await page.keyboard.press("Escape");
  await page
    .getByRole("dialog", { name: /^Discard/ })
    .getByRole("button", { exact: true, name: "Discard" })
    .click();
  await expect(form).toHaveCount(0);

  await pane.locator("input[type=file]").setInputFiles({
    buffer: bytes(3 * PART),
    mimeType: "application/octet-stream",
    name: "release.bin",
  });
  form = await openAdvanced();
  await expect(
    form.getByRole("button", { name: /^Remove edge-sfo-01/ }),
  ).toBeVisible();
  await expect(path).toHaveValue("/srv/app/release.bin");
  expect(
    await form
      .getByLabel("Original file")
      .evaluate((input: HTMLInputElement) => input.files?.[0]?.name),
  ).toBe("release.bin");
  await expect(form.getByLabel("File mode")).toHaveValue("0600");
  await expect(form.getByLabel(/^User/)).toHaveValue("www-data");
  await expect(form.getByLabel("Replace existing files")).toBeChecked();
  await expect(
    form.getByLabel("Speed limit in Kbit/s", { exact: true }),
  ).toHaveValue("80000");
  await form.getByRole("button", { name: "Upload and replace" }).click();
  await unlockWhenAsked(page);
  await expect(form).toHaveCount(0);
  await expect
    .poll(() => sent(servers, "file_transfer_start")[0])
    .toMatchObject({ mode: 0o600, path: "/srv/app/release.bin" });
  // The file is on its way, and replacing is asked anew for the next one.
  await expect(pane.getByRole("list", { name: "Files to upload" })).toHaveCount(0);
  await expect(
    pane.getByRole("button", { name: "Keep them" }),
  ).toHaveAttribute("aria-pressed", "true");

  // The same for a download.
  await pane
    .getByRole("group", { name: "Direction" })
    .getByRole("button", { exact: true, name: "Download" })
    .click();
  await pane.getByLabel("File on the server").fill("/srv/app/");
  form = await openAdvanced();
  await expect(
    form
      .getByRole("group", { name: "Direction" })
      .getByRole("button", { exact: true, name: "Download" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(path).toHaveValue("/srv/app/");
  await submit(form, "Download").click();
  await expect(form.getByRole("alert")).toHaveText(
    "Enter the path of a file, not of a folder.",
  );
});

test("another file in the advanced form goes by its own name", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the form beside the list is a desktop layout");
  await installConsoleApiMock(page, { storedAuthSession: true });
  const servers = await installRemoteServers(page);
  await openAddress(page, "/#/remote/transfers");
  const pane = newTransfer(page);
  const text = (name: string) => ({
    buffer: Buffer.from(`this is ${name}`),
    mimeType: "text/plain",
    name,
  });
  await chooseServer(page, pane, /edge-sfo-01/);
  await pane.getByLabel("To the folder").fill("/srv/app");
  await pane.getByRole("button", { name: "Replace them" }).click();
  await pane.locator("input[type=file]").setInputFiles(text("app-2026.conf"));
  await pane.getByLabel("Name there").fill("app.conf");
  await page.getByRole("button", { name: "Advanced transfer" }).click();
  const form = dialog(page, "Advanced transfer");
  const path = form.getByLabel("Server file path");
  const source = form.getByLabel("Original file");
  await expect(path).toHaveValue("/srv/app/app.conf");

  // Nobody asked for the dump to replace the configuration.
  await source.setInputFiles(text("dump.sql"));
  await expect(form).toContainText("It becomes /srv/app/dump.sql.");
  // A path somebody types says where any file goes.
  await path.fill("/srv/app/today.sql");
  await source.setInputFiles(text("night.sql"));
  await expect(path).toHaveValue("/srv/app/today.sql");
  await form.getByRole("button", { name: "Upload and replace" }).click();
  await unlockWhenAsked(page);
  await expect(form).toHaveCount(0);
  await expect
    .poll(() => sent(servers, "file_transfer_start")[0])
    .toMatchObject({ path: "/srv/app/today.sql" });
});

/** A transfer whose browser was closed a day ago. */
function interrupted(direction: "download" | "upload", path: string) {
  return {
    chunk_size_bytes: PART,
    client_id: EDGE,
    direction,
    handoff_available: false,
    handoff_download_path: null,
    handoff_evidence_status: "not_completed",
    handoff_object_key: null,
    handoff_unavailable_reason: null,
    last_chunk_sha256_hex: null,
    last_chunk_size_bytes: PART,
    last_command_type:
      direction === "upload" ? "file_transfer_chunk" : "file_transfer_download_chunk",
    last_event:
      direction === "upload" ? "file_transfer_chunk_ack" : "file_transfer_download_chunk",
    last_job_id: "57575757-2222-4333-8444-555555555555",
    last_seq: 4,
    observed_at: new Date(Date.now() - 86_400_000).toISOString(),
    path,
    progress_bytes: 327_680,
    progress_ratio: 0.3125,
    rate_limit_kbps: 50_000,
    resumed: false,
    session_id:
      direction === "upload"
        ? "81818181-2222-4333-8444-555555555555"
        : "82828282-2222-4333-8444-555555555555",
    sha256_hex: null,
    size_bytes: 1_048_576,
    status: "transferring",
  } as never;
}

test("recovery keeps the original server, file name and transfer identity", async ({
  page,
}) => {
  await installConsoleApiMock(page, {
    fileTransfersOverride: [interrupted("upload", "/srv/app/release.bin")],
    storedAuthSession: true,
  });
  await installRemoteServers(page);
  await openAddress(page, "/#/remote/transfers");
  const upload = page
    .locator("[data-row-id]")
    .filter({ hasText: "release.bin" });
  await upload.getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: "Resume transfer" }).click();
  const form = dialog(page, "Resume transfer");
  await expect(form.getByLabel("Server ID")).toHaveValue(EDGE);
  await expect(form.getByLabel("Server ID")).not.toBeEditable();
  await expect(form.getByLabel("Server file path")).toHaveValue(
    "/srv/app/release.bin",
  );
  await expect(form.getByLabel("Server file path")).not.toBeEditable();
  await expect(form.getByLabel("Transfer session ID")).toHaveValue(
    "81818181-2222-4333-8444-555555555555",
  );
  await expect(
    form.getByLabel("Speed limit in Kbit/s", { exact: true }),
  ).toHaveValue("50000");
  await expect(form.getByLabel("Chunk bytes")).toHaveValue(String(PART));
  await form.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(form).toContainText("Enter the original resume token.");
});

test("advanced download accepts an unfinished path while editing", async ({
  isMobile,
  page,
}) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  await openAddress(page, "/#/remote/transfers");
  await openRareTransferTool(page, isMobile, "Advanced transfer");
  const form = dialog(page, "Advanced transfer");
  await form.getByRole("button", { name: "Download", exact: true }).click();
  expect(await pageProblems(page)).toEqual([]);
  await form.getByLabel("Server file path").fill("unfinished");
  await expect(form.getByLabel("Save as")).toHaveAttribute(
    "placeholder",
    "unfinished",
  );
  await form.getByLabel("Server file path").fill("/srv/logs/site.log");
  await expect(form.getByLabel("Save as")).toHaveAttribute(
    "placeholder",
    "site.log",
  );
});

test("stopped upload exports no secrets and resumes after reload at the accepted offset", async ({
  context,
  isMobile,
  page,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await installConsoleApiMock(page, { storedAuthSession: true });
  const servers = await installRemoteServers(page);
  await openAddress(page, "/#/remote/transfers");
  const content = bytes(PART * 2 + 128);
  const file = {
    name: "deploy.conf",
    mimeType: "application/octet-stream",
    buffer: content,
  };
  const upload = await uploadForm(page, isMobile);
  await upload.locator("input[type=file]").setInputFiles(file);
  await upload.getByRole("button", { name: "Choose a server" }).click();
  await page
    .getByRole("option", { name: /edge-sfo-01/ })
    .last()
    .click();
  await upload.getByLabel("To the folder").fill("/srv/app");
  await upload.getByLabel("Permissions", { exact: true }).fill("0600");
  await upload.getByLabel(/^User/).fill("operator");
  await upload.getByLabel(/Speed limit/).fill("80");
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  servers.before = async ({ operation }) => {
    if (operation?.type === "file_transfer_chunk" && operation.offset === PART)
      await held;
  };
  await submit(upload).click();
  await unlockWhenAsked(page);
  const row = page
    .locator("[data-row-id]")
    .filter({ hasText: "deploy.conf" })
    .first();
  await expect(row).toContainText(/65.5 KB|66 KB|65 KB/);
  await row.getByRole("button", { name: /^Stop: / }).click();
  release();
  await expect(row).toContainText("Stopped");
  await row.getByText("deploy.conf").first().click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save recovery file" }).click();
  const recovery = await download;
  const settings = await readFile(await recovery.path(), "utf8");
  const [start] = sent(servers, "file_transfer_start");
  expect(JSON.parse(settings)).toMatchObject({
    chunkSizeBytes: PART,
    clientIds: [EDGE],
    path: "/srv/app/deploy.conf",
    sizeBytes: content.length,
    sha256: sha256(content),
    sessionId: start.session_id,
    rateLimitKbps: 80000,
    options: { mode: 0o600, owner: "operator" },
  });
  await page.getByRole("button", { name: "Copy resume token" }).click();
  await expect(page.getByText(/Token copied/)).toBeVisible();
  const token = await page.evaluate(() => navigator.clipboard.readText());
  expect(sha256(token)).toBe(start.resume_token_hash);
  expect(settings).not.toContain(token);
  expect(settings).not.toMatch(/token|material|keyHex|bytes_base64/i);
  const stored = await page.evaluate(() =>
    JSON.stringify([localStorage, sessionStorage, history.state]),
  );
  expect(stored).not.toContain(token);

  await page.reload();
  await openRareTransferTool(page, isMobile, "Advanced transfer");
  const form = dialog(page, "Advanced transfer");
  await form.getByLabel("Recovery file").setInputFiles(await recovery.path());
  const resume = dialog(page, "Resume transfer");
  await expect(resume.getByLabel("Transfer session ID")).toHaveValue(
    start.session_id,
  );
  await expect(resume.getByLabel("Server ID")).toHaveValue(EDGE);
  await expect(resume).toContainText("Owner operator.");
  await expect(resume.getByLabel("File mode")).toHaveValue("0600");
  const resumeToken = resume.getByLabel("Resume token", { exact: true });
  await expect(resumeToken).toHaveValue("");
  await resumeToken.fill(token);
  const before = servers.requests.length;
  await resume
    .getByLabel("Original file")
    .setInputFiles({ ...file, buffer: Buffer.alloc(content.length) });
  await resume.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(resume).toContainText("SHA-256 differs");
  expect(servers.requests).toHaveLength(before);
  await resume.getByLabel("Original file").setInputFiles(file);
  expect(await pageProblems(page)).toEqual([]);
  await resume.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(row).toContainText("Uploaded");
  expect(sent(servers, "file_transfer_commit")[0]).toMatchObject({
    ownership: { owner: "operator", policy: "fail" },
  });
  expect(
    sent(servers, "file_transfer_chunk").map((step) => step.offset),
  ).toEqual([0, PART, 2 * PART]);
  expect(
    servers
      .server(EDGE)
      .nodes.get("/srv/app/deploy.conf")
      ?.content.equals(content),
  ).toBe(true);
});

test("recovery settings with a different origin or target cannot redirect an interrupted upload", async ({
  page,
}) => {
  await installConsoleApiMock(page, {
    storedAuthSession: true,
    fileTransfersOverride: [interrupted("upload", "/srv/app/release.bin")],
  });
  const servers = await installRemoteServers(page);
  await openAddress(page, "/#/remote/transfers");
  const upload = page
    .locator("[data-row-id]")
    .filter({ hasText: "release.bin" });
  await upload.getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: "Resume transfer" }).click();
  const form = dialog(page, "Resume transfer");
  const load = (origin: string) =>
    form.getByLabel("Recovery file").setInputFiles({
      name: "transfer.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          format: "vpsman-transfer-v1",
          origin,
          direction: "upload",
          sessionId: "81818181-2222-4333-8444-555555555555",
          clientIds: ["other"],
          fileName: "release.bin",
          path: "/srv/app/release.bin",
          sizeBytes: 1048576,
          sha256: "a".repeat(64),
          chunkSizeBytes: PART,
          rateLimitKbps: 0,
          sharedOffset: false,
          options: {
            mode: 384,
            existingPolicy: "replace",
            owner: "",
            group: "",
            ownershipPolicy: "fail",
          },
        }),
      ),
    });
  await load("https://unrelated.example");
  await expect(form).toContainText("different control plane");
  await load(new URL(page.url()).origin);
  await expect(form).toContainText("does not match this transfer");
  await expect(form.getByLabel("Server ID")).toHaveValue(EDGE);
  expect(servers.requests).toHaveLength(0);
});
