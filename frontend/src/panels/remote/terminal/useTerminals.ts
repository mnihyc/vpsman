import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useConsole } from "../../../console/ConsoleContext";
import type { TerminalSessionRecord } from "../../../typesTerminal";
import { loadServerTerminals } from "../remoteApi";
import { openTerminals, terminalKey } from "./sessionModel";
import type { TerminalSnapshot, TerminalSource } from "./terminalStream";

const SOURCE = ["terminalSessions"] as const;

/** The terminals the control plane knows, open and past, kept up to date. */
export function useTerminalSessions(clientId: string | null) {
  const { dashboard } = useConsole();
  const {
    apiToken,
    terminalSessions,
    terminalSessionsTruncated,
    watchTerminalSessions,
  } = dashboard;
  const [older, setOlder] = useState<readonly TerminalSessionRecord[]>([]);
  useEffect(() => watchTerminalSessions(), [watchTerminalSessions]);

  // The list of all servers holds the latest 200. Ask for this one alone when
  // some of its terminals may be missing there.
  useEffect(() => {
    setOlder([]);
    if (!clientId || !terminalSessionsTruncated) return undefined;
    let left = false;
    loadServerTerminals(apiToken, clientId).then(
      (records) => {
        if (!left) setOlder(records);
      },
      () => undefined,
    );
    return () => {
      left = true;
    };
  }, [apiToken, clientId, terminalSessionsTruncated]);

  const sessions = useMemo(() => {
    const known = new Map(older.map((record) => [terminalKey(record), record]));
    for (const record of terminalSessions) {
      if (clientId && record.client_id !== clientId) continue;
      const other = known.get(terminalKey(record));
      if (!other || record.observed_at >= other.observed_at) {
        known.set(terminalKey(record), record);
      }
    }
    return [...known.values()];
  }, [clientId, older, terminalSessions]);
  return {
    error: dashboard.jobSourcesError(SOURCE),
    loading: dashboard.jobSourcesLoading(SOURCE),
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
  /** Null when the job is gone; then the control plane decides. */
  const [owners, setOwners] = useState<ReadonlyMap<string, string | null>>(
    new Map(),
  );
  const asked = useRef(new Set<string>());
  const { loadJob } = dashboard;
  const open = useMemo(() => openTerminals(sessions), [sessions]);
  useEffect(() => {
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
  }, [loadJob, open]);
  return useMemo(
    () => ({
      isMine: (session: TerminalSessionRecord) => {
        const owner = owners.get(session.job_id);
        return owner === null || (owner !== undefined && owner === operatorId);
      },
      known: open.every((session) => owners.has(session.job_id)),
    }),
    [open, operatorId, owners],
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
