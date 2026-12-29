import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { useJobTargets } from "../../hooks/useJobTargets";
import type { FleetAlertRecord } from "../../types";
import { alertErrorText } from "./alertErrors";
import { mergeAlerts } from "./alertList";
import {
  alertPage,
  matchesHistory,
  newestFirst,
  rangeStart,
  type HistoryFilter,
} from "./historyPages";

type Pages = {
  key: string;
  cursor: string | null;
  rows: FleetAlertRecord[];
  start: number | null;
};

/** A complete recent snapshot needs no extra read. For a limited snapshot,
 * a date range or a specific scope, take the cursor from the first filtered
 * page, then follow that chain even as new alerts arrive. */
export function useAlertHistory(filter: HistoryFilter) {
  const { dashboard, scope } = useConsole();
  const {
    apiToken,
    fleetAlertHistory,
    fleetAlertHistoryEvidenceAvailable,
    fleetAlertHistoryTruncated,
  } = dashboard;
  const { category, clientId, range, severity } = filter;
  const targets = useJobTargets(
    clientId
      ? [clientId]
      : scope.active
        ? scope.agents.map((server) => server.id)
        : undefined,
  );
  const key = JSON.stringify([
    apiToken?.epoch,
    category,
    range,
    severity,
    targets.key,
  ]);
  const live =
    range === "newest" &&
    !category &&
    !severity &&
    targets.ids === undefined &&
    !fleetAlertHistoryTruncated;
  const [stored, setPages] = useState<Pages | null>(null);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<{ key: string; text: string } | null>(
    null,
  );
  const pages = stored?.key === key ? stored : null;
  const error = failure?.key === key ? failure.text : null;
  const reading = useRef<AbortController | null>(null);
  const load = useCallback(
    async (before: Pages | null) => {
      if (!apiToken) return;
      reading.current?.abort();
      const controller = new AbortController();
      reading.current = controller;
      const start = before
        ? before.start
        : rangeStart(range, Math.floor(Date.now() / 1000));
      setLoading(true);
      setFailure(null);
      try {
        const page = await alertPage(
          apiToken,
          {
            view: "history",
            client_ids: targets.ids,
            category: category || undefined,
            severity: severity || undefined,
            start_unix: start,
          },
          before?.cursor ?? null,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setPages({
          key,
          cursor: page.next_cursor,
          rows: mergeAlerts(before?.rows ?? [], page.items),
          start,
        });
      } catch (reason) {
        if (!controller.signal.aborted)
          setFailure({ key, text: alertErrorText(reason) });
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [apiToken, category, range, severity, targets, key],
  );
  useEffect(() => {
    setPages(null);
    setFailure(null);
    if (!live) void load(null);
    else setLoading(false);
    return () => reading.current?.abort();
  }, [live, load]);

  const alerts = useMemo(() => {
    const asked = { category, clientId, range, severity };
    const owners = targets.ids && new Set(targets.ids);
    const start = pages
      ? pages.start
      : rangeStart(range, Math.floor(Date.now() / 1000));
    return mergeAlerts(
      pages?.rows ?? [],
      fleetAlertHistory.filter(
        (alert) =>
          (!owners ||
            (alert.client_id !== null && owners.has(alert.client_id))) &&
          matchesHistory(alert, asked, start),
      ),
    ).sort(newestFirst);
  }, [category, clientId, fleetAlertHistory, pages, range, severity, targets]);
  return {
    alerts,
    capped: !!pages?.cursor,
    error,
    firstLoad: !live && !pages && !error && !alerts.length,
    loadOlder: () => {
      if (pages?.cursor && !loading) void load(pages);
    },
    loading,
    retry: () => void load(pages),
    stale: !fleetAlertHistoryEvidenceAvailable,
  };
}
