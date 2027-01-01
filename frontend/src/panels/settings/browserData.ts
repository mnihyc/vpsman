/**
 * What this browser remembers for the console, in groups people can reset one
 * by one. Sign-in and the unlock key are never touched here.
 */
export type BrowserDataGroup = "appearance" | "choices" | "tables" | "views";

export const BROWSER_DATA_GROUPS: ReadonlyArray<{
  detail: string;
  id: BrowserDataGroup;
  label: string;
}> = [
  {
    detail: "Column order, width, sorting and searches of every table",
    id: "tables",
    label: "Table layouts",
  },
  {
    detail: "Servers, filters and time ranges you used last, and folded parts",
    id: "choices",
    label: "Remembered choices",
  },
  {
    detail: "Your own views of servers and charts. They cannot be brought back.",
    id: "views",
    label: "Saved views",
  },
  {
    detail: "Theme, density, accent, pinned pages, start page and Home",
    id: "appearance",
    label: "Appearance",
  },
];

const PREFIX = "vpsman.";
const PROTECTED = [
  "vpsman.accessToken",
  "vpsman.authSession",
  "vpsman.privilegeGrant",
  "vpsman.privilegeVault",
  "vpsman.refreshToken",
];

/** Null for keys of other applications and for keys that must stay. */
export function browserDataGroup(key: string): BrowserDataGroup | null {
  if (!key.startsWith(PREFIX)) return null;
  if (PROTECTED.some((name) => key === name || key.startsWith(`${name}.`))) {
    return null;
  }
  if (key === "vpsman.appearance" || key === "vpsman.home") return "appearance";
  if (key === "vpsman.fleetViews" || key === "vpsman.metricsViews") {
    return "views";
  }
  // The data grid stores its layout as "<name>:v2".
  return /:v\d+$/.test(key) ? "tables" : "choices";
}

function storedKeys(): string[] {
  return Array.from({ length: window.localStorage.length }, (_, index) =>
    window.localStorage.key(index),
  ).filter((key): key is string => key !== null);
}

export function countBrowserData(): Record<BrowserDataGroup, number> {
  const counts = { appearance: 0, choices: 0, tables: 0, views: 0 };
  for (const key of storedKeys()) {
    const group = browserDataGroup(key);
    if (group) counts[group] += 1;
  }
  return counts;
}

export function clearBrowserData(groups: readonly BrowserDataGroup[]): number {
  const keys = storedKeys().filter((key) => {
    const group = browserDataGroup(key);
    return group !== null && groups.includes(group);
  });
  for (const key of keys) window.localStorage.removeItem(key);
  return keys.length;
}
