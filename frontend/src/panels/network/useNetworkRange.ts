import { useCallback, useMemo } from "react";
import type { ChartRange } from "../../components/charts";
import { useConsole } from "../../console/ConsoleContext";
import { rangeQuery, storeNetworkRange } from "../../networkEvidence";

/** The period the map and the tunnel list take their measurements from. */
export function useNetworkRange(): [ChartRange, (range: ChartRange) => void] {
  const { dashboard } = useConsole();
  const { loadTopologyGraph, topologyGraphQuery } = dashboard;
  const range = useMemo((): ChartRange => {
    const { endUnix, startUnix, window = "1d" } = topologyGraphQuery;
    if (window !== "custom") return { window };
    return startUnix === undefined || endUnix === undefined
      ? { window: "1d" }
      : { endUnix, startUnix, window };
  }, [topologyGraphQuery]);
  const setRange = useCallback(
    (next: ChartRange) => {
      storeNetworkRange(next.window);
      void loadTopologyGraph(rangeQuery(next));
    },
    [loadTopologyGraph],
  );
  return [range, setRange];
}
