/**
 * Parts of a form or page that somebody folded away in this browser. Only
 * parts that start open are remembered here: everything else starts folded
 * each time.
 */
const STORAGE_KEY = "vpsman.folded";

export function isFolded(name: string): boolean {
  return readFolded().includes(name);
}

export function rememberFolded(name: string, folded: boolean): void {
  const others = readFolded().filter((entry) => entry !== name);
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(folded ? [...others, name] : others),
    );
  } catch {
    // Only a convenience: the part starts open again next time.
  }
}

function readFolded(): string[] {
  try {
    const stored: unknown = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? "[]",
    );
    return Array.isArray(stored)
      ? stored.filter((entry): entry is string => typeof entry === "string")
      : [];
  } catch {
    return [];
  }
}
