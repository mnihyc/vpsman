import { useCallback, useMemo } from "react";
import { apiGet } from "../api";
import { useConsole } from "../console/ConsoleContext";
import { usePanelDisplaySettings } from "../panelDisplay";
import type { DashboardOverviewRecord } from "../types";
import type { ReadEntry, ReadRequest } from "./pageReader";
import { usePageReads } from "./usePageReads";

const KEY = "overview";

/**
 * What the control plane works out over all servers: totals and who peaked in
 * a range. One request at a time; while it runs only the latest choice waits.
 */
export function useFleetOverview(
  path: string | null,
  refreshMs: number | null,
): {
  busy: boolean;
  entry: ReadEntry<DashboardOverviewRecord>;
  refresh: () => void;
} {
  const { apiToken } = useConsole().dashboard;
  const read = useCallback(
    (requested: string) => apiGet<DashboardOverviewRecord>(requested, apiToken),
    [apiToken],
  );
  const requests = useMemo(
    () =>
      new Map<string, ReadRequest>(
        path === null ? [] : [[KEY, { path, subject: KEY }]],
      ),
    [path],
  );
  // The API applies the operator's saved ranking preferences server-side.
  const { preferences } = usePanelDisplaySettings();
  const cacheKey = JSON.stringify([
    preferences.dashboard_curve_exclusions,
    preferences.dashboard_resource_top_limit,
    preferences.dashboard_network_top_limit,
  ]);
  const reads = usePageReads({
    cacheKey,
    parallel: 1,
    read,
    refreshMs,
    requests,
  });
  return { busy: reads.busy, entry: reads.entry(KEY), refresh: reads.refresh };
}
