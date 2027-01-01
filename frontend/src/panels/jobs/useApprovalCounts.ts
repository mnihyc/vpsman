import { useCallback, useEffect, useState } from "react";
import { apiPost } from "../../api";
import { useConsole } from "../../console/ConsoleContext";
import { useJobTargets } from "../../hooks/useJobTargets";
import { useSteadyRefresh } from "../../hooks/useSteadyRefresh";

type Counts = { total: number; pending: number; awaiting_dispatch: number };

/** How many requests wait on the servers in view, without reading a page of them. */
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
  // Decisions of other people arrive while the page is open.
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
  return {
    /** Null while they are not known. */
    counts: (enabled && result?.key === key && result.counts) || null,
    refresh,
  };
}
