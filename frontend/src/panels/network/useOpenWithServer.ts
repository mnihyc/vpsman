import { useCallback } from "react";
import { useNavigation } from "../../console/navigation";
import { useQueryParams } from "../../monitoring/queryState";

/**
 * Opens a network page with one server already chosen: the map, or the form
 * for a new tunnel or rule.
 */
export function useOpenWithServer() {
  const { go, href } = useNavigation();
  const [, changeParams] = useQueryParams();
  return useCallback(
    (page: "graph" | "port_forwards" | "tunnel_plans", clientId: string) => {
      const extra = page === "graph" ? undefined : { tab: "new" };
      go("Network", page, extra);
      // Unsaved work may have kept the person where they are.
      if (window.location.hash === href("Network", page, extra)) {
        changeParams({ server: clientId }, { replace: true });
      }
    },
    [changeParams, go, href],
  );
}
