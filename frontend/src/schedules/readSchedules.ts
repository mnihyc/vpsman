import { apiGet, buildListPath } from "../api";
import type { AuthSession } from "../authSession";
import { HISTORY_DETAIL_LIMIT } from "../constants";
import type { BackupPolicyRecord, ScheduleRecord } from "../types";

// Read the working set, including paused and alert-triggered definitions.
// The UI computes coverage, drift and listener impact across the whole set.
// Each response stays bounded. A run or rename while paging cannot move
// another schedule past the cursor because its ID never changes.
async function readDefinitions<T>(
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
  const result: T[] = [];
  let cursor: string | undefined;
  while (current()) {
    const rows = await apiGet<T[]>(
      cursor ? first + "&after_id=" + encodeURIComponent(cursor) : first,
      session,
    );
    // An older API can ignore the cursor. Never loop or present a partial
    // set as evidence of which commands will run.
    const previous = cursor;
    if (previous && rows.some((row) => idOf(row) <= previous)) {
      throw new Error(
        "Could not read the next schedules. Check the API version and retry.",
      );
    }
    result.push(...rows);
    if (rows.length < HISTORY_DETAIL_LIMIT) return result;
    cursor = idOf(rows[rows.length - 1]);
  }
  // The consumer checks its generation before publishing.
  return [];
}

export function readSchedules(
  session: AuthSession | null,
  current = () => true,
) {
  return readDefinitions<ScheduleRecord>(
    session,
    "/api/v1/schedules",
    (row) => row.id,
    current,
  );
}

export function readBackupPlans(
  session: AuthSession | null,
  current: () => boolean,
) {
  return readDefinitions<BackupPolicyRecord>(
    session,
    "/api/v1/backup-policies",
    (row) => row.schedule_id,
    current,
  );
}
