import type { AuthSession } from "../authSession";
import { readDefinitions } from "../readDefinitions";
import type { BackupPolicyRecord, ScheduleRecord } from "../types";

// Coverage, drift and listener impact depend on the complete list,
// including paused and alert-triggered definitions.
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
