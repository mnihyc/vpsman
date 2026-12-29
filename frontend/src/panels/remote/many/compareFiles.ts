import type {
  FileDownloadManifestEntry,
  FileOperationStatus,
} from "../../../fileBrowser";
import { targetIsFinal } from "../../../jobLabels";
import type { JobTargetRecord } from "../../../types";
import type { Tone } from "../../../ui/display";
import { failureText, fileOutcome } from "./manyFilesWords";

/** What each server has answered to a file job. */
export type FileAnswers = ReadonlyMap<string, FileOperationStatus>;

/* Servers that ended the same way ------------------------------------------------ */

export type OutcomeGroup = {
  clientIds: string[];
  key: string;
  label: string;
  reason: string | null;
  tone: Tone;
};

/** What needs a person comes first, then the largest groups. */
const ORDER: Record<Tone, number> = { bad: 0, warn: 1, info: 2, off: 3, ok: 4 };

export function outcomeGroups(
  targets: readonly JobTargetRecord[],
  answers: FileAnswers,
): OutcomeGroup[] {
  const groups = new Map<string, OutcomeGroup>();
  for (const target of targets) {
    if (!targetIsFinal(target.status)) continue;
    const answer = answers.get(target.client_id);
    const outcome =
      target.status !== "completed"
        ? {
            label: "Failed",
            reason: failureText(target.message ?? null, target.status),
            tone: "bad" as const,
          }
        : answer
          ? fileOutcome(answer)
          : { label: "Done", reason: null, tone: "ok" as const };
    const key = `${outcome.label}|${outcome.reason ?? ""}`;
    const group = groups.get(key);
    if (group) group.clientIds.push(target.client_id);
    else groups.set(key, { ...outcome, clientIds: [target.client_id], key });
  }
  return [...groups.values()].sort(
    (left, right) =>
      ORDER[left.tone] - ORDER[right.tone] ||
      right.clientIds.length - left.clientIds.length,
  );
}

/* The same path on every server: is it the same file? ----------------------------- */

/** Servers with the same content at this path. */
export type FileVersion = {
  clientIds: string[];
  key: string;
  /** Null where the path does not exist or is not a regular file. */
  sizeBytes: number | null;
  what: "file" | "folder" | "link" | "missing" | "other";
};

export type FileComparison =
  /** Only one server has it, and no other was asked. */
  | { kind: "nothing" }
  | { files: number | null; kind: "same" }
  /** One file, or a file on some servers and a folder on others. */
  | { kind: "versions"; versions: FileVersion[] }
  /** A folder: every path that is not the same everywhere. */
  | { kind: "paths"; paths: { path: string; versions: FileVersion[] }[] }
  /** Folders that differ, too large for the servers to say where. */
  | { kind: "unlisted"; versions: FileVersion[] };

/** `missing` are the servers that answered that nothing has this path. */
export function compareCollected(
  answers: FileAnswers,
  missing: readonly string[] = [],
): FileComparison {
  const collected = [...answers].filter(
    ([, answer]) =>
      answer.type === "file_download" &&
      (answer.status === undefined || answer.status === "completed"),
  );
  if (collected.length + missing.length < 2 || collected.length === 0) {
    return { kind: "nothing" };
  }
  const versions = groupVersions(collected, ([clientId, answer]) => ({
    clientId,
    key: `${answer.source_kind ?? "file"}:${contentHash(answer)}`,
    sizeBytes: answer.total_file_bytes ?? answer.size_bytes ?? null,
    what: answer.source_kind === "directory" ? "folder" : "file",
  }));
  const folders = collected.every(
    ([, answer]) => answer.source_kind === "directory",
  );
  // A server without the file is what the others would be sent to.
  if (!folders && missing.length > 0) {
    versions.push({
      clientIds: [...missing],
      key: "missing",
      sizeBytes: null,
      what: "missing",
    });
  }
  if (versions.length === 1) {
    const first = collected[0][1];
    return {
      files: folders ? (first.file_count ?? null) : null,
      kind: "same",
    };
  }
  if (!folders) return { kind: "versions", versions };
  const listed = collected.every(
    ([, answer]) =>
      !answer.manifest_truncated && Array.isArray(answer.manifest_entries),
  );
  if (!listed) return { kind: "unlisted", versions };
  const paths = differentPaths(collected);
  return paths.length > 0
    ? { kind: "paths", paths }
    : { kind: "unlisted", versions };
}

/** A folder's own archive holds times, so only its list says what is in it. */
function contentHash(answer: FileOperationStatus): string {
  return (
    answer.content_manifest_sha256_hex ??
    answer.sha256_hex ??
    // Without a hash nobody can say that two files are the same.
    crypto.randomUUID()
  );
}

function differentPaths(
  collected: readonly (readonly [string, FileOperationStatus])[],
): { path: string; versions: FileVersion[] }[] {
  const folders = collected.map(([clientId, answer]) => ({
    clientId,
    entries: new Map(
      (answer.manifest_entries ?? []).map((entry) => [entry.path, entry]),
    ),
  }));
  const paths = new Set(
    folders.flatMap(({ entries }) => [...entries.keys()]),
  );
  return [...paths]
    .sort((left, right) => left.localeCompare(right))
    .flatMap((path) => {
      const versions = groupVersions(folders, ({ clientId, entries }) => {
        const entry = entries.get(path);
        return { clientId, ...entryVersion(entry) };
      });
      return versions.length > 1 ? [{ path, versions }] : [];
    });
}

function entryVersion(
  entry: FileDownloadManifestEntry | undefined,
): Omit<FileVersion, "clientIds"> {
  if (!entry) return { key: "missing", sizeBytes: null, what: "missing" };
  switch (entry.kind) {
    case "directory":
      return { key: "folder", sizeBytes: null, what: "folder" };
    case "symlink":
      return {
        key: `link:${entry.symlink_target ?? ""}`,
        sizeBytes: null,
        what: "link",
      };
    case "file":
      return {
        key: `file:${entry.size_bytes ?? ""}:${entry.sha256_hex ?? ""}`,
        sizeBytes: entry.size_bytes ?? null,
        what: "file",
      };
    default:
      return { key: `other:${entry.kind ?? ""}`, sizeBytes: null, what: "other" };
  }
}

/** The version most servers have comes first; it is what the others lack. */
function groupVersions<Item>(
  items: readonly Item[],
  read: (item: Item) => Omit<FileVersion, "clientIds"> & { clientId: string },
): FileVersion[] {
  const versions = new Map<string, FileVersion>();
  for (const item of items) {
    const { clientId, ...version } = read(item);
    const known = versions.get(version.key);
    if (known) known.clientIds.push(clientId);
    else versions.set(version.key, { ...version, clientIds: [clientId] });
  }
  return [...versions.values()].sort(
    (left, right) => right.clientIds.length - left.clientIds.length,
  );
}
