import { useCallback, useMemo } from "react";
import { apiGet, apiPost } from "../api";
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
  selected?: readonly string[],
): {
  busy: boolean;
  entry: ReadEntry<DashboardOverviewRecord>;
  refresh: () => void;
} {
  const { apiToken } = useConsole().dashboard;
  // Stable membership keeps a fleet refresh from restarting the report.
  const body =
    selected === undefined ? null : JSON.stringify({ client_ids: selected });
  const read = useCallback(
    async (requested: string) => {
      if (body === null)
        return apiGet<DashboardOverviewRecord>(requested, apiToken);
      const selection = JSON.parse(body) as { client_ids: string[] };
      const snapshot = await apiPost<DashboardOverviewRecord>(
        requested,
        apiToken,
        selection,
      );
      const received = [
        ...(snapshot.scope.client_ids ?? []),
        ...(snapshot.scope.missing_client_ids ?? []),
      ].sort();
      if (
        snapshot.scope.kind !== "clients" ||
        received.length !== selection.client_ids.length ||
        received.some((id, i) => id !== selection.client_ids[i])
      ) {
        throw new Error(
          "The control plane returned a different set of servers. Refresh to try again.",
        );
      }
      return snapshot;
    },
    [apiToken, body],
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
