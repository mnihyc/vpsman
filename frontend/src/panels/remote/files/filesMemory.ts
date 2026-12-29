import { pathOr } from "./paths";

/**
 * What the Files tool remembers in this browser: the last folder of each
 * server, pinned folders, and whether hidden files are shown.
 */
export type FilesMemory = {
  folders: Record<string, string>;
  pinned: string[];
  showHidden: boolean;
};

const STORAGE_KEY = "vpsman.remote.files";
/** Enough for everybody's daily servers without growing for ever. */
const SERVERS_REMEMBERED = 200;
const PINS_MAX = 20;

const EMPTY: FilesMemory = { folders: {}, pinned: [], showHidden: false };

export function readFilesMemory(): FilesMemory {
  try {
    return sanitizeFilesMemory(
      JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}"),
    );
  } catch {
    return EMPTY;
  }
}

export function sanitizeFilesMemory(stored: unknown): FilesMemory {
  const value = (
    stored && typeof stored === "object" ? stored : {}
  ) as Partial<Record<keyof FilesMemory, unknown>>;
  const folders =
    value.folders && typeof value.folders === "object"
      ? Object.entries(value.folders as Record<string, unknown>)
      : [];
  return {
    folders: Object.fromEntries(
      folders
        .filter((entry): entry is [string, string] => typeof entry[1] === "string")
        .map(([server, path]) => [server, pathOr(path)])
        .slice(-SERVERS_REMEMBERED),
    ),
    pinned: Array.isArray(value.pinned)
      ? [
          ...new Set(
            value.pinned
              .filter((path): path is string => typeof path === "string")
              .map((path) => pathOr(path, ""))
              .filter(Boolean),
          ),
        ].slice(0, PINS_MAX)
      : [],
    showHidden: value.showHidden === true,
  };
}

export function rememberFiles(change: (memory: FilesMemory) => FilesMemory) {
  const next = sanitizeFilesMemory(change(readFilesMemory()));
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Only a convenience; the tool works the same without it.
  }
  return next;
}

/** Puts the server last, so that the ones not used for long are forgotten. */
export function withLastFolder(
  memory: FilesMemory,
  clientId: string,
  path: string,
): FilesMemory {
  const { [clientId]: _former, ...others } = memory.folders;
  return { ...memory, folders: { ...others, [clientId]: path } };
}
