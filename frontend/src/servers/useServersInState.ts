import { useMemo } from "react";
import { useNavigation } from "../console/navigation";
import { useQueryParams } from "../monitoring/queryState";
import type { StateFilter } from "./listView";

/** Links from elsewhere to the list, narrowed to the servers in one state. */
export function useServersInState(): {
  hrefOf: (state: StateFilter) => string;
  open: (state: StateFilter) => void;
} {
  const { go, href } = useNavigation();
  const [, changeParams] = useQueryParams();
  return useMemo(() => {
    const list = href("Fleet", "instances");
    return {
      hrefOf: (state) => (state === "all" ? list : `?state=${state}${list}`),
      open: (state) => {
        go("Fleet", "instances", { fresh: true });
        // Unsaved work may have kept the person where they are.
        if (state !== "all" && window.location.hash === list) {
          changeParams({ state }, { replace: true });
        }
      },
    };
  }, [changeParams, go, href]);
}
