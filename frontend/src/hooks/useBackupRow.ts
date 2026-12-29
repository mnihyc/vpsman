import { useMemo } from "react";
import { useConsole } from "../console/ConsoleContext";
import type { BackupArtifactRecord, BackupRequestRecord } from "../types";
import { useBackupRows } from "./useBackupRows";
import { useRecordById } from "./useRecordById";

/** A historical link may outlive either recent list. Fetch the exact request
 * and its own artifact together if either half of the join is missing. */
export function useBackupRow(id: string | null) {
  const { backupArtifacts, backups } = useConsole().dashboard;
  const listed = backups.find((item) => item.id === id);
  const localFile = backupArtifacts.find(
    (item) => item.id === listed?.artifact_id,
  );
  const needRecord = !listed || (!!listed.artifact_id && !localFile);
  const remote = useRecordById<{
    backup: BackupRequestRecord;
    artifact: BackupArtifactRecord | null;
  }>("/api/v1/backups", needRecord ? id : null);
  const backup = needRecord ? remote.value?.backup : listed;
  const file = needRecord ? remote.value?.artifact : localFile;
  const records = useMemo(
    () => ({
      requests: backup ? [backup] : [],
      files:
        file &&
        file.id === backup?.artifact_id &&
        file.client_id === backup.client_id
          ? [file]
          : [],
    }),
    [backup, file],
  );
  const [row = null] = useBackupRows(records.requests, records.files);
  return {
    row,
    error: remote.error,
    loading: remote.loading,
    retry: remote.retry,
  };
}
