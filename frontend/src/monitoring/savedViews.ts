/** One remembered look at the monitoring page. */
export type SavedView = {
  name: string;
  /** Selector expression of the servers the console was narrowed to. */
  scope: string;
  /** Query of the address, without the "?". */
  search: string;
};

const STORAGE_KEY = "vpsman.metricsViews";

export function readSavedViews(): SavedView[] {
  try {
    const stored: unknown = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? "[]",
    );
    return Array.isArray(stored) ? stored.filter(isSavedView) : [];
  } catch {
    return [];
  }
}

export function writeSavedViews(views: readonly SavedView[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(views));
  } catch {
    // A blocked store must not take the page down; the view just is not kept.
  }
}

function isSavedView(value: unknown): value is SavedView {
  if (typeof value !== "object" || value === null) return false;
  const view = value as Partial<SavedView>;
  return (
    typeof view.name === "string" &&
    view.name.length > 0 &&
    typeof view.scope === "string" &&
    typeof view.search === "string"
  );
}
