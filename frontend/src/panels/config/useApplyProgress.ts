import { useEffect, useMemo, useRef, useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import type { RuntimeConfigDispatchRecord } from "../../types";
import {
  applyBaseline,
  applyProgress,
  isSettling,
  serverSync,
  unsentServers,
  type ApplyBaseline,
  type SyncLook,
} from "./syncState";
import { syncByServer } from "./useSyncLooks";

/** What was known about the servers at the moment a change was saved. */
export type SavedChange = {
  baseline: ApplyBaseline;
  /** Servers whose settings really change, in the order they were reviewed. */
  clientIds: string[];
  outcomes: RuntimeConfigDispatchRecord[];
  savedAt: number;
};

const FAST_POLL_MS = 3_000;
const SLOW_POLL_MS = 15_000;
const FAST_FOR_MS = 60_000;

/**
 * Follows a saved change until every connected server has answered. The API
 * names no jobs for it, so the light list of apply states is read again while
 * servers are still busy; one full comparison settles whoever stays silent.
 */
export function useApplyProgress(change: SavedChange): {
  looks: ReadonlyMap<string, SyncLook>;
  settled: boolean;
} {
  const { agents, dashboard } = useConsole();
  const {
    configurationSources,
    loadConfigurationSources,
    loadRuntimeConfigApplyStates,
    runtimeConfigApplyStates,
  } = dashboard;
  const [compared, setCompared] = useState(false);
  const comparing = useRef(false);

  const looks = useMemo(() => {
    const applied = applyBaseline(runtimeConfigApplyStates);
    const status = new Map(agents.map((agent) => [agent.id, agent.status]));
    const sync = compared ? syncByServer(configurationSources) : null;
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
        const look = applyProgress({
          baseline: change.baseline.get(clientId),
          current: applied.get(clientId),
          serverStatus: status.get(clientId),
        });
        return [
          clientId,
          isSettling(look) && sync?.has(clientId)
            ? serverSync({
                applied: applied.get(clientId),
                serverStatus: status.get(clientId),
                sync: sync.get(clientId),
              })
            : look,
        ];
      }),
    );
  }, [
    agents,
    change,
    compared,
    configurationSources,
    runtimeConfigApplyStates,
  ]);
  const settled = ![...looks.values()].some(isSettling);

  useEffect(() => {
    if (settled) return undefined;
    let timer = 0;
    const read = () => {
      const fast = Date.now() - change.savedAt < FAST_FOR_MS;
      if (!fast && !comparing.current) {
        comparing.current = true;
        void loadConfigurationSources(true).then(() => setCompared(true));
      }
      void loadRuntimeConfigApplyStates();
      timer = window.setTimeout(read, fast ? FAST_POLL_MS : SLOW_POLL_MS);
    };
    timer = window.setTimeout(read, FAST_POLL_MS);
    return () => window.clearTimeout(timer);
  }, [
    change.savedAt,
    loadConfigurationSources,
    loadRuntimeConfigApplyStates,
    settled,
  ]);

  return { looks, settled };
}
