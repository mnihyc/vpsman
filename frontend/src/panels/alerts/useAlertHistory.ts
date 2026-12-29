import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiGet } from "../../api";
import { useConsole } from "../../console/ConsoleContext";
import type { FleetAlertRecord } from "../../types";
import { alertErrorText } from "./alertErrors";
import { mergeAlerts } from "./alertList";
import {
  HISTORY_PAGE,
  historyPath,
  matchesHistory,
  newestFirst,
  nextEnd,
  rangeStart,
  type HistoryFilter,
} from "./historyPages";

type Pages = {
  /** End of the last page that was asked for. */
  end: number | null;
  hasMore: boolean;
  rows: FleetAlertRecord[];
  start: number | null;
};

/**
 * Past alerts. The newest 200 come with the fleet data and stay live; a range,
 * a filter or "Load older" asks the control plane for exactly that part.
 */
export function useAlertHistory(filter: HistoryFilter) {
  const { dashboard } = useConsole();
  const {
    apiToken,
    fleetAlertHistory,
    fleetAlertHistoryEvidenceAvailable,
    fleetAlertHistoryTruncated,
  } = dashboard;
  const { category, clientId, range, severity } = filter;
  const live =
    range === "newest" && !category && !severity && clientId === null;
  const [pages, setPages] = useState<Pages | null>(null);
  const [loading, setLoading] = useState(!live);
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef(0);

  const load = useCallback(
    async (before: Pages | null) => {
      const request = (requestRef.current += 1);
      const asked = { category, clientId, range, severity };
      const start = before
        ? before.start
        : rangeStart(range, Math.floor(Date.now() / 1000));
      const end = before ? nextEnd(before.rows, before.end) : null;
      setLoading(true);
      setError(null);
      try {
        const page = await apiGet<FleetAlertRecord[]>(
          historyPath(asked, start, end),
          apiToken,
        );
        if (requestRef.current !== request) return;
        setPages({
          end,
          hasMore: page.length >= HISTORY_PAGE,
          rows: mergeAlerts(before?.rows ?? [], page),
          start,
        });
      } catch (failure) {
        if (requestRef.current === request) setError(alertErrorText(failure));
      } finally {
        if (requestRef.current === request) setLoading(false);
      }
    },
    [apiToken, category, clientId, range, severity],
  );

  useEffect(() => {
    setPages(null);
    setError(null);
    if (live) {
      requestRef.current += 1;
      setLoading(false);
    } else {
      void load(null);
    }
  }, [live, load]);

  const alerts = useMemo(() => {
    const asked = { category, clientId, range, severity };
    // Rows that arrived with a later refresh are newer than a loaded page.
    return mergeAlerts(
      pages?.rows ?? [],
      fleetAlertHistory.filter((alert) =>
        matchesHistory(alert, asked, pages?.start ?? null),
      ),
    ).sort(newestFirst);
  }, [category, clientId, fleetAlertHistory, pages, range, severity]);

  const loadOlder = useCallback(
    () =>
      void load(
        pages ?? {
          end: null,
          hasMore: true,
          rows: fleetAlertHistory,
          start: null,
        },
      ),
    [fleetAlertHistory, load, pages],
  );

  return {
    alerts,
    /** More alerts match than are loaded. */
    capped: pages ? pages.hasMore : live && fleetAlertHistoryTruncated,
    error,
    /** Nothing to show yet. */
    firstLoad: loading && pages === null,
    loadOlder,
    loading,
    retry: () => void load(pages),
    /** The live part could not be refreshed, so newer rows may be missing. */
    stale: !fleetAlertHistoryEvidenceAvailable,
  };
}
