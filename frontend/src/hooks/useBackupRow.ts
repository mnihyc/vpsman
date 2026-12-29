import { useMemo } from "react";
import { backupRow, type BackupEvidence } from "../backups/backupRows";
import { useRecordById } from "./useRecordById";

/** A direct link is independent of the current list, page or search. */
export function useBackupRow(id: string | null) {
  const { value, ...read } = useRecordById<BackupEvidence>(
    "/api/v1/backups",
    id,
  );
  const row = useMemo(() => (value ? backupRow(value) : null), [value]);
  return { ...read, row };
}
