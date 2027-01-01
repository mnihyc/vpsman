import { expect, test } from "@playwright/test";
import type { FileBrowserEntry, FileListStatus } from "../src/fileBrowser";
import { bytesToBase64, sha256Hex } from "../src/fileTransfer";
import {
  copyTo,
  createFile,
  fileResultText,
  formatMode,
  modeText,
  pastePlan,
  readMode,
  saveText,
  TEXT_IN_STATUS_BYTES,
  withPermission,
} from "../src/panels/remote/files/fileActions";
import {
  fileErrorText,
  isChangedOnServer,
} from "../src/panels/remote/files/fileErrors";
import { diffLines } from "../src/panels/remote/files/lineDiff";
import {
  addPage,
  followingPages,
  hasMoreEntries,
  linkDestination,
  LISTING_PAGE,
  listingNote,
  listingSummary,
  startListing,
  withEntry,
  withoutEntry,
} from "../src/panels/remote/files/listing";
import {
  breadcrumbs,
  destinationProblem,
  isWithin,
  joinPath,
  nameProblem,
  normalizePath,
  parentPath,
  pathOr,
  pathProblem,
} from "../src/panels/remote/files/paths";
import {
  acceptServerVersion,
  decodeText,
  decodeTextStrict,
  isEdited,
  lineBreakOf,
  openDocument,
  savedDocument,
  takeServerVersion,
  withConflict,
} from "../src/panels/remote/files/textDocument";

/** The control plane refuses larger status messages (server-core STATUS_OUTPUT_MAX_BYTES). */
const STATUS_LIMIT_BYTES = 32 * 1024;

function entry(path: string, isDir = false): FileBrowserEntry {
  return {
    file_type: isDir ? "directory" : "file",
    gid: 0,
    is_dir: isDir,
    is_file: !isDir,
    is_symlink: false,
    mode: isDir ? 0o755 : 0o644,
    mtime_unix: 1_734_000_000,
    name: path.slice(path.lastIndexOf("/") + 1),
    path,
    size_bytes: 123_456,
    symlink_target: null,
    uid: 0,
  };
}

/** Answers a page request the way the agent does. */
function page(
  folder: string,
  all: FileBrowserEntry[],
  request: { limit: number; offset: number },
): FileListStatus {
  const entries = all.slice(request.offset, request.offset + request.limit);
  return {
    entries,
    limit: request.limit,
    metadata: entry(folder, true),
    offset: request.offset,
    path: folder,
    scan_cap_entries: 10_000,
    scanned_entries: all.length,
    total_entries: all.length,
    truncated: request.offset + entries.length < all.length,
    truncated_by_scan_cap: false,
    type: "file_list_dir",
    visible_entries_scanned: all.length,
  };
}

test.describe("paths", () => {
  test("bring every path into the form the agent accepts", () => {
    expect(normalizePath("  //etc///nginx/ ")).toBe("/etc/nginx");
    expect(parentPath("/etc/nginx")).toBe("/etc");
    expect(parentPath("/etc")).toBe("/");
    expect(joinPath("/", "etc")).toBe("/etc");
    expect(joinPath("/etc/", "/nginx")).toBe("/etc/nginx");
    expect(breadcrumbs("/var/log")).toEqual([
      { label: "/", path: "/" },
      { label: "var", path: "/var" },
      { label: "log", path: "/var/log" },
    ]);
    expect(pathOr("relative", "/srv")).toBe("/srv");
  });

  test("say why a path or a name cannot be used", () => {
    expect(pathProblem("etc/nginx")).toContain("slash");
    expect(pathProblem("/etc/../root")).toContain("..");
    expect(pathProblem("/etc/nginx")).toBeNull();
    expect(nameProblem("a/b")).toContain("slash");
    expect(nameProblem("ä".repeat(128))).toContain("255");
    expect(nameProblem("nginx.conf")).toBeNull();
  });

  test("never place a folder inside itself", () => {
    expect(isWithin("/srv/app/data", "/srv/app")).toBe(true);
    expect(isWithin("/srv/application", "/srv/app")).toBe(false);
    expect(destinationProblem("/srv/app", "/srv/app/old")).toContain("itself");
    expect(destinationProblem("/srv/app", "/srv/app")).toContain("already");
    expect(destinationProblem("/srv/app", "/srv/old")).toBeNull();
  });
});

test.describe("folder listing", () => {
  test("reads a large folder in pages that the control plane accepts", () => {
    const files = Array.from({ length: 640 }, (_, index) =>
      entry(`/var/lib/data/${String(index).padStart(4, "0")}-${"x".repeat(40)}`),
    );
    const first = page("/var/lib/data", files, {
      limit: LISTING_PAGE,
      offset: 0,
    });
    let listing = startListing(first);
    expect(listing.entries).toHaveLength(LISTING_PAGE);
    expect(hasMoreEntries(listing)).toBe(true);

    // The first step completes 300 entries, in whatever order pages arrive.
    const step = followingPages(listing);
    for (const request of [...step].reverse()) {
      const answer = page("/var/lib/data", files, request);
      expect(JSON.stringify(answer).length).toBeLessThan(STATUS_LIMIT_BYTES);
      listing = addPage(listing, answer);
    }
    expect(listing.entries.map((item) => item.path)).toEqual(
      files.slice(0, 300).map((item) => item.path),
    );
    expect(listingNote(listing)).toBe("Showing 300 of 640");

    while (hasMoreEntries(listing)) {
      for (const request of followingPages(listing)) {
        listing = addPage(listing, page("/var/lib/data", files, request));
      }
    }
    expect(listing.entries).toHaveLength(640);
    expect(listingNote(listing)).toBeNull();
  });

  test("asks for fewer entries when their names are very long", () => {
    const files = Array.from({ length: 400 }, (_, index) =>
      entry(`/data/${String(index).padStart(3, "0")}${"n".repeat(240)}`),
    );
    // Even 25 such entries come close to the limit, so look at the next pages.
    const listing = startListing(page("/data", files, { limit: 25, offset: 0 }));
    for (const request of followingPages(listing)) {
      expect(request.limit).toBeLessThan(LISTING_PAGE);
      expect(
        JSON.stringify(page("/data", files, request)).length,
      ).toBeLessThan(STATUS_LIMIT_BYTES);
    }
  });

  test("says so when the agent stopped at its own limit", () => {
    const listing = startListing({
      ...page("/huge", [entry("/huge/a")], { limit: 75, offset: 0 }),
      scan_cap_entries: 10_000,
      total_entries: null,
      truncated: true,
      truncated_by_scan_cap: true,
      visible_entries_scanned: 10_000,
    });
    expect(listing.total).toBe(10_000);
    expect(listingNote(listing)).toBe("More than 10,000 entries, showing 1 of them");
  });

  test("sums up a folder only when all of it is known", () => {
    const summary = (all: FileBrowserEntry[], limit = 75) =>
      listingSummary(
        startListing(page("/srv", all, { limit, offset: 0 })),
        (size) => `${size} B`,
      );
    const link = {
      ...entry("/srv/current"),
      is_file: false,
      is_symlink: true,
      size_bytes: 7,
    };
    expect(summary([entry("/srv/app", true), entry("/srv/a"), link])).toBe(
      "1 folder, 2 files, 123456 B",
    );
    expect(summary([entry("/srv/app", true)])).toBe("1 folder");
    expect(summary([])).toBeNull();
    // The list says how many of them it shows; a sum would be wrong.
    expect(summary([entry("/srv/a"), entry("/srv/b")], 1)).toBeNull();
  });

  test("shows created and deleted entries without reading the folder again", () => {
    const files = [entry("/srv/app", true), entry("/srv/b"), entry("/srv/d")];
    let listing = startListing(page("/srv", files, { limit: 75, offset: 0 }));
    listing = withEntry(listing, entry("/srv/c"));
    expect(listing.entries.map((item) => item.name)).toEqual(["app", "b", "c", "d"]);
    expect(hasMoreEntries(listing)).toBe(false);
    listing = withoutEntry(listing, "/srv/b");
    expect(listing.entries.map((item) => item.name)).toEqual(["app", "c", "d"]);
    // Another folder's entry does not belong here.
    expect(withEntry(listing, entry("/etc/x"))).toBe(listing);
  });

  test("skips nothing when entries disappear between two pages", () => {
    const files = Array.from({ length: 100 }, (_, index) =>
      entry(`/srv/${String(index).padStart(3, "0")}`),
    );
    let listing = startListing(page("/srv", files, { limit: 75, offset: 0 }));
    listing = withoutEntry(listing, "/srv/000");
    const left = files.slice(1);
    for (const request of followingPages(listing)) {
      listing = addPage(listing, page("/srv", left, request));
    }
    expect(listing.entries.map((item) => item.path)).toEqual(
      left.map((item) => item.path),
    );
  });

  test("works out where a link leads", () => {
    const link = (path: string, target: string | null) => ({
      ...entry(path),
      is_file: false,
      is_symlink: true,
      symlink_target: target,
    });
    expect(linkDestination(link("/etc/nginx/on/site", "../avail/site"))).toBe(
      "/etc/nginx/avail/site",
    );
    expect(linkDestination(link("/bin", "usr/bin"))).toBe("/usr/bin");
    expect(linkDestination(link("/var/run", "/run"))).toBe("/run");
    expect(linkDestination(link("/x", null))).toBeNull();
  });
});

test.describe("text files", () => {
  const server = {
    mode: 0o644,
    path: "/etc/motd",
    sha256Hex: "a".repeat(64),
    text: "one\ntwo\n",
  };

  test("names the version it replaces when saving", async () => {
    const operation = await saveText({
      content: "one\nthree\n",
      expectedSha256Hex: server.sha256Hex,
      mode: server.mode,
      path: server.path,
    });
    expect(operation).toEqual({
      content_base64: bytesToBase64(new TextEncoder().encode("one\nthree\n")),
      expected_sha256_hex: server.sha256Hex,
      mode: 0o644,
      path: "/etc/motd",
      policy: "fail",
      sha256_hex: await sha256Hex(new TextEncoder().encode("one\nthree\n")),
      size_bytes: 10,
      type: "file_write_text",
    });
  });

  test("creates a file only when the name is free", async () => {
    const operation = await createFile({
      policy: "fail",
      content: "",
      mode: 0o600,
      path: "/etc/new",
    });
    expect(operation).toMatchObject({ create: true, mode: 0o600, size_bytes: 0 });
    expect(operation).not.toHaveProperty("expected_sha256_hex");
  });

  test("keeps what was typed while a save was running", async () => {
    const sent = await saveText({
      content: "first",
      expectedSha256Hex: server.sha256Hex,
      mode: 0o644,
      path: server.path,
    });
    if (sent.type !== "file_write_text") throw new Error("wrong operation");
    const typing = { ...openDocument(server), text: "first and more" };
    const saved = savedDocument(typing, sent, {
      path: server.path,
      sha256_hex: "b".repeat(64),
      type: "file_write_text",
    });
    expect(saved.savedText).toBe("first");
    expect(saved.text).toBe("first and more");
    expect(saved.sha256Hex).toBe("b".repeat(64));
    expect(isEdited(saved)).toBe(true);
  });

  test("replaces a changed file only after its new version was shown", () => {
    const changed = { ...server, sha256Hex: "c".repeat(64), text: "one\nother\n" };
    const document = { ...openDocument(server), text: "mine\n" };
    expect(isChangedOnServer("command failed: file changed since it was opened")).toBe(true);
    const conflict = withConflict(document, changed);
    // Until then the save still names the old version, which is refused.
    expect(conflict.sha256Hex).toBe(server.sha256Hex);

    const accepted = acceptServerVersion(conflict);
    expect(accepted.text).toBe("mine\n");
    expect(accepted.sha256Hex).toBe(changed.sha256Hex);
    expect(accepted.conflict).toBeNull();

    const given = takeServerVersion(conflict);
    expect(given.text).toBe(changed.text);
    expect(isEdited(given)).toBe(false);
  });

  test("changes nothing in a file that was not edited", () => {
    const bytes = new TextEncoder().encode("\uFEFFkey = 1\r\n");
    expect(new TextEncoder().encode(decodeText(bytes))).toEqual(bytes);
    expect(lineBreakOf("a\r\nb\r\n")).toBe("\r\n");
    expect(lineBreakOf("a\r\nb\n")).toBe("\n");
    expect(lineBreakOf("a\nb\n")).toBe("\n");
    expect(decodeTextStrict(new Uint8Array([0xff, 0xfe, 0x00]))).toBeNull();
  });

  test("small texts fit into one status message", () => {
    const encoded = Math.ceil(TEXT_IN_STATUS_BYTES / 3) * 4;
    expect(encoded + 1_024).toBeLessThan(STATUS_LIMIT_BYTES);
  });
});

test.describe("what a save changes", () => {
  test("shows whole changed lines with their context", () => {
    const before = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].join("\n");
    const after = ["a", "b", "c", "D", "e", "f", "g", "h", "i", "j"].join("\n");
    const diff = diffLines(before, after);
    expect(diff).toMatchObject({ added: 1, finalLineBreak: null, removed: 1 });
    expect(diff.hunks).toHaveLength(1);
    expect(diff.hunks[0].map((line) => `${line.kind[0]}${line.text}`)).toEqual([
      "sa", "sb", "sc", "rd", "aD", "se", "sf", "sg",
    ]);
  });

  test("separates changes that are far apart", () => {
    const lines = Array.from({ length: 40 }, (_, index) => `line ${index}`);
    const edited = [...lines];
    edited[2] = "changed";
    edited.splice(30, 1);
    const diff = diffLines(`${lines.join("\n")}\n`, `${edited.join("\n")}\n`);
    expect(diff.hunks).toHaveLength(2);
    expect(diff.added).toBe(1);
    expect(diff.removed).toBe(2);
    const removed = diff.hunks[1].find((line) => line.kind === "removed");
    expect(removed).toMatchObject({ before: 31, text: "line 30" });
  });

  test("mentions a changed end of the file", () => {
    expect(diffLines("a\n", "a")).toMatchObject({
      added: 0,
      finalLineBreak: "removed",
      removed: 0,
    });
    expect(diffLines("", "a\n").added).toBe(1);
  });

  test("stays correct for two texts with nothing in common", () => {
    const before = Array.from({ length: 1_500 }, (_, i) => `old ${i}`).join("\n");
    const after = Array.from({ length: 1_500 }, (_, i) => `new ${i}`).join("\n");
    const diff = diffLines(before, after);
    expect(diff.added).toBe(1_500);
    expect(diff.removed).toBe(1_500);
  });

  test("rebuilds the new text from what it shows", () => {
    // A small deterministic generator, so that a failure can be repeated.
    let seed = 7;
    const random = (max: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % max;
    };
    for (let round = 0; round < 60; round += 1) {
      const before = Array.from({ length: random(30) }, () => `l${random(6)}`);
      const after = before
        .filter(() => random(5) !== 0)
        .flatMap((line) => (random(6) === 0 ? [line, `n${random(4)}`] : [line]));
      const diff = diffLines(before.join("\n"), after.join("\n"));
      let rebuilt = [...before];
      let shift = 0;
      for (const line of diff.hunks.flat()) {
        if (line.kind === "removed") {
          rebuilt.splice((line.before ?? 0) - 1 + shift, 1);
          shift -= 1;
        } else if (line.kind === "added") {
          rebuilt.splice((line.after ?? 0) - 1, 0, line.text);
          shift += 1;
        }
      }
      expect(rebuilt).toEqual(after);
    }
  });
});

test.describe("file actions", () => {
  test("pastes item by item and explains what cannot go there", () => {
    const folder = entry("/srv/app", true);
    const file = entry("/etc/hosts");
    const link = {
      ...entry("/etc/localtime"),
      is_file: false,
      is_symlink: true,
      symlink_target: "/usr/share/zoneinfo/UTC",
    };
    const plan = pastePlan(
      { intent: "copy", items: [folder, file, link] },
      "/srv/app/backup",
    );
    expect(plan.refused).toEqual([
      { name: "app", reason: "a folder cannot be placed inside itself" },
    ]);
    // A link cannot be copied as a link, so its target is copied.
    expect(plan.operations).toEqual([
      copyTo("/etc/hosts", "/srv/app/backup/hosts", false),
      copyTo("/etc/localtime", "/srv/app/backup/localtime", true),
    ]);
    expect(
      pastePlan({ intent: "move", items: [file] }, "/etc").refused[0].reason,
    ).toBe("it is already here");
  });

  test("never replaces an existing file when moving or copying", () => {
    expect(copyTo("/a", "/b", false)).toEqual({
      follow_symlinks: false,
      new_path: "/b",
      overwrite: false,
      path: "/a",
      policy: "fail",
      recursive: true,
      type: "file_copy",
    });
  });

  test("tells a skipped file apart from a written one", () => {
    const upload = {
      data_base64: "",
      mode: 0o644,
      path: "/srv/a.txt",
      sha256_hex: "",
      size_bytes: 0,
      type: "file_push",
    } as const;
    expect(
      fileResultText(upload, {
        path: "/srv/a.txt",
        reason: "destination_exists",
        status: "skipped",
        type: "file_push",
      }),
    ).toBe("a.txt: already exists, left as it was");
    expect(
      fileResultText(upload, { path: "/srv/a.txt", status: "created", type: "file_push" }),
    ).toBe("Uploaded a.txt");
  });

  test("reads and writes permissions", () => {
    expect(formatMode(0o755)).toBe("0755");
    expect(modeText(0o754)).toBe("rwxr-xr--");
    expect(withPermission(0o644, "group", "write", true)).toBe(0o664);
    expect(withPermission(0o644, "others", "read", false)).toBe(0o640);
    expect(readMode("644")).toEqual({ mode: 0o644, problem: null });
    expect(readMode("999").problem).toContain("octal");
    expect(readMode("4755").problem).toContain("octal");
  });

  test("explains failures by their cause", () => {
    const cases: Array<[string, string]> = [
      [
        "command failed: failed to read file /etc/shadow: Permission denied (os error 13)",
        "not allowed",
      ],
      [
        "command failed: failed to remove directory /srv: Directory not empty (os error 39)",
        "not empty",
      ],
      ["command failed: file is not valid UTF-8 text", "not a text file"],
      ["command failed: copy destination already exists", "already exists"],
      [
        "command failed: failed to write: No space left on device (os error 28)",
        "no space",
      ],
      ["command failed: something new", "Something new."],
    ];
    for (const [message, text] of cases) {
      expect(fileErrorText(message)).toContain(text);
    }
  });
});
