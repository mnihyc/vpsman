import { apiGet, buildListPath } from "./api";
import type { AuthSession } from "./authSession";
import { HISTORY_DETAIL_LIMIT } from "./constants";

/** Read a set of saved definitions across bounded responses. Renaming,
 * running or deleting a record cannot move another one past its ID. */
export async function readDefinitions<T>(
  session: AuthSession | null,
  path: string,
  idOf: (record: T) => string,
  current: () => boolean,
): Promise<T[]> {
  const first = buildListPath(path, {
    limit: HISTORY_DETAIL_LIMIT,
    sort: "id",
    dir: "asc",
  });
  return readIdPages(session, first, HISTORY_DETAIL_LIMIT, idOf, current);
}

/** For current rosters and saved definitions whose stable order is by ID.
 * Keep the endpoint's page size. Old history endpoints can cap it lower. */
export async function readIdPages<T>(
  session: AuthSession | null,
  first: string,
  pageSize: number,
  idOf: (record: T) => string,
  current: () => boolean,
): Promise<T[]> {
  const result: T[] = [];
  let cursor: string | undefined;
  while (current()) {
    const rows = await apiGet<T[]>(
      cursor ? first + "&after_id=" + encodeURIComponent(cursor) : first,
      session,
    );
    // An older API can ignore the cursor. Never loop or present a partial
    // set as evidence of what an action would affect.
    const previous = cursor;
    if (previous && rows.some((row) => idOf(row) <= previous)) {
      throw new Error(
        "Could not load the next page. Check the API version and retry.",
      );
    }
    result.push(...rows);
    if (rows.length < pageSize) return result;
    cursor = idOf(rows[rows.length - 1]);
  }
  // The consumer checks its generation before publishing.
  return [];
}
