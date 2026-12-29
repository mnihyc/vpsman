import { useCallback, useEffect, useState } from "react";
import { apiPost } from "../../api";
import { useConsole } from "../../console/ConsoleContext";
import { useJobTargets } from "../../hooks/useJobTargets";
import { useSteadyRefresh } from "../../hooks/useSteadyRefresh";

type Counts = { total: number; pending: number; awaiting_dispatch: number };

/** The Jobs tabs need only counts for the active fleet, never a page of requests. */
export function useApprovalCounts(enabled: boolean) {
  const {
    dashboard: { apiToken, documentVisible },
    scope,
  } = useConsole();
  const targets = useJobTargets(
    scope.active ? scope.agents.map((s) => s.id) : undefined,
  );
  const key = JSON.stringify([apiToken?.epoch, targets.key]);
  const [result, setResult] = useState<{
    key: string;
    counts: Counts | null;
  } | null>(null);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((n) => n + 1), []);
  // Approval decisions can arrive while a different Jobs tab is open.
  useSteadyRefresh(refresh, 60_000);
  useEffect(() => {
    if (!enabled || !apiToken || !documentVisible) return;
    const controller = new AbortController();
    apiPost<Counts>(
      "/api/v1/job-approvals/counts",
      apiToken,
      {
        client_ids: targets.ids,
      },
      controller.signal,
    )
      .then((counts) => {
        if (!controller.signal.aborted) setResult({ key, counts });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ key, counts: null });
      });
    return () => controller.abort();
  }, [apiToken, documentVisible, enabled, key, revision, targets]);
  const current = enabled && result?.key === key ? result : null;
  const counts = current?.counts;
  return {
    counts,
    refresh,
    // If counts are unavailable leave the list accessible without a badge.
    show: current !== null && counts?.total !== 0,
    waiting: counts ? counts.pending + counts.awaiting_dispatch : undefined,
  };
}
