import { expect, test } from "@playwright/test";
import type { FileOperationStatus } from "../src/fileBrowser";
import { sanitizeFilesMemory, withLastFolder } from "../src/panels/remote/files/filesMemory";
import { compareCollected, outcomeGroups } from "../src/panels/remote/many/compareFiles";
import { countOperation, readFolderSize } from "../src/panels/remote/many/folderSize";
import {
  emptyManyFilesForm,
  goesInParts,
  manyFilesOperation,
  manyFilesProblems,
  policyChoices,
  sendDestination,
  withAction,
  withPath,
  type ManyFilesForm,
} from "../src/panels/remote/many/manyFilesForm";
import { manyFilesWords } from "../src/panels/remote/many/manyFilesWords";
import { readSpeedLimit, speedLimitText } from "../src/panels/remote/transfers/transferChoice";
import type { LocalTransfer } from "../src/panels/remote/transfers/transferManager";
import {
  INTERRUPTED_AFTER_MS,
  missingCopyText,
  recordPercent,
  recordState,
  savedFileName,
  transferRows,
  transferStage,
  transferStages,
} from "../src/panels/remote/transfers/transferRows";
import type { JobTargetRecord } from "../src/types";
import type { FileTransferSessionRecord } from "../src/typesFileTransfer";

/* Rules of the transfers list, of the form "Files on many servers" and of its
   comparison, without a browser. */

const NOW = Date.UTC(2026, 11, 29, 12);
const bytes = (count: number) => `${count} B`;

test.describe("the list of transfers", () => {
  const record = (change: Partial<FileTransferSessionRecord>): FileTransferSessionRecord =>
    ({
      client_id: "edge-1",
      direction: "upload",
      handoff_available: false,
      observed_at: new Date(NOW - 1_000).toISOString(),
      path: "/srv/image.raw",
      progress_bytes: 50,
      session_id: "s-1",
      size_bytes: 200,
      status: "transferring",
      ...change,
    }) as FileTransferSessionRecord;
  const local = (change: Partial<LocalTransfer>): LocalTransfer =>
    ({
      clientId: "edge-1",
      clientIds: ["edge-1"],
      direction: "upload",
      fileName: "image.raw",
      finishedAt: null,
      id: "s-1",
      path: "/srv/image.raw",
      sizeBytes: 200,
      startedAt: NOW - 5_000,
      state: "running",
      ...change,
    }) as LocalTransfer;

  test("shows a transfer of this browser and its record as one", () => {
    const rows = transferRows(
      [local({ clientIds: ["edge-1", "edge-2"] })],
      [
        record({}),
        record({ client_id: "edge-2" }),
        record({ client_id: "edge-2", session_id: "s-2" }),
      ],
    );
    expect(rows.map((row) => [row.id, row.local !== null, row.record !== null])).toEqual([
      ["edge-1:s-1", true, true],
      ["edge-2:s-2", false, true],
    ]);
  });

  test("tells a transfer that moves from one whose browser was closed", () => {
    const silent = (ms: number) => record({ observed_at: new Date(NOW - ms).toISOString() });
    expect(recordState(silent(INTERRUPTED_AFTER_MS - 1), NOW)).toBe("moving");
    expect(recordState(silent(INTERRUPTED_AFTER_MS + 1), NOW)).toBe("interrupted");
    expect(recordState(record({ status: "aborted" }), NOW)).toBe("stopped");
    expect(recordState(record({ status: "completed" }), NOW)).toBe("uploaded");
    const fetched = { direction: "download", status: "completed" } as const;
    expect(recordState(record({ ...fetched, handoff_available: true }), NOW)).toBe("ready");
    expect(recordState(record(fetched), NOW)).toBe("gone");
    expect(missingCopyText(record({ ...fetched, handoff_available: true }))).toBeNull();
    expect(missingCopyText(record(fetched))).toContain("Download the file again");
    expect(recordPercent(record({}))).toBe(25);
    expect(recordPercent(record({ size_bytes: null }))).toBeNull();
  });

  test("puts a transfer where a person looks for it", () => {
    const stage = (own: LocalTransfer | null, known: FileTransferSessionRecord | null) =>
      transferStage(
        {
          ...transferRows(own ? [own] : [], known ? [known] : [])[0],
          record: known,
        },
        NOW,
      );
    expect(stage(local({}), null)).toBe("moving");
    expect(stage(local({ state: "failed" }), record({}))).toBe("broken");
    expect(stage(local({ state: "stopped" }), record({}))).toBe("broken");
    // The record is a little behind the browser that has just finished.
    expect(stage(local({ state: "done" }), record({}))).toBe("finished");
    expect(stage(null, record({}))).toBe("moving");
    expect(
      stage(null, record({ direction: "download", handoff_available: true, status: "completed" })),
    ).toBe("ready");
  });

  test("counts only the last attempt at a file as unfinished", () => {
    const ago = (minutes: number) =>
      new Date(NOW - minutes * 60_000).toISOString();
    const rows = transferRows(
      [local({ id: "mine", startedAt: NOW - 90 * 60_000, state: "stopped" })],
      [
        record({ observed_at: ago(60), session_id: "first" }),
        record({ observed_at: ago(50), session_id: "second" }),
        record({ observed_at: ago(40), session_id: "last", status: "completed" }),
        record({ client_id: "edge-2", observed_at: ago(60), session_id: "elsewhere" }),
        record({ observed_at: ago(60), path: "/srv/other.raw", session_id: "other" }),
        record({ observed_at: ago(30), path: "/srv/other.raw", session_id: "again" }),
      ],
    );
    const stages = transferStages(rows, NOW);
    expect(rows.map((row) => [row.sessionId, stages.get(row.id)])).toEqual([
      // It can still be continued here.
      ["mine", "broken"],
      ["first", "finished"],
      ["second", "finished"],
      ["last", "finished"],
      ["elsewhere", "broken"],
      ["other", "finished"],
      ["again", "broken"],
    ]);
  });

  test("gives files of several servers names that differ", () => {
    const [row] = transferRows([], [record({ session_id: "0123456789abcdef" })]);
    expect(savedFileName(row, "edge/1")).toBe("edge_1-01234567-image.raw");
  });
});

test("a speed limit is read and shown in megabits", () => {
  expect(readSpeedLimit("")).toEqual({ kbps: 0, problem: null });
  expect(readSpeedLimit(" 20 ")).toEqual({ kbps: 20_000, problem: null });
  expect(readSpeedLimit("0,5")).toEqual({ kbps: 500, problem: null });
  for (const wrong of ["0", "0.05", "1001", "fast", "-3"]) {
    expect(readSpeedLimit(wrong).problem).toContain("from 0.1 to 1,000");
  }
  expect(speedLimitText(20_000)).toBe("20 Mbps");
  expect(speedLimitText(0)).toBeNull();
});

test("what the browser remembers about files is checked before it is used", () => {
  expect(sanitizeFilesMemory("broken")).toEqual({ folders: {}, pinned: [], showHidden: false });
  expect(
    sanitizeFilesMemory({
      folders: { "edge-1": "/srv//www/", "edge-2": 5, "edge-3": "relative" },
      pinned: ["/etc", "/etc/", "relative", 7],
      showHidden: "yes",
    }),
  ).toEqual({
    folders: { "edge-1": "/srv/www", "edge-3": "/" },
    pinned: ["/etc"],
    showHidden: false,
  });
  const memory = sanitizeFilesMemory({ folders: { a: "/a", b: "/b" } });
  expect(Object.keys(withLastFolder(memory, "a", "/new").folders)).toEqual(["b", "a"]);
});

test.describe("the form for many servers", () => {
  const form = (change: Partial<ManyFilesForm>): ManyFilesForm => ({
    ...emptyManyFilesForm(change.action),
    ...change,
  });

  test("says what is missing before anything is asked", () => {
    expect(manyFilesProblems(form({}))).toHaveProperty("path");
    expect(manyFilesProblems(form({ path: "etc/motd" }))).toHaveProperty("path");
    expect(manyFilesProblems(form({ path: "/etc/motd" }))).toEqual({});
    expect(manyFilesProblems(form({ action: "send", path: "/etc/" }))).toHaveProperty("file");
    expect(
      manyFilesProblems(form({ action: "move", newPath: "/srv/www/old", path: "/srv/www" })),
    ).toHaveProperty("newPath");
    expect(manyFilesProblems(form({ action: "chown", path: "/srv" }))).toHaveProperty("owner");
    expect(manyFilesProblems(form({ action: "chown", owner: "root", path: "/srv" }))).toEqual({});
  });

  test("takes the root folder only for exactly this path", () => {
    const root = form({ action: "chmod", path: "/" });
    expect(manyFilesProblems(root).path).toContain("whole file system");
    const allowed = { ...root, rootAllowed: true };
    expect(manyFilesProblems(allowed)).toEqual({});
    expect(withPath(allowed, "/srv").rootAllowed).toBe(false);
    expect(manyFilesProblems(withPath(allowed, "/srv/.."))).toHaveProperty("path");
  });

  test("another action keeps what it can use, and nothing risky goes along", () => {
    const start = form({
      action: "delete",
      fileMode: 0o600,
      owner: "www-data",
      path: "/srv/old",
      recursive: true,
      rootAllowed: true,
      speedLimit: "20",
    });
    const next = withAction(start, "copy");
    expect(next).toMatchObject({
      action: "copy",
      fileMode: 0o600,
      overwrite: false,
      owner: "www-data",
      path: "/srv/old",
      recursive: false,
      rootAllowed: false,
      speedLimit: "20",
    });
    // Each action has its own answers, and finds them again.
    const replaced = withAction({ ...next, overwrite: true }, "delete");
    expect(replaced).toMatchObject({
      overwrite: false,
      recursive: true,
      rootAllowed: false,
    });
    expect(withAction(replaced, "copy")).toMatchObject({
      overwrite: true,
      recursive: false,
    });
    expect(withAction(replaced, "move").overwrite).toBe(false);
  });

  test("puts a file into a folder, and sends large or slowed ones in parts", () => {
    const small = new File(["x"], "motd");
    expect(sendDestination(form({ action: "send", file: small, path: "/etc/" }))).toBe("/etc/motd");
    expect(sendDestination(form({ action: "send", file: small, path: "/etc/motd.new" }))).toBe(
      "/etc/motd.new",
    );
    expect(goesInParts(form({ action: "send", file: small }))).toBe(false);
    expect(goesInParts(form({ action: "send", file: small, speedLimit: "10" }))).toBe(true);
    expect(
      goesInParts(
        form({ action: "send", file: { name: "big", size: 8 * 1024 * 1024 + 1 } as File }),
      ),
    ).toBe(true);
  });

  test("sends only what belongs to the action", async () => {
    expect(await manyFilesOperation(form({ path: "/etc//motd", newPath: "/x", recursive: true }))).toEqual({
      follow_symlinks: false,
      max_bytes: 16 * 1024 * 1024,
      path: "/etc/motd",
      type: "file_download",
    });
    expect(
      await manyFilesOperation(form({ action: "delete", overwrite: true, path: "/srv/old" })),
    ).toEqual({ path: "/srv/old", policy: "fail", recursive: false, type: "file_delete" });
    expect(
      await manyFilesOperation(form({ action: "chown", owner: " www-data ", path: "/srv" })),
    ).toEqual({
      group: null,
      owner: "www-data",
      ownership_policy: "fail",
      path: "/srv",
      policy: "fail",
      recursive: false,
      type: "file_chown",
    });
  });

  test("the question names what is lost", async () => {
    const words = manyFilesWords(
      await manyFilesOperation(form({ action: "delete", path: "/srv/old", recursive: true })),
      3,
      bytes,
    );
    expect(words.title).toBe("Delete old on 3 servers?");
    expect(words.confirmLabel).toBe("Delete old on 3 servers");
    expect(words.effects).toContain("This cannot be undone.");
    // Two answers of the agent that mean the same are offered once.
    expect(policyChoices(form({ action: "delete" }))!.options).toHaveLength(2);
    expect(policyChoices(form({ action: "fetch" }))).toBeNull();
  });
});

test("a folder is only asked for when its answer fits into one message", () => {
  expect(countOperation("/etc//nginx/", true)).toEqual({
    argv: [
      "/bin/sh",
      "-c",
      'find -L "$1" 2>/dev/null | head -n 400 | wc -lc',
      "count-files",
      "/etc/nginx",
    ],
    pty: false,
    type: "shell",
  });
  // What the agent would answer for a folder with so many files.
  const answer = (files: number, path: (index: number) => string) =>
    JSON.stringify({
      content_manifest_sha256_hex: "f".repeat(64),
      hierarchy_sha256_hex: "f".repeat(64),
      manifest_entries: Array.from({ length: files }, (_, index) => ({
        kind: "file",
        path: path(index),
        sha256_hex: "f".repeat(64),
        size_bytes: 16_777_216,
      })),
      path: "/srv/www",
      sha256_hex: "f".repeat(64),
      type: "file_download",
    });
  for (const name of [
    (index: number) => `${index}`,
    (index: number) => `assets/images/2026/photo-${index}.webp`,
    (index: number) => `${"long-".repeat(30)}${index}`,
  ]) {
    for (let files = 1; files <= 399; files += 7) {
      const paths = Array.from({ length: files }, (_, index) => `/srv/www/${name(index)}`);
      const length = "/srv/www".length + 1 + paths.join("\n").length + 1;
      const size = readFolderSize(`  ${files + 1}   ${length}\n`)!;
      expect(size.files).toBe(files);
      if (size.fits) {
        expect(answer(files, name).length).toBeLessThan(32 * 1024);
      } else {
        // It must not refuse what would clearly have arrived.
        expect(answer(files, name).length).toBeGreaterThan(24 * 1024);
      }
    }
  }
  expect(readFolderSize("400 9000\n")).toMatchObject({ fits: false, more: true });
  expect(readFolderSize("1 10\n")).toEqual({ files: 0, fits: true, more: false });
  expect(readFolderSize("sh: find: not found")).toBeNull();
});

test.describe("what the servers answered", () => {
  const answers = (statuses: Record<string, Partial<FileOperationStatus>>) =>
    new Map(
      Object.entries(statuses).map(([id, status]) => [
        id,
        { type: "file_download", ...status } as FileOperationStatus,
      ]),
    );
  const folder = (
    files: Record<string, string>,
    more: Partial<FileOperationStatus> = {},
  ): Partial<FileOperationStatus> => ({
    content_manifest_sha256_hex: JSON.stringify(files),
    file_count: Object.keys(files).length,
    manifest_entries: Object.entries(files).map(([path, hash]) => ({
      kind: "file",
      path,
      sha256_hex: hash,
      size_bytes: hash.length,
    })),
    // The archive holds times, so it differs although the files are the same.
    sha256_hex: crypto.randomUUID(),
    source_kind: "directory",
    ...more,
  });

  test("groups servers by the version of a file, the most common first", () => {
    const comparison = compareCollected(
      answers({
        a: { sha256_hex: "new", size_bytes: 4 },
        b: { sha256_hex: "old", size_bytes: 3 },
        c: { sha256_hex: "old", size_bytes: 3 },
        d: { sha256_hex: "old", size_bytes: 3, status: "skipped" },
      }),
    );
    expect(comparison).toEqual({
      kind: "versions",
      versions: [
        { clientIds: ["b", "c"], key: "file:old", sizeBytes: 3, what: "file" },
        { clientIds: ["a"], key: "file:new", sizeBytes: 4, what: "file" },
      ],
    });
    expect(compareCollected(answers({ a: { sha256_hex: "x" } }))).toEqual({ kind: "nothing" });
    // Without a hash nobody can say that two files are the same.
    expect(compareCollected(answers({ a: {}, b: {} })).kind).toBe("versions");
    // Where it is missing it is not the same either, and could be sent.
    const one = answers({ a: { sha256_hex: "x", size_bytes: 1 } });
    expect(compareCollected(one, ["b"])).toMatchObject({
      kind: "versions",
      versions: [{ clientIds: ["a"] }, { clientIds: ["b"], what: "missing" }],
    });
    expect(compareCollected(answers({}), ["a", "b"])).toEqual({ kind: "nothing" });
  });

  test("compares folders by what is in them, and names only what differs", () => {
    expect(
      compareCollected(answers({ a: folder({ "x.conf": "1" }), b: folder({ "x.conf": "1" }) })),
    ).toEqual({ files: 1, kind: "same" });
    const comparison = compareCollected(
      answers({
        a: folder({ "same.conf": "1", "x.conf": "1" }),
        b: folder({ "same.conf": "1", "x.conf": "22", "y.conf": "3" }),
      }),
    );
    expect(comparison).toMatchObject({
      kind: "paths",
      paths: [
        { path: "x.conf", versions: [{ clientIds: ["a"] }, { clientIds: ["b"] }] },
        { path: "y.conf", versions: [{ what: "missing" }, { what: "file" }] },
      ],
    });
    // A list that was cut short must not look like missing files.
    expect(
      compareCollected(
        answers({
          a: folder({ "x.conf": "1" }, { manifest_truncated: true }),
          b: folder({ "x.conf": "2" }),
        }),
      ).kind,
    ).toBe("unlisted");
  });

  test("puts failures first and leaves servers out that still work", () => {
    const target = (client_id: string, status: string, message: string | null = null) =>
      ({ client_id, message, status }) as JobTargetRecord;
    const groups = outcomeGroups(
      [
        target("a", "completed"),
        target("b", "completed"),
        target("c", "failed", "command failed: Permission denied (os error 13)"),
        target("f", "failed", "command failed: failed to stat /x: No such file or directory (os error 2)"),
        target("d", "running"),
        target("e", "completed"),
      ],
      answers({
        a: { type: "file_delete" },
        b: { type: "file_delete" },
        e: { reason: "missing", status: "skipped", type: "file_delete" },
      }),
    );
    expect(groups.map((group) => [group.label, group.clientIds])).toEqual([
      ["Failed", ["c"]],
      ["Failed", ["f"]],
      ["Left out", ["e"]],
      ["Deleted", ["a", "b"]],
    ]);
    expect(groups[0].reason).not.toContain("os error");
    expect(groups[1].reason).toBe("It is not there.");
  });
});
