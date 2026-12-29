import { useMemo } from "react";
import {
  backupRows,
  needsJobState,
  type BackupRow,
} from "../backups/backupRows";
import { useConsole } from "../console/ConsoleContext";
import type { BackupArtifactRecord, BackupRequestRecord } from "../types";
import { useRecentJobs } from "./useRecentJobs";

/** Older jobs are certainly over; the record then says all there is. */
const JOBS_READ = 200;

/** Backups with their files and, where it matters, the state of their jobs. */
export function useBackupRows(
  backups: readonly BackupRequestRecord[],
  artifacts: readonly BackupArtifactRecord[],
): BackupRow[] {
  const { backupPolicies } = useConsole().dashboard;
  const { jobs } = useRecentJobs(
    backups.some(needsJobState) ? "type in [backup, scheduled_backup]" : null,
    JOBS_READ,
  );
  return useMemo(
    () =>
      backupRows(
        backups,
        artifacts,
        new Map((jobs ?? []).map((job) => [job.id, job.status])),
        backupPolicies,
      ),
    [artifacts, backupPolicies, backups, jobs],
  );
}
