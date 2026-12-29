import { useEffect, useMemo, useState } from "react";
import { apiGet, buildListPath } from "../api";
import type { BackupRow } from "../backups/backupRows";
import { useConsole } from "../console/ConsoleContext";
import { errorText } from "../errorText";
import type { BackupArtifactRecord, BackupRequestRecord } from "../types";
import { useBackupRows } from "./useBackupRows";

/** The search also matches other columns, so a few answers may be others. */
const ANSWERS_READ = 20;

/**
 * One backup by its id. A link can name a backup that is older than the ones
 * in the shared list; that one is read on its own.
 */
export function useBackupRow(id: string | null): {
  error: string | null;
  loading: boolean;
  row: BackupRow | null;
} {
  const { apiToken, backupArtifacts, backups, backupsEvidenceAvailable } =
    useConsole().dashboard;
  const listed = useMemo(
    () => backups.find((backup) => backup.id === id) ?? null,
    [backups, id],
  );
  const missing = id !== null && backupsEvidenceAvailable && listed === null;
  const [answer, setAnswer] = useState<{
    artifacts: BackupArtifactRecord[];
    backup: BackupRequestRecord | null;
    error: string | null;
    id: string;
  } | null>(null);

  useEffect(() => {
    if (!missing || !apiToken) return undefined;
    let current = true;
    const search = <T,>(path: string, q: string) =>
      apiGet<T[]>(buildListPath(path, { limit: ANSWERS_READ, q }), apiToken);
    (async () => {
      const found =
        (await search<BackupRequestRecord>("/api/v1/backups", id)).find(
          (backup) => backup.id === id,
        ) ?? null;
      const artifacts = found?.artifact_id
        ? await search<BackupArtifactRecord>(
            "/api/v1/backup-artifacts",
            found.artifact_id,
          )
        : [];
      if (current) setAnswer({ artifacts, backup: found, error: null, id });
    })().catch((error: unknown) => {
      if (current) {
        setAnswer({ artifacts: [], backup: null, error: errorText(error), id });
      }
    });
    return () => {
      current = false;
    };
  }, [apiToken, id, missing]);

  const own = missing && answer?.id === id ? answer : null;
  const backup = listed ?? own?.backup ?? null;
  const records = useMemo(
    () => ({
      artifacts: (own?.artifacts ?? backupArtifacts).filter(
        (file) => file.id === backup?.artifact_id,
      ),
      backups: backup ? [backup] : [],
    }),
    [backup, backupArtifacts, own],
  );
  const [row = null] = useBackupRows(records.backups, records.artifacts);
  return {
    error: own?.error ?? null,
    loading:
      id !== null &&
      row === null &&
      (backupsEvidenceAvailable ? own === null : true),
    row,
  };
}
