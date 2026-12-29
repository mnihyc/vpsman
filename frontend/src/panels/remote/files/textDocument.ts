import type { FileOperationStatus } from "../../../fileBrowser";
import type { JobOperation } from "../../../types";
import { base64ToBytes } from "../../../fileTransfer";

/**
 * One text file that is open in the editor, and what is known about the same
 * file on the server. Saving names the version that was opened; the agent
 * refuses when the file has changed since, so nobody overwrites work of
 * somebody else without having seen it.
 */
export type TextDocument = {
  /** The server's version after a refused save, while it is being compared. */
  conflict: ServerText | null;
  mode: number;
  path: string;
  savedText: string;
  /** Names the version on the server that `savedText` is a copy of. */
  sha256Hex: string;
  text: string;
};

export type ServerText = {
  mode: number;
  path: string;
  sha256Hex: string;
  text: string;
};

type WriteTextOperation = Extract<JobOperation, { type: "file_write_text" }>;

export function openDocument(server: ServerText): TextDocument {
  return {
    conflict: null,
    mode: server.mode,
    path: server.path,
    savedText: server.text,
    sha256Hex: server.sha256Hex,
    text: server.text,
  };
}

export function isEdited(document: TextDocument | null): boolean {
  return document !== null && document.text !== document.savedText;
}

/**
 * After a successful save. The text may have been edited further while the
 * save was running; that part stays an unsaved change.
 */
export function savedDocument(
  document: TextDocument,
  operation: WriteTextOperation,
  status: FileOperationStatus | null,
): TextDocument {
  return {
    ...document,
    conflict: null,
    mode: operation.mode,
    savedText: writtenText(operation),
    sha256Hex: status?.sha256_hex ?? operation.sha256_hex,
  };
}

/** Exactly what a save sends, read back from the request itself. */
export function writtenText(operation: WriteTextOperation): string {
  return decodeText(base64ToBytes(operation.content_base64));
}

export function withConflict(
  document: TextDocument,
  server: ServerText,
): TextDocument {
  return { ...document, conflict: server };
}

/**
 * The person has seen the server's version. The next save replaces exactly
 * that one, and is refused again should the file have changed once more.
 */
export function acceptServerVersion(document: TextDocument): TextDocument {
  const server = document.conflict;
  if (!server) return document;
  return {
    ...document,
    conflict: null,
    mode: server.mode,
    savedText: server.text,
    sha256Hex: server.sha256Hex,
  };
}

/** Gives up the own changes and continues with the server's version. */
export function takeServerVersion(document: TextDocument): TextDocument {
  return document.conflict ? openDocument(document.conflict) : document;
}

/** Text as it is in the file: an invisible byte order mark stays in it. */
export function decodeText(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
}

/** Null when the bytes are not UTF-8 text and must not be edited as such. */
export function decodeTextStrict(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    return null;
  }
}

/**
 * The line ending the editor has to use so that a save changes only what was
 * edited. A file with mixed endings keeps every carriage return as it is.
 */
export function lineBreakOf(text: string): "\n" | "\r\n" {
  return /\r\n/.test(text) && !/(^|[^\r])\n/.test(text) && !/\r(?!\n)/.test(text)
    ? "\r\n"
    : "\n";
}
