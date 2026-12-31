import type { JobOutputRecord } from "./types";

/**
 * Turns the stored output chunks of one server into text a person can read,
 * and says when that text is not everything the command wrote.
 */

export type OutputStreamId = "pty" | "status" | "stderr" | "stdout";

export type OutputStream = {
  bytes: number;
  /** The complete stream is still stored and can be downloaded. */
  complete: boolean;
  id: OutputStreamId;
  label: string;
  /** Why the text is missing or not the whole output. */
  note: string | null;
  text: string;
};

const STREAMS: ReadonlyArray<readonly [OutputStreamId, string]> = [
  ["stdout", "Output"],
  ["stderr", "Errors"],
  ["pty", "Terminal"],
  ["status", "Result"],
];

/** Their closing record only repeats how the agent started them. */
const COMMAND_RECORDS: ReadonlySet<unknown> = new Set([
  "shell",
  "shell_argv",
  "shell_pty",
  "shell_script",
]);

/** Whether a job's output is what a command wrote, not a report of the agent. */
export function runsACommand(jobType: string): boolean {
  return COMMAND_RECORDS.has(jobType);
}

type StatusRecord = Record<string, unknown>;

export function outputStreams(
  outputs: readonly JobOutputRecord[],
): OutputStream[] {
  const status = lastStatus(outputs);
  const streams = STREAMS.flatMap(([id, label]) => {
    if (id === "status" && COMMAND_RECORDS.has(status?.type)) return [];
    const chunks = outputs
      .filter((output) => output.stream === id)
      .sort((left, right) => left.seq - right.seq);
    const stream = chunks.length > 0 && readStream(id, label, chunks, status);
    return stream && (stream.text || stream.note) ? [stream] : [];
  });
  // Beside real output, the closing record is only a remark about it.
  return streams.map((stream) =>
    stream.id === "status" && streams.length > 1
      ? { ...stream, label: "Details" }
      : stream,
  );
}

function readStream(
  id: OutputStreamId,
  label: string,
  chunks: readonly JobOutputRecord[],
  status: StatusRecord | null,
): OutputStream {
  const parts = chunks
    .filter((chunk) => !isStoredApart(chunk))
    .map((chunk) => decodeBase64(chunk.data_base64));
  const bytes = joinBytes(parts);
  const apart = chunks.filter((chunk) => chunk.storage === "object_store");
  const deleted = chunks.some((chunk) => chunk.storage === "artifact_deleted");
  const apartBytes = apart.reduce(
    (sum, chunk) => sum + (chunk.artifact_size_bytes ?? 0),
    0,
  );
  const base = {
    bytes: bytes.length + apartBytes,
    complete: !deleted,
    id,
    label,
  };
  if (isBinary(bytes)) {
    return {
      ...base,
      note: "This is not text. Download it to use it.",
      text: "",
    };
  }
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  const shown = id === "status" ? readableJson(text, parts) : cleanTerminalText(text);
  return {
    ...base,
    note: deleted
      ? "Part of this output was removed by the clean-up of old files."
      : apart.length > 0
        ? shown
          ? "This is only a part of it. Download it to see everything."
          : "It is too large to show here. Download it to see it."
        : status?.[`${id}_truncated`] === true
          ? truncatedNote(status.output_limit_bytes)
          : null,
    text: shown,
  };
}

function truncatedNote(limit: unknown): string {
  const kept =
    typeof limit === "number" && limit > 0
      ? `the first ${Math.round(limit / 1024)} KiB`
      : "the beginning";
  return `The command wrote more than this. Only ${kept} were kept.`;
}

function isStoredApart(chunk: JobOutputRecord): boolean {
  return (
    chunk.storage === "object_store" || chunk.storage === "artifact_deleted"
  );
}

/** The agent's closing record, which also says whether output was cut. */
export function lastStatus(
  outputs: readonly JobOutputRecord[],
): StatusRecord | null {
  const chunks = outputs
    .filter((output) => output.stream === "status" && output.data_base64)
    .sort((left, right) => right.seq - left.seq);
  for (const chunk of chunks) {
    try {
      const value: unknown = JSON.parse(
        new TextDecoder().decode(decodeBase64(chunk.data_base64)),
      );
      if (value && typeof value === "object" && !Array.isArray(value)) {
        return value as StatusRecord;
      }
    } catch {
      // Not every status is JSON; an older one may still be.
    }
  }
  return null;
}

/** Marks the line with the cause among progress, hints and usage texts. */
const CAUSE =
  /error|fail|fatal|not found|no such|denied|invalid|cannot|can't|could not|unable|refused|unreachable|timed out/i;
/** Longer lines are read in the output itself. */
const CAUSE_LENGTH = 200;

/**
 * The line in which a command says why it failed: the last one that names a
 * problem, else simply the last one it wrote to its error output.
 */
export function errorLine(outputs: readonly JobOutputRecord[]): string | null {
  const errors = outputStreams(outputs).find(({ id }) => id === "stderr");
  const lines = (errors?.text ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .reverse();
  const line = lines.find((candidate) => CAUSE.test(candidate)) ?? lines[0];
  if (!line) return null;
  return line.length > CAUSE_LENGTH
    ? `${line.slice(0, CAUSE_LENGTH).trimEnd()}…`
    : line;
}

function decodeBase64(value: string): Uint8Array {
  if (!value) return new Uint8Array();
  try {
    return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
  } catch {
    return new Uint8Array();
  }
}

/** Chunks can end in the middle of a character, so bytes are joined first. */
function joinBytes(parts: readonly Uint8Array[]): Uint8Array {
  const joined = new Uint8Array(
    parts.reduce((sum, part) => sum + part.length, 0),
  );
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
}

function isBinary(bytes: Uint8Array): boolean {
  return bytes.subarray(0, 8_192).includes(0);
}

function readableJson(text: string, parts: readonly Uint8Array[]): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    // A check, download, switch and verified restart are separate records,
    // each a complete object. Preserve the order and all fields.
    if (parts.length > 1) {
      try {
        const records = parts.map((part) => JSON.parse(new TextDecoder().decode(part)));
        if (records.every((record) => record && typeof record === "object" && !Array.isArray(record)))
          return JSON.stringify(records, null, 2);
      } catch {
        // Plain status lines or incomplete data remain readable as sent.
      }
    }
    return text;
  }
}

/**
 * Removes what only a terminal can show: colors, cursor movement and lines
 * that were overwritten in place, such as progress bars. Downloads keep it.
 */
export function cleanTerminalText(text: string): string {
  return (
    text
      // eslint-disable-next-line no-control-regex -- escape sequences are control characters
      .replace(/\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[@-Z\\-_])/g, "")
      .replace(/\r+\n/g, "\n")
      .replace(/[^\n]*\r(?=[^\n])/g, "")
      .replace(/\r/g, "")
      // eslint-disable-next-line no-control-regex -- same
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
  );
}
