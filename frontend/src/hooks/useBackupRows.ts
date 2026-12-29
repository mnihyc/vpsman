import { useMemo } from "react";
import { backupRow, type BackupEvidence } from "../backups/backupRows";
import { useConsole } from "../console/ConsoleContext";
import { useEvidenceSearch, type EvidenceCache } from "./useEvidenceSearch";

type Summary = {
  total: number;
  stored_bytes: number;
  failed: number;
  stopped: number;
  missing: number;
};

const fleet: EvidenceCache<BackupEvidence, Summary> = new WeakMap();
const server: EvidenceCache<BackupEvidence, Summary> = new WeakMap();

/** Share the retained log between the fleet, one server, and the restore
 * picker. A path is a literal term even when joined with a state condition. */
export function useBackupRows(
  condition: string | null,
  clientId?: string,
  enabled = true,
) {
  const { backupHistoryRevision } = useConsole().dashboard;
  const { rows, ...read } = useEvidenceSearch<BackupEvidence, Summary>(
    "/api/v1/backups/search",
    "Search retained backups by name, ID, path or plan. Try state = ready && made >= now-7d, or size > 1048576.",
    condition,
    {
      clientId,
      enabled,
      last: clientId ? server : fleet,
      revision: backupHistoryRevision,
      queryText: (text) =>
        text.trim().startsWith("/") ? JSON.stringify(text.trim()) : text,
    },
  );
  return { ...read, rows: useMemo(() => rows.map(backupRow), [rows]) };
}
