import { useCallback, useMemo } from "react";
import type { ChartRange } from "../components/charts/range";
import { MONITORING_REFRESH_INTERVAL_MS } from "../constants";
import {
  DETAILED_POINTS,
  historyRefreshMs,
  requestPoints,
} from "../monitoring/historyQuery";
import type { ReadEntry, ReadRequest } from "../monitoring/pageReader";
import { usePageReads } from "../monitoring/usePageReads";
import type {
  PublicMonitoringDataView,
  PublicMonitoringDetailView,
  MonitoringShareVisibilityView,
} from "../types";
import { readShared, sharedDataPath, type SharedLink } from "./requests";

/** History of one shared server. The list of servers does not come along. */
export function useSharedHistory({
  link: { secret, shareId },
  range,
  serverKey,
  visitorId,
}: {
  link: SharedLink;
  range: ChartRange;
  /** Null while no history is on screen. */
  serverKey: string | null;
  visitorId: string | null;
}): {
  busy: boolean;
  entry: ReadEntry<PublicMonitoringDetailView>;
  refresh: () => void;
} {
  const read = useCallback(
    async (path: string) => {
      const { detail, share } = await readShared<PublicMonitoringDataView>(
        path,
        secret,
        visitorId ?? undefined,
      );
      if (
        !detail ||
        share.id !== shareId ||
        detail.client_key !== serverKey ||
        !share.visibility.detail_history
      )
        throw new Error("This server has no history to show.");
      return visibleHistory(detail, share.visibility);
    },
    [secret, visitorId, shareId, serverKey],
  );
  const path =
    serverKey === null || visitorId === null
      ? null
      : sharedDataPath(shareId, {
          client_key: serverKey,
          include_cards: "false",
          limit: "1",
          offset: "0",
          points: String(requestPoints(range, DETAILED_POINTS)),
          window: range.window,
          ...(range.window === "custom"
            ? {
                end_unix: String(range.endUnix),
                start_unix: String(range.startUnix),
              }
            : {}),
        });
  const requests = useMemo(
    () =>
      new Map<string, ReadRequest>(
        path && serverKey ? [["history", { path, subject: serverKey }]] : [],
      ),
    [path, serverKey],
  );
  const reads = usePageReads({
    parallel: 1,
    read,
    refreshMs: historyRefreshMs(range, MONITORING_REFRESH_INTERVAL_MS),
    requests,
  });
  return {
    busy: reads.busy,
    entry: reads.entry("history"),
    refresh: reads.refresh,
  };
}

/** A chart can outlive a permission change while a new sample is loading.
 * Project at receipt and display so only fields in both revisions are used. */
export function visibleHistory(
  data: PublicMonitoringDetailView,
  sees: MonitoringShareVisibilityView,
): PublicMonitoringDetailView {
  return {
    client_key: data.client_key,
    range: data.range,
    ...(sees.detail_history && sees.resources && { resources: data.resources }),
    ...(sees.detail_history && sees.network && { network: data.network }),
    ...(sees.detail_history && sees.traffic && { traffic: data.traffic }),
    ...(sees.detail_history &&
      sees.ping && { ping: data.ping, ping_targets: data.ping_targets }),
  };
}
