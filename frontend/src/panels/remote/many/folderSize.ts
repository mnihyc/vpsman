import type { JobOperation } from "../../../types";
import { normalizePath } from "../files/paths";

/**
 * A server answers for a whole folder in one message that names every file
 * with its hash. The control plane refuses a message above 32 KiB, and until
 * the gateway gives up a day later, nothing else from that server arrives.
 * So the files are counted before a folder is asked for.
 */
const ANSWER_LIMIT_BYTES = 30_000;
/** Everything in the answer that is not the list. */
const ANSWER_FRAME_BYTES = 1_500;
/** One file in the list without its path: kind, size, hash and JSON signs. */
const ENTRY_BYTES = 128;
/** Enough to know that it is too much, even in a folder with millions. */
const COUNT_AT_MOST = 400;

/** Prints how many entries there are, and how long their paths are together. */
export function countOperation(
  path: string,
  followLinks: boolean,
): JobOperation {
  const find = followLinks ? "find -L" : "find";
  return {
    type: "shell",
    argv: [
      "/bin/sh",
      "-c",
      `${find} "$1" 2>/dev/null | head -n ${COUNT_AT_MOST} | wc -lc`,
      "count-files",
      normalizePath(path),
    ],
    pty: false,
  };
}

export type FolderSize = {
  /** The answer for all of it fits into one message. */
  fits: boolean;
  /** What is inside, or 0 for a single file and for nothing at all. */
  files: number;
  /** Counting stopped, there are more. */
  more: boolean;
};

/** Null when the server did not print what it was asked for. */
export function readFolderSize(printed: string): FolderSize | null {
  const match = /^\s*(\d+)\s+(\d+)\s*$/.exec(printed);
  if (!match) return null;
  const [entries, pathBytes] = [Number(match[1]), Number(match[2])];
  return {
    // The first line is the folder itself.
    files: Math.max(0, entries - 1),
    fits:
      ANSWER_FRAME_BYTES + entries * ENTRY_BYTES + pathBytes <=
      ANSWER_LIMIT_BYTES,
    more: entries >= COUNT_AT_MOST,
  };
}
