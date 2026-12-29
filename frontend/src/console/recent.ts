/** The last few pages and objects opened in this browser, newest first. */

export type RecentEntry = { hash: string; label: string };

const STORAGE_KEY = "vpsman.recent";
const LIMIT = 8;

export function readRecent(): RecentEntry[] {
  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? "[]",
    );
    return Array.isArray(parsed) ? parsed.filter(isEntry).slice(0, LIMIT) : [];
  } catch {
    return [];
  }
}

export function rememberVisit(entry: RecentEntry): void {
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(
        [
          entry,
          ...readRecent().filter((known) => known.hash !== entry.hash),
        ].slice(0, LIMIT),
      ),
    );
  } catch {
    // Only a shortcut; a blocked store must not get in the way.
  }
}

function isEntry(value: unknown): value is RecentEntry {
  const entry = value as Partial<RecentEntry> | null;
  return (
    typeof entry?.hash === "string" &&
    entry.hash.startsWith("#/") &&
    typeof entry.label === "string"
  );
}
