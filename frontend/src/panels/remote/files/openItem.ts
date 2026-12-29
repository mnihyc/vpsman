import {
  FILE_BROWSER_TEXT_LIMIT_BYTES,
  type FileBrowserEntry,
} from "../../../fileBrowser";
import { base64ToBytes } from "../../../fileTransfer";
import { ServerJobError } from "../serverJob";
import { PlainError } from "../text";
import {
  readDetails,
  readLargeText,
  readSmallText,
  TEXT_IN_STATUS_BYTES,
} from "./fileActions";
import { knownFileError } from "./fileErrors";
import {
  readBytes,
  readText,
  runFileOperation,
  type FileJobs,
} from "./fileJobs";
import { linkDestination } from "./listing";
import { pathName } from "./paths";
import { decodeTextStrict, type ServerText } from "./textDocument";

/** What is found when somebody opens an entry of a folder. */
export type OpenedItem =
  | { kind: "folder"; path: string }
  | {
      entry: FileBrowserEntry;
      kind: "text";
      /** The link it was opened through. */
      link: string | null;
      text: ServerText;
    }
  /** Exists, but cannot be edited here. */
  | { entry: FileBrowserEntry; kind: "other"; reason: string };

const MAX_LINKS = 8;

/**
 * Opens a file or folder the way a person means it. A link is followed to
 * where it leads, because the agent does not save through links.
 */
export async function openItem(
  jobs: FileJobs,
  entry: FileBrowserEntry,
): Promise<OpenedItem> {
  const found = await followLinks(jobs, entry);
  if (found.is_dir) return { kind: "folder", path: entry.path };
  if (!found.is_file) {
    return {
      entry: found,
      kind: "other",
      reason: "This is a device or a socket, not a regular file.",
    };
  }
  if (found.size_bytes > FILE_BROWSER_TEXT_LIMIT_BYTES) {
    return {
      entry: found,
      kind: "other",
      reason: "It is too large to open here. Download it instead.",
    };
  }
  const text = await readTextFile(jobs, found);
  return text
    ? {
        entry: found,
        kind: "text",
        link: found.path === entry.path ? null : entry.path,
        text,
      }
    : {
        entry: found,
        kind: "other",
        reason: "This is not a text file. Download it instead.",
      };
}

export async function followLinks(
  jobs: FileJobs,
  entry: FileBrowserEntry,
): Promise<FileBrowserEntry> {
  let current = entry;
  for (let step = 0; current.is_symlink && step < MAX_LINKS; step += 1) {
    const path = linkDestination(current);
    if (!path) break;
    try {
      current = await readEntry(jobs, path);
    } catch (error) {
      if (
        error instanceof ServerJobError &&
        /os error 2\)/.test(error.detail ?? "")
      ) {
        throw new PlainError(
          `This link points to ${path}, which does not exist.`,
        );
      }
      throw error;
    }
  }
  if (current.is_symlink) {
    throw new PlainError("This link leads from link to link without an end.");
  }
  return current;
}

/** Details of one path, for one that is not in a list that was read. */
export async function readEntry(
  jobs: FileJobs,
  path: string,
): Promise<FileBrowserEntry> {
  const status = await runFileOperation(jobs, readDetails(path));
  if (!status?.metadata) {
    throw new PlainError("The server answered without details of the file.");
  }
  return { ...status.metadata, name: pathName(path), path };
}

/** Null when it is not text. */
export async function readTextFile(
  jobs: FileJobs,
  { mode, path, size_bytes: size }: FileBrowserEntry,
): Promise<ServerText | null> {
  const document = (bytes: Uint8Array, sha256Hex: string, now = mode) => {
    const text = decodeTextStrict(bytes);
    // Programs and images can happen to be valid text up to a zero byte.
    return text === null || text.includes("\0")
      ? null
      : { mode: now, path, sha256Hex, text };
  };
  if (size > TEXT_IN_STATUS_BYTES) {
    const { bytes, sha256Hex } = await readBytes(jobs, readLargeText(path));
    return document(bytes, sha256Hex);
  }
  try {
    const status = await readText(jobs, readSmallText(path));
    return document(
      base64ToBytes(status.content_base64),
      status.sha256_hex,
      status.metadata.mode,
    );
  } catch (error) {
    if (
      error instanceof ServerJobError &&
      /not valid utf-8|not utf-8/i.test(error.detail ?? "") &&
      knownFileError(error.detail ?? "")
    ) {
      return null;
    }
    throw error;
  }
}
