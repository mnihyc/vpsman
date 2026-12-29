import { useCallback, useMemo, useRef } from "react";
import { useConsole } from "../../console/ConsoleContext";
import type {
  ConfigurationSourceView,
  RuntimeConfigApplyStateRecord,
} from "../../types";
import {
  applyBaseline,
  applyProgress,
  serverSync,
  type ApplyBaseline,
  type SyncLook,
} from "./syncState";

/**
 * Sync state of every server, kept current without asking the control plane to
 * compare all of them again. The comparison is expensive, so it is read once
 * per visit; results that servers report afterwards replace their entry.
 */
export function useSyncLooks(): (clientId: string) => SyncLook {
  const { agents, dashboard } = useConsole();
  const {
    configurationSources,
    configurationSourcesError,
    configurationSourcesLoadedAt: comparedAt,
    runtimeConfigApplyEvidenceAvailable,
    runtimeConfigApplyStates,
  } = dashboard;

  const statusById = useMemo(
    () => new Map(agents.map((agent) => [agent.id, agent.status])),
    [agents],
  );
  const compared = useMemo(
    () => syncByServer(configurationSources),
    [configurationSources],
  );
  const applied = useMemo(
    () => applyBaseline(runtimeConfigApplyStates),
    [runtimeConfigApplyStates],
  );
  const baselineRef = useRef<{ at: string; states: ApplyBaseline } | null>(
    null,
  );
  if (
    comparedAt &&
    runtimeConfigApplyEvidenceAvailable &&
    baselineRef.current?.at !== comparedAt
  ) {
    baselineRef.current = { at: comparedAt, states: applied };
  }
  const baseline = baselineRef.current?.states;
  // A comparison that says nothing about a server is not followed by another.
  const unreadable = Boolean(configurationSourcesError || comparedAt);

  return useCallback(
    (clientId: string) =>
      currentSync({
        applied: applied.get(clientId),
        baseline: baseline?.get(clientId),
        comparable: Boolean(baseline),
        serverStatus: statusById.get(clientId),
        sync: compared.get(clientId),
        unreadable,
      }),
    [applied, baseline, compared, statusById, unreadable],
  );
}

/** Every behavior of a server carries the same sync state. */
export function syncByServer(
  sources: readonly ConfigurationSourceView[],
): ReadonlyMap<string, ConfigurationSourceView["runtime_sync"]> {
  return new Map(
    sources.map((source) => [source.client_id, source.runtime_sync]),
  );
}

function currentSync({
  applied,
  baseline,
  comparable,
  serverStatus,
  sync,
  unreadable,
}: {
  applied: RuntimeConfigApplyStateRecord | undefined;
  baseline: RuntimeConfigApplyStateRecord | undefined;
  /** False until a comparison and the apply states were both read once. */
  comparable: boolean;
  serverStatus: string | undefined;
  sync: ConfigurationSourceView["runtime_sync"] | undefined;
  /** Nothing will arrive by itself. */
  unreadable?: boolean;
}): SyncLook {
  const reportedSince =
    comparable &&
    applied &&
    (applied.updated_at !== baseline?.updated_at ||
      applied.source_revision !== baseline?.source_revision ||
      applied.reconciled_revision !== baseline?.reconciled_revision);
  return reportedSince
    ? applyProgress({
        revision: applied.source_revision ?? undefined,
        current: applied,
        serverStatus,
      })
    : serverSync({ applied, serverStatus, sync, unreadable });
}
