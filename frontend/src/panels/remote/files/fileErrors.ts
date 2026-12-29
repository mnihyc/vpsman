import { asSentence } from "../text";

/**
 * The agent reports a failed file operation as one line, for example
 * "command failed: failed to read file /etc/shadow: Permission denied (os
 * error 13)". The cause decides what to say; the line itself goes into the
 * technical details.
 */
const MISSING = /does not exist|no such file|os error 2\)|not found/i;

const CAUSES: ReadonlyArray<readonly [pattern: RegExp, text: string]> = [
  [
    /file changed since it was opened/i,
    "The file was changed on the server since you opened it.",
  ],
  [
    /not valid utf-8|content is not utf-8/i,
    "This is not a text file. Download it instead.",
  ],
  [
    /exceeds text (read|verification) limit/i,
    "This file is too large to edit here. Download it instead.",
  ],
  [
    /archive exceeds configured byte limit/i,
    "This folder is too large to download in one piece. Pack it in a terminal and download the archive.",
  ],
  [
    /exceeds limit|exceeds \w+ limit/i,
    "This file is too large for this kind of transfer.",
  ],
  [
    /write target is a symlink/i,
    "This is a link. Open the file it points to and save there.",
  ],
  [
    /copy source is a symlink/i,
    "This folder contains links. Copy the files they point to instead.",
  ],
  [
    /symlink (does not|target does not) resolve|symlink does not resolve/i,
    "This link points to something that does not exist.",
  ],
  [/copy a directory into itself/i, "A folder cannot be placed inside itself."],
  [
    /missing owner\/group|owner or group/i,
    "This user or group does not exist on the server.",
  ],
  [
    /already exists|os error 17/i,
    "Something with this name already exists there.",
  ],
  [/not empty|os error 39/i, "The folder is not empty."],
  [
    /permission denied|os error 13|operation not permitted|os error 1\)/i,
    "The agent is not allowed to do this on the server.",
  ],
  [
    /no space left|os error 28|disk quota|os error 122/i,
    "There is no space left on the server.",
  ],
  [
    /read-only file system|os error 30/i,
    "This part of the server is mounted read-only.",
  ],
  [
    /not a directory|os error 20/i,
    "This is not a folder.",
  ],
  [MISSING, "It is no longer there. Refresh the folder."],
  [
    /timed out|command_timeout|exceeded its agent execution timeout/i,
    "The server did not finish in time.",
  ],
];

/** What went wrong, if the message names a cause we know. */
export function knownFileError(message: string): string | null {
  return CAUSES.find(([pattern]) => pattern.test(message))?.[1] ?? null;
}

/** What went wrong, in words, from the agent's own message. */
export function fileErrorText(message: string): string {
  return (
    knownFileError(message) ||
    asSentence(message.replace(/^command failed:\s*/i, "")) ||
    "The server refused this without giving a reason."
  );
}

/** Nothing has this path on the server. */
export function isMissing(message: string): boolean {
  // "user not found" names another cause, which comes first in the list.
  return knownFileError(message) === knownFileError("no such file");
}

/** The file on the server is no longer the one that was opened. */
export function isChangedOnServer(message: string): boolean {
  return /file changed since it was opened/i.test(message);
}

/** The folder cannot be copied as it is because it contains links. */
export function isRefusedForLinks(message: string): boolean {
  return /copy source is a symlink/i.test(message);
}
