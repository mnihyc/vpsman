/**
 * The server the Remote pages are working on. The address names it; this
 * remembers it for tabs that do not, so that going from Files to Services
 * stays on the same server until somebody chooses "All servers".
 */
let chosen: string | null = null;

/** The open view of each tool, which the next server and visit start with. */
const views = new Map<string, string>();

export function chosenView(tool: string): string | null {
  return views.get(tool) ?? null;
}

export function chooseView(tool: string, view: string | null): void {
  if (view === null) views.delete(tool);
  else views.set(tool, view);
}

const RECENT_KEY = "vpsman.remote.recentServers";
const RECENT_LIMIT = 6;

export function chosenServer(): string | null {
  return chosen;
}

export function chooseServer(clientId: string | null): void {
  chosen = clientId;
  if (!clientId) return;
  try {
    window.localStorage.setItem(
      RECENT_KEY,
      JSON.stringify(
        [clientId, ...recentServers().filter((id) => id !== clientId)].slice(
          0,
          RECENT_LIMIT,
        ),
      ),
    );
  } catch {
    // Only a shortcut; the list still works without it.
  }
}

export function recentServers(): string[] {
  try {
    const stored: unknown = JSON.parse(
      window.localStorage.getItem(RECENT_KEY) ?? "[]",
    );
    return Array.isArray(stored)
      ? stored.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
}
