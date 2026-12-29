import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChartRange } from "../../components/charts";
import { useConsole } from "../../console/ConsoleContext";
import { errorText } from "../../errorText";
import { rangeQuery } from "../../networkEvidence";
import type {
  NetworkObservationRecord,
  NetworkObservationTrendRecord,
  TopologyGraphEdge,
  TunnelPlanRecord,
} from "../../types";
import { needsAverages, newestFirst, sameTunnel } from "./tunnelHistory";

/** The most results one tunnel can show at once. */
export const TUNNEL_RESULT_LIMIT = 10_000;

type Loaded<T> = {
  error: string | null;
  loadedAt: number | null;
  rows: T[];
};

const NOTHING = { error: null, loadedAt: null, rows: [] };

/**
 * Results of one tunnel. The last day is always loaded, one by one: it tells
 * since when something fails. Longer periods add averages and older tests.
 */
export function useTunnelHistory(
  plan: TunnelPlanRecord,
  edge: TopologyGraphEdge | undefined,
  range: ChartRange,
) {
  const { dashboard } = useConsole();
  const { queryNetworkObservations, queryNetworkTrends } = dashboard;
  const [recent, setRecent] =
    useState<Loaded<NetworkObservationRecord>>(NOTHING);
  const [averages, setAverages] =
    useState<Loaded<NetworkObservationTrendRecord>>(NOTHING);
  const [older, setOlder] = useState<Loaded<NetworkObservationRecord>>(NOTHING);
  const [loading, setLoading] = useState(0);
  const long = needsAverages(range, Math.floor(Date.now() / 1_000));
  const rangeKey = JSON.stringify(rangeQuery(range));

  const recentLoad = useRef(0);
  const loadRecent = useCallback(async () => {
    const generation = ++recentLoad.current;
    setLoading((count) => count + 1);
    try {
      const rows = await queryNetworkObservations({
        limit: TUNNEL_RESULT_LIMIT,
        planIds: [plan.id],
        window: "1d",
      });
      if (generation !== recentLoad.current) return;
      setRecent({ error: null, loadedAt: Date.now(), rows });
    } catch (error) {
      if (generation !== recentLoad.current) return;
      setRecent((last) => ({ ...last, error: errorText(error) }));
    } finally {
      setLoading((count) => count - 1);
    }
  }, [plan.id, queryNetworkObservations]);

  const longLoad = useRef(0);
  const loadLong = useCallback(async () => {
    const generation = ++longLoad.current;
    if (!long) return;
    const query = {
      ...(JSON.parse(rangeKey) as ReturnType<typeof rangeQuery>),
      limit: TUNNEL_RESULT_LIMIT,
      planIds: [plan.id],
    };
    setLoading((count) => count + 1);
    const settle = <T,>(
      set: (update: (last: Loaded<T>) => Loaded<T>) => void,
      request: Promise<T[]>,
    ) =>
      request.then(
        (rows) => {
          if (generation === longLoad.current) {
            set(() => ({ error: null, loadedAt: Date.now(), rows }));
          }
        },
        (error: unknown) => {
          if (generation === longLoad.current) {
            set((last) => ({ ...last, error: errorText(error) }));
          }
        },
      );
    await Promise.all([
      settle(
        setAverages,
        queryNetworkTrends({ ...query, kind: "tunnel_reachability" }),
      ),
      settle(setOlder, queryNetworkObservations({ ...query, source: "manual" })),
    ]);
    setLoading((count) => count - 1);
  }, [long, plan.id, queryNetworkObservations, queryNetworkTrends, rangeKey]);

  // A new result, or a tunnel that became another one, is worth a fresh look.
  const newest = [
    edge?.topology_identity_hash,
    edge?.latest_observed_at,
    edge?.left_reachability_observed_at,
    edge?.right_reachability_observed_at,
  ].join("|");
  useEffect(() => {
    void loadRecent();
    return () => {
      recentLoad.current += 1;
    };
  }, [loadRecent, newest]);
  useEffect(() => {
    void loadLong();
    return () => {
      longLoad.current += 1;
    };
  }, [loadLong]);

  const identity = edge?.topology_identity_hash ?? null;
  const current = useMemo(
    () => sameTunnel(recent.rows, identity),
    [identity, recent.rows],
  );
  const results = useMemo(() => {
    if (!long) return [...current].sort(newestFirst);
    const byId = new Map(
      [...sameTunnel(older.rows, identity), ...current].map((row) => [
        row.id,
        row,
      ]),
    );
    return [...byId.values()].sort(newestFirst);
  }, [current, identity, long, older.rows]);
  const trends = useMemo(
    () => (long ? sameTunnel(averages.rows, identity) : []),
    [averages.rows, identity, long],
  );

  /** False until there is something to show, or to call empty. */
  const loaded =
    recent.loadedAt !== null &&
    (!long || (averages.loadedAt !== null && older.loadedAt !== null));

  return {
    /** Pings are drawn as averages, single ones exist only for a day. */
    averaged: long,
    error: recent.error ?? (long ? (averages.error ?? older.error) : null),
    /** Some results belong to earlier addresses or servers and are left out. */
    hidesEarlier: current.length < recent.rows.length,
    loaded,
    loadedAt: !loaded ? null : long ? averages.loadedAt : recent.loadedAt,
    loading: loading > 0,
    /** The last day, whatever range is chosen. */
    recent: current,
    reload: useCallback(
      () => void Promise.all([loadRecent(), loadLong()]),
      [loadLong, loadRecent],
    ),
    results,
    trends,
    truncated:
      recent.rows.length >= TUNNEL_RESULT_LIMIT ||
      (long && older.rows.length >= TUNNEL_RESULT_LIMIT),
  };
}

export type TunnelHistoryData = ReturnType<typeof useTunnelHistory>;
