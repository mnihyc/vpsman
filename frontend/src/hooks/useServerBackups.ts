import { useCallback, useEffect, useMemo, useState } from "react";
import type { AuthSession } from "../authSession";
import { apiPost, ApiResponseError } from "../api";
import {
  serverProtections,
  type ServerProtection,
} from "../backups/protection";
import type { BackupEvidence } from "../backups/backupRows";
import { useSteadyRefresh } from "./useSteadyRefresh";
import { useJobTargets } from "./useJobTargets";
import { useNavigation } from "../console/navigation";
import { useConsole } from "../console/ConsoleContext";
import { errorText } from "../errorText";
import type { BackupArtifactRecord, BackupRequestRecord } from "../types";

type Coverage = {
  key: string;
  artifacts: BackupArtifactRecord[];
  backups: BackupRequestRecord[];
};

// Retain the last exact roster while the same operator moves between pages.
const lastCoverage = new WeakMap<
  AuthSession,
  Coverage & { revision: number }
>();

/** A server's latest attempt and most recent usable capture can be years
 * apart. Read them for the selected IDs, regardless of fleet history size. */
export function useBackupCoverage(ids: readonly string[]) {
  const { apiToken, documentVisible, backupHistoryRevision, operator } =
    useConsole().dashboard;
  const targets = useJobTargets(ids);
  const key = JSON.stringify([apiToken?.epoch, operator?.scopes, targets.key]);
  const [answer, setAnswer] = useState<Coverage | null>(null);
  const [failure, setFailure] = useState<{ key: string; text: string } | null>(
    null,
  );
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((n) => n + 1), []);
  // Keep the same cadence as the history search when no live event arrives.
  useSteadyRefresh(reload, 60_000);
  useEffect(() => {
    if (!apiToken || !documentVisible || !targets.ids?.length) return;
    const controller = new AbortController();
    apiPost<BackupEvidence[]>(
      "/api/v1/backups/coverage",
      apiToken,
      { client_ids: targets.ids },
      controller.signal,
    )
      .then((pairs) => {
        if (controller.signal.aborted) return;
        setFailure(null);
        const value = {
          key,
          backups: pairs.flatMap((row) => (row.backup ? [row.backup] : [])),
          artifacts: pairs.flatMap((row) =>
            row.artifact ? [row.artifact] : [],
          ),
        };
        lastCoverage.set(apiToken, {
          ...value,
          revision: backupHistoryRevision,
        });
        setAnswer(value);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (
          error instanceof ApiResponseError &&
          [401, 403].includes(error.status)
        ) {
          lastCoverage.delete(apiToken);
          setAnswer(null);
        }
        setFailure({ key, text: errorText(error) });
      });
    return () => controller.abort();
  }, [
    apiToken,
    backupHistoryRevision,
    documentVisible,
    key,
    revision,
    targets,
  ]);
  const previous = apiToken && lastCoverage.get(apiToken);
  const current =
    answer?.key === key
      ? answer
      : previous?.key === key && previous.revision === backupHistoryRevision
        ? previous
        : null;
  const error = failure?.key === key ? failure.text : null;
  const empty = ids.length === 0;
  return useMemo(
    () => ({
      artifacts: current?.artifacts ?? [],
      backups: current?.backups ?? [],
      known: empty || current !== null,
      error,
      reload,
    }),
    [current, empty, error, reload],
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
  records: ReturnType<typeof useBackupCoverage>;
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
  const records = useBackupCoverage([clientId]);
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
