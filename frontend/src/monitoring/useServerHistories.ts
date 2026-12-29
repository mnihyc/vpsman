import { useCallback, useMemo } from "react";
import { apiGet } from "../api";
import type { ChartRange } from "../components/charts/range";
import { useConsole } from "../console/ConsoleContext";
import { MONITORING_REFRESH_INTERVAL_MS } from "../constants";
import type { ClientMonitoringView } from "../types";
import {
  historyQuery,
  historyRefreshMs,
  type HistoryProjection,
} from "./historyQuery";
import type { ReadRequest } from "./pageReader";
import { usePageReads, type PageReads } from "./usePageReads";

/** The API reads one server's history per request; a few at once are enough. */
const PARALLEL = 3;

/** Histories of some servers for one range, by server id. */
export function useServerHistories({
  ids,
  maxPoints,
  projection,
  range,
}: {
  ids: readonly string[];
  maxPoints: number;
  projection: HistoryProjection;
  range: ChartRange;
}): PageReads<ClientMonitoringView> {
  const { apiToken } = useConsole().dashboard;
  const read = useCallback(
    (path: string) => apiGet<ClientMonitoringView>(path, apiToken),
    [apiToken],
  );
  const query = historyQuery(range, projection, maxPoints);
  const idKey = JSON.stringify(ids);
  const requests = useMemo(
    () =>
      new Map(
        (JSON.parse(idKey) as string[]).map((id): [string, ReadRequest] => [
          id,
          {
            path: `/api/v1/clients/${encodeURIComponent(id)}/monitoring?${query}`,
            subject: `${projection}:${id}`,
          },
        ]),
      ),
    [idKey, projection, query],
  );
  return usePageReads({
    parallel: PARALLEL,
    read,
    refreshMs: historyRefreshMs(range, MONITORING_REFRESH_INTERVAL_MS),
    requests,
  });
}
