import {
  FILE_BROWSER_ARCHIVE_LIMIT_BYTES,
  FILE_BROWSER_TEXT_LIMIT_BYTES,
  type FileBrowserEntry,
  type FileOperationStatus,
} from "../../../fileBrowser";
import {
  bytesToBase64,
  parseFileMode,
  readFilePushPayload,
  sha256Hex,
} from "../../../fileTransfer";
import type {
  FileActionPolicy,
  FileExistingPolicy,
  FileOwnershipPolicy,
  JobOperation,
} from "../../../types";
import { PlainError } from "../text";
import { isWithin, joinPath, normalizePath, pathName } from "./paths";

/**
 * Every operation the Files tool sends to one server. Nothing is ever
 * replaced silently: creating, moving and copying refuse a taken name, and a
 * save names the version it replaces.
 */

export type FileOperation = Extract<
  JobOperation,
  { type: `file_${string}`; path: string }
>;

export const NEW_FILE_MODE = 0o644;
export const NEW_FOLDER_MODE = 0o755;

/**
 * Text up to this size comes back in one status message, which the control
 * plane limits to 32 KiB. Base64 adds a third: 20 KiB become 27 KiB.
 */
export const TEXT_IN_STATUS_BYTES = 20 * 1024;

export function listFolder(
  path: string,
  page: { limit: number; offset: number },
  showHidden: boolean,
): FileOperation {
  return {
    type: "file_list_dir",
    path: normalizePath(path),
    offset: page.offset,
    limit: page.limit,
    show_hidden: showHidden,
  };
}

export function readDetails(path: string): FileOperation {
  return { type: "file_stat", path: normalizePath(path) };
}

/** Reads a small text file straight from the job's status. */
export function readSmallText(path: string): FileOperation {
  return {
    type: "file_read_text",
    path: normalizePath(path),
    max_bytes: FILE_BROWSER_TEXT_LIMIT_BYTES,
    follow_symlinks: false,
  };
}

/** Reads a larger text file through the checked download. */
export function readLargeText(path: string): FileOperation {
  return {
    type: "file_download",
    path: normalizePath(path),
    max_bytes: FILE_BROWSER_TEXT_LIMIT_BYTES,
    follow_symlinks: false,
  };
}

/** A link cannot be downloaded itself, so what it points to is sent. */
export function downloadFile(path: string, isLink: boolean): FileOperation {
  return {
    type: "file_download",
    path: normalizePath(path),
    max_bytes: FILE_BROWSER_ARCHIVE_LIMIT_BYTES,
    follow_symlinks: isLink,
  };
}

/** A folder comes as one tar archive. Links inside it stay links. */
export function downloadFolder(path: string): FileOperation {
  return {
    type: "file_archive_tar",
    path: normalizePath(path),
    max_bytes: FILE_BROWSER_ARCHIVE_LIMIT_BYTES,
    follow_symlinks: false,
  };
}

export function saveText(request: {
  content: string;
  expectedSha256Hex: string;
  mode: number;
  path: string;
}): Promise<JobOperation> {
  return writeText({ ...request, create: false, policy: "fail" });
}

export function createFile(request: {
  content: string;
  mode: number;
  path: string;
  /** What a server does that has such a file already. */
  policy: FileActionPolicy;
}): Promise<JobOperation> {
  return writeText({ ...request, create: true });
}

async function writeText({
  content,
  create,
  expectedSha256Hex,
  mode,
  path,
  policy,
}: {
  content: string;
  create: boolean;
  /** Names the version on the server that may be replaced. */
  expectedSha256Hex?: string;
  mode: number;
  path: string;
  policy: FileActionPolicy;
}): Promise<JobOperation> {
  const bytes = new TextEncoder().encode(content);
  if (bytes.byteLength > FILE_BROWSER_TEXT_LIMIT_BYTES) {
    throw new PlainError("A text can be at most 1 MiB long. Upload it instead.");
  }
  return {
    type: "file_write_text",
    path: normalizePath(path),
    mode,
    size_bytes: bytes.byteLength,
    sha256_hex: await sha256Hex(bytes),
    content_base64: bytesToBase64(bytes),
    ...(expectedSha256Hex ? { expected_sha256_hex: expectedSha256Hex } : {}),
    ...(create ? { create: true } : {}),
    policy,
  };
}

export function createFolder(request: {
  mode: number;
  path: string;
  withParents: boolean;
}): FileOperation {
  return {
    type: "file_mkdir",
    path: normalizePath(request.path),
    mode: request.mode,
    recursive: request.withParents,
    policy: "fail",
  };
}

export function moveTo(path: string, newPath: string): FileOperation {
  return {
    type: "file_rename",
    path: normalizePath(path),
    new_path: normalizePath(newPath),
    overwrite: false,
    policy: "fail",
  };
}

export function copyTo(
  path: string,
  newPath: string,
  followLinks: boolean,
): FileOperation {
  return {
    type: "file_copy",
    path: normalizePath(path),
    new_path: normalizePath(newPath),
    recursive: true,
    follow_symlinks: followLinks,
    overwrite: false,
    policy: "fail",
  };
}

export function deleteItem(path: string, withContents: boolean): FileOperation {
  return {
    type: "file_delete",
    path: normalizePath(path),
    recursive: withContents,
    policy: "fail",
  };
}

/** A link has no permissions of its own, so the change goes to its target. */
export function changePermissions(request: {
  isLink: boolean;
  mode: number;
  path: string;
  recursive: boolean;
}): FileOperation {
  return {
    type: "file_chmod",
    path: normalizePath(request.path),
    mode: request.mode,
    recursive: request.recursive,
    follow_symlinks: request.isLink,
    policy: "fail",
  };
}

export function changeOwner(request: {
  group: string;
  owner: string;
  path: string;
  recursive: boolean;
}): FileOperation {
  return {
    type: "file_chown",
    path: normalizePath(request.path),
    owner: request.owner.trim() || null,
    group: request.group.trim() || null,
    recursive: request.recursive,
    ownership_policy: "fail",
    policy: "fail",
  };
}

export type UploadOptions = {
  existingPolicy: FileExistingPolicy;
  group: string;
  mode: number;
  owner: string;
  ownershipPolicy: FileOwnershipPolicy;
};

/** Sends a file of up to 8 MiB in one job. */
export async function uploadFile(
  file: File,
  path: string,
  options: UploadOptions,
): Promise<JobOperation> {
  const { chunks, dataBase64, sha256Hex: hash, sizeBytes } =
    await readFilePushPayload(file);
  const owner = options.owner.trim();
  const group = options.group.trim();
  const common = {
    path: normalizePath(path),
    mode: options.mode,
    size_bytes: sizeBytes,
    sha256_hex: hash,
    existing_policy: options.existingPolicy,
    ...(owner ? { owner } : {}),
    ...(group ? { group } : {}),
    ownership_policy: options.ownershipPolicy,
  };
  return chunks
    ? { type: "file_push_chunked", ...common, chunks }
    : { type: "file_push", ...common, data_base64: dataBase64 };
}

/* Words ------------------------------------------------------------------- */

/** What the finished operation did, for the toast: "Deleted nginx.conf". */
export function fileResultText(
  operation: JobOperation,
  status: FileOperationStatus | null,
): string {
  const name = "path" in operation ? pathName(operation.path) : "";
  if (status?.status === "skipped") {
    return `${name}: ${skipReasonText(status.reason)}`;
  }
  if (status?.status === "unchanged") return `${name} was already up to date`;
  switch (operation.type) {
    case "file_write_text":
      return operation.create ? `Created ${name}` : `Saved ${name}`;
    case "file_mkdir":
      return `Created folder ${name}`;
    case "file_rename":
      return pathName(operation.new_path) === name
        ? `Moved ${name} to ${operation.new_path}`
        : `Renamed ${name} to ${pathName(operation.new_path)}`;
    case "file_delete":
      return `Deleted ${name}`;
    case "file_chmod":
      return `Changed permissions of ${name}`;
    case "file_chown":
      return `Changed owner of ${name}`;
    case "file_copy":
      return `Copied ${name} to ${operation.new_path}`;
    case "file_push":
    case "file_push_chunked":
      return `Uploaded ${name}`;
    default:
      return name;
  }
}

function skipReasonText(reason: string | null | undefined): string {
  switch (reason) {
    case "destination_exists":
      return "already exists, left as it was";
    case "missing":
      return "not there, nothing to do";
    case "stale":
    case "verification_failed":
      return "changed on the server meanwhile, not written";
    case "missing_owner_or_group":
      return "this user or group does not exist on the server";
    default:
      return "left as it was";
  }
}

/** The agent reports success for these, but the file was not written. */
export function wasSkipped(status: FileOperationStatus | null): boolean {
  return status?.status === "skipped";
}

/* Permissions ------------------------------------------------------------- */

/** "0644". Bits above 0777 are neither reported nor accepted by the agent. */
export function formatMode(mode: number): string {
  return `0${(mode & 0o777).toString(8).padStart(3, "0")}`;
}

/** As chown takes it: "user", "user:group" or ":group". Empty for neither. */
export function ownerSummary(user: string, group: string): string {
  return group.trim() ? `${user.trim()}:${group.trim()}` : user.trim();
}

/** Accept the API's user:group shorthand only with no separate group. */
export function ownerProblem(user: string, group: string): string | null {
  const name = user.trim();
  const names = name ? name.split(":") : [];
  if (names.length > 2 || (names.length > 1 && group.trim()))
    return "Enter the group either after the colon or in Group.";
  if (group.trim()) names.push(group);
  const invalid = names.some((value) => !value.trim() ||
    /[/:\p{Cc}]/u.test(value.trim()) || new TextEncoder().encode(value.trim()).length > 128);
  return invalid
    ? "Use a name or number of up to 128 bytes for each user and group, without slashes or control characters."
    : null;
}

/** The octal field as a number, or why it is not one. */
export function readMode(
  value: string,
): { mode: number; problem: null } | { mode: null; problem: string } {
  try {
    return { mode: parseFileMode(value), problem: null };
  } catch {
    return {
      mode: null,
      problem: "Enter three octal digits, for example 644.",
    };
  }
}

export type PermissionClass = "group" | "others" | "owner";
export type PermissionRight = "execute" | "read" | "write";

const CLASS_SHIFT: Record<PermissionClass, number> = {
  group: 3,
  others: 0,
  owner: 6,
};
const RIGHT_BIT: Record<PermissionRight, number> = {
  execute: 1,
  read: 4,
  write: 2,
};

export function hasPermission(
  mode: number,
  who: PermissionClass,
  right: PermissionRight,
): boolean {
  return (mode & (RIGHT_BIT[right] << CLASS_SHIFT[who])) !== 0;
}

export function withPermission(
  mode: number,
  who: PermissionClass,
  right: PermissionRight,
  allowed: boolean,
): number {
  const bit = RIGHT_BIT[right] << CLASS_SHIFT[who];
  return allowed ? mode | bit : mode & ~bit;
}

/** "rw-r--r--", the way `ls` writes it. */
export function modeText(mode: number): string {
  return (["owner", "group", "others"] as const)
    .map(
      (who) =>
        (hasPermission(mode, who, "read") ? "r" : "-") +
        (hasPermission(mode, who, "write") ? "w" : "-") +
        (hasPermission(mode, who, "execute") ? "x" : "-"),
    )
    .join("");
}

/* Copy, cut and paste ----------------------------------------------------- */

export type FileClipboard = {
  intent: "copy" | "move";
  items: readonly FileBrowserEntry[];
};

export type PastePlan = {
  /** One operation per item, in the order they were selected. */
  operations: FileOperation[];
  /** Items that cannot go there, with the reason. */
  refused: Array<{ name: string; reason: string }>;
};

/** What pasting into a folder does, item by item. */
export function pastePlan(clipboard: FileClipboard, folder: string): PastePlan {
  const operations: FileOperation[] = [];
  const refused: PastePlan["refused"] = [];
  for (const item of clipboard.items) {
    const destination = joinPath(folder, pathName(item.path));
    if (isWithin(folder, item.path) && item.is_dir) {
      refused.push({
        name: item.name,
        reason: "a folder cannot be placed inside itself",
      });
    } else if (destination === item.path) {
      refused.push({ name: item.name, reason: "it is already here" });
    } else {
      operations.push(
        clipboard.intent === "copy"
          ? copyTo(item.path, destination, item.is_symlink)
          : moveTo(item.path, destination),
      );
    }
  }
  return { operations, refused };
}
