/**
 * What a browser tab keeps beyond the page that shows it, such as searches,
 * ticked rows and drafts, belongs to whoever is signed in. They go on where
 * they were after signing in again. For anybody else the tab is a new one.
 */
const kept = new Set<() => void>();
let owner: string | null = null;

/** Says how to empty something that is kept in memory. Returns how to stop. */
export function forgetWithAccount(clear: () => void): () => void {
  kept.add(clear);
  return () => {
    kept.delete(clear);
  };
}

/** Call it with every sign-in, before the first page of it is drawn. */
export function signedInAs(operatorId: string): void {
  if (owner !== null && owner !== operatorId) {
    for (const clear of kept) clear();
  }
  owner = operatorId;
}
