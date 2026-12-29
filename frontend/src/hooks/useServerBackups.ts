import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiGet, buildListPath } from "../api";
import {
  serverProtections,
  type ServerProtection,
} from "../backups/protection";
import { HISTORY_DETAIL_LIMIT } from "../constants";
import { useNavigation } from "../console/navigation";
import { useConsole } from "../console/ConsoleContext";
import { errorText } from "../errorText";
import type { BackupArtifactRecord, BackupRequestRecord } from "../types";

type ServerBackupRecords = {
  artifacts: BackupArtifactRecord[];
  backups: BackupRequestRecord[];
  /** Why the last read failed. What was read before stays. */
  error: string | null;
  /** Something has been read, so an empty list means that there is nothing. */
  known: boolean;
  reload: () => Promise<void>;
  /** The server has more backups than were read. */
  truncated: boolean;
};

type Answer = Pick<ServerBackupRecords, "artifacts" | "backups"> & {
  clientId: string;
};

/**
 * Exactly the backups of one server. The shared lists stop at the newest 1000
 * of all servers, which can leave out everything of a quiet one.
 */
function useServerBackups(clientId: string): ServerBackupRecords {
  const { apiToken, backupArtifacts, backups } = useConsole().dashboard;
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [failure, setFailure] = useState<{
    clientId: string;
    text: string;
  } | null>(null);
  const reading = useRef(0);

  const reload = useCallback(async () => {
    if (!apiToken) return;
    reading.current += 1;
    const current = reading.current;
    // The search also matches other columns, so the server is compared below.
    const query = {
      limit: HISTORY_DETAIL_LIMIT,
      sort: "created_at",
      dir: "desc",
      q: clientId,
    } as const;
    try {
      const [ownBackups, ownArtifacts] = await Promise.all([
        apiGet<BackupRequestRecord[]>(
          buildListPath("/api/v1/backups", query),
          apiToken,
        ),
        apiGet<BackupArtifactRecord[]>(
          buildListPath("/api/v1/backup-artifacts", query),
          apiToken,
        ),
      ]);
      if (reading.current !== current) return;
      setFailure(null);
      setAnswer({
        artifacts: ownArtifacts.filter((file) => file.client_id === clientId),
        backups: ownBackups.filter((backup) => backup.client_id === clientId),
        clientId,
      });
    } catch (error) {
      if (reading.current === current) {
        setFailure({ clientId, text: errorText(error) });
      }
    }
  }, [apiToken, clientId]);

  // The shared lists are read again after every change, live events included.
  useEffect(() => {
    void reload();
  }, [backupArtifacts, backups, reload]);
  useEffect(
    () => () => {
      reading.current += 1;
    },
    [],
  );

  const own = answer?.clientId === clientId ? answer : null;
  const error = failure?.clientId === clientId ? failure.text : null;
  return useMemo(
    () => ({
      artifacts: own?.artifacts ?? [],
      backups: own?.backups ?? [],
      error,
      known: own !== null,
      reload,
      truncated:
        Math.max(own?.backups.length ?? 0, own?.artifacts.length ?? 0) >=
        HISTORY_DETAIL_LIMIT,
    }),
    [error, own, reload],
  );
}

/** Whether one server is protected, judged by all of its backups. */
export function useServerProtection(clientId: string): {
  /** Why it cannot be told, or cannot be refreshed. */
  error: string | null;
  /** The plans are missing, so nobody knows which of them include it. */
  plansError: string | null;
  /** Null until everything needed has been read. */
  protection: ServerProtection | null;
  records: ServerBackupRecords;
} {
  const { dashboard, permissions } = useConsole();
  const {
    backupPolicies,
    backupPoliciesEvidenceAvailable,
    backupSourcesError,
    loadBackupPolicies,
    loadSchedules,
    schedules,
  } = dashboard;
  const { route } = useNavigation();
  // Backups owns this read on its own pages. A server tab can be opened
  // directly without ever visiting the list of backup timers.
  useEffect(() => {
    if (route.view === "Fleet" && permissions.readSchedules)
      void loadSchedules();
  }, [loadSchedules, permissions.readSchedules, route.view]);
  const records = useServerBackups(clientId);
  useEffect(() => {
    if (!backupPoliciesEvidenceAvailable) void loadBackupPolicies();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once on arrival; the plans refresh with their own page
  }, []);
  const plansKnown = backupPoliciesEvidenceAvailable;
  const plansError = plansKnown ? null : backupSourcesError(["policies"]);
  const protection = useMemo(
    () =>
      records.known && plansKnown
        ? serverProtections([{ id: clientId }], {
            artifacts: records.artifacts,
            backups: records.backups,
            plans: backupPolicies,
            schedules,
            truncated: records.truncated,
          })[0]
        : null,
    [backupPolicies, clientId, plansKnown, records, schedules],
  );
  return {
    error: records.error ?? plansError,
    plansError,
    protection,
    records,
  };
}
