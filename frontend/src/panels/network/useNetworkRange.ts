import { useCallback, useEffect, useMemo } from "react";
import type { ChartRange } from "../../components/charts";
import { useConsole } from "../../console/ConsoleContext";
import { useCarry } from "../../monitoring/CarriedQuery";
import { rangeQuery as rangeAddress } from "../../monitoring/queryState";
import { rangeQuery, storeNetworkRange } from "../../networkEvidence";

/**
 * The period the map and the tunnel list take their measurements from. A
 * tunnel and the test results open with it, until another one is chosen there.
 */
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
  const { carried, carry } = useCarry("range");
  useEffect(() => {
    if (!carried()) carry(rangeAddress(range));
  }, [carried, carry, range]);
  const setRange = useCallback(
    (next: ChartRange) => {
      storeNetworkRange(next.window);
      carry(rangeAddress(next));
      void loadTopologyGraph(rangeQuery(next));
    },
    [carry, loadTopologyGraph],
  );
  return [range, setRange];
}
