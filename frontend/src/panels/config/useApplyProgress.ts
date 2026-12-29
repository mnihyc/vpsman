import { useEffect, useMemo } from "react";
import { hasPermission } from "../access/permissions";
import { useConsole } from "../../console/ConsoleContext";
import type { RuntimeConfigDispatchRecord } from "../../types";
import {
  applyBaseline,
  applyProgress,
  isSettling,
  unsentServers,
  type SyncLook,
} from "./syncState";

/** What was known about the servers at the moment a change was saved. */
export type SavedChange = {
  /** Servers whose settings really change, in the order they were reviewed. */
  clientIds: string[];
  outcomes: RuntimeConfigDispatchRecord[];
  savedAt: number;
};

const FAST_POLL_MS = 3_000;
const SLOW_POLL_MS = 15_000;
const FAST_FOR_MS = 60_000;

/** Poll only the lightweight revision and job evidence for the saved change. */
export function useApplyProgress(change: SavedChange): {
  looks: ReadonlyMap<string, SyncLook>;
  settled: boolean;
} {
  const { agents, dashboard } = useConsole();
  const { loadRuntimeConfigApplyStates, runtimeConfigApplyStates } = dashboard;
  const watch =
    dashboard.documentVisible &&
    hasPermission(dashboard.operator?.scopes ?? [], "config:read");
  const looks = useMemo(() => {
    const applied = applyBaseline(runtimeConfigApplyStates);
    const status = new Map(agents.map((agent) => [agent.id, agent.status]));
    const revisions = new Map(
      change.outcomes.map((entry) => [entry.client_id, entry.desired_revision]),
    );
    const unsent = new Map(
      unsentServers(change.outcomes, change.clientIds).map((entry) => [
        entry.clientId,
        entry.reason,
      ]),
    );
    return new Map(
      change.clientIds.map((clientId): [string, SyncLook] => {
        const reason = unsent.get(clientId);
        if (reason !== undefined) {
          return [
            clientId,
            {
              attention: true,
              detail: reason,
              label: "Saved, not sent",
              state: "failed",
              tone: "warn",
            },
          ];
        }
        return [
          clientId,
          applyProgress({
            revision: revisions.get(clientId),
            current: applied.get(clientId),
            serverStatus: status.get(clientId),
          }),
        ];
      }),
    );
  }, [agents, change, runtimeConfigApplyStates]);
  const settled = ![...looks.values()].some(isSettling);

  useEffect(() => {
    if (settled || !watch) return undefined;
    let disposed = false;
    let timer: number;
    const read = async () => {
      // The loader reports failures through the dashboard. Avoid overlapping
      // reads on a slow connection and keep trying while this change is open.
      await loadRuntimeConfigApplyStates().catch(() => undefined);
      if (disposed) return;
      const fast = Date.now() - change.savedAt < FAST_FOR_MS;
      timer = window.setTimeout(read, fast ? FAST_POLL_MS : SLOW_POLL_MS);
    };
    timer = window.setTimeout(read, FAST_POLL_MS);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [change.savedAt, loadRuntimeConfigApplyStates, settled, watch]);

  return { looks, settled };
}
