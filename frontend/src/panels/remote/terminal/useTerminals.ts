import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useConsole } from "../../../console/ConsoleContext";
import type { TerminalSessionRecord } from "../../../typesTerminal";
import { hasPermission } from "../../access/permissions";
import { remotePermissionsOf } from "../access";
import { useEvidenceSearch } from "../../../hooks/useEvidenceSearch";
import { FLEET_DETAIL_LIMIT } from "../../../constants";
import { isOpenTerminal, openTerminals } from "./sessionModel";
import type { TerminalSnapshot, TerminalSource } from "./terminalStream";

const SOURCE = ["terminalSessions"] as const;

/** The terminals the control plane knows, open and past, kept up to date. */
export function useTerminalSessions(clientId: string | null) {
  const { dashboard } = useConsole();
  const {
    operator,
    terminalSessions,
    terminalSessionsTruncated,
    watchTerminalSessions,
  } = dashboard;
  const { readTerminals } = remotePermissionsOf(operator);
  useEffect(() => {
    if (readTerminals) return watchTerminalSessions();
  }, [watchTerminalSessions, readTerminals]);

  // A quiet but open shell can be older than every recent record. The
  // per-server limit (8) fits in one page even after years of closed shells.
  const scoped = readTerminals && terminalSessionsTruncated && !!clientId;
  const active = useEvidenceSearch<TerminalSessionRecord>(
    "/api/v1/terminal-sessions/history",
    "",
    "state in [open, opening]",
    {
      clientId: clientId ?? undefined,
      enabled: scoped,
      initialRequest: { query: "", pageSize: FLEET_DETAIL_LIMIT, sorting: [] },
      source: terminalSessions,
    },
  );
  const sessions = useMemo(() => {
    if (!readTerminals) return [];
    if (!clientId) return terminalSessions;
    const records = terminalSessions.filter(
      (row) => row.client_id === clientId,
    );
    if (!scoped || !active.available) return records;
    return [
      ...active.rows,
      ...records.filter((record) => !isOpenTerminal(record)),
    ];
  }, [
    readTerminals,
    clientId,
    terminalSessions,
    scoped,
    active.available,
    active.rows,
  ]);
  return {
    error: (scoped && active.remote.error) || dashboard.jobSourcesError(SOURCE),
    loading:
      dashboard.jobSourcesLoading(SOURCE) || (scoped && active.remote.loading),
    sessions,
  };
}

/**
 * Only whoever opened a terminal can type into it. Its record does not say who
 * that was, but the job that opened it does.
 */
export function useTerminalOwners(sessions: readonly TerminalSessionRecord[]) {
  const { dashboard } = useConsole();
  const operatorId = dashboard.operator?.id ?? null;
  const canIdentify = hasPermission(
    dashboard.operator?.scopes ?? [],
    "fleet:read",
  );
  const { operate } = remotePermissionsOf(dashboard.operator);
  /** Null when the job is gone; then the control plane decides. */
  const [owners, setOwners] = useState<ReadonlyMap<string, string | null>>(
    new Map(),
  );
  const asked = useRef(new Set<string>());
  const { loadJob } = dashboard;
  const open = useMemo(() => openTerminals(sessions), [sessions]);
  useEffect(() => {
    if (!canIdentify || !operate) return;
    for (const { job_id: jobId } of open) {
      if (asked.current.has(jobId)) continue;
      asked.current.add(jobId);
      const learn = (owner: string | null) =>
        setOwners((known) => new Map(known).set(jobId, owner));
      loadJob(jobId).then(
        (job) => learn(job.actor_id),
        () => learn(null),
      );
    }
  }, [canIdentify, operate, loadJob, open]);
  return useMemo(
    () => ({
      isMine: (session: TerminalSessionRecord) => {
        if (!operate) return false;
        if (!canIdentify) return true;
        const owner = owners.get(session.job_id);
        return owner === null || (owner !== undefined && owner === operatorId);
      },
      known:
        !canIdentify ||
        !operate ||
        open.every((session) => owners.has(session.job_id)),
    }),
    [canIdentify, operate, open, operatorId, owners],
  );
}

/** Follows a terminal, or nothing while there is none. */
export function useTerminalSnapshot(
  source: TerminalSource | null,
): TerminalSnapshot | null {
  return useSyncExternalStore(
    source?.subscribe ?? nothingToFollow,
    source?.getSnapshot ?? noSnapshot,
  );
}

const nothingToFollow = () => () => undefined;
const noSnapshot = () => null;
