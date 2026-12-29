import { useEffect } from "react";
import type { useNavigation } from "../../console/navigation";
import { readFormerLink } from "../../monitoring/compareState";
import type { useQueryParams } from "../../monitoring/queryState";

/** Turns links to the former dashboards, and shared links, into this page. */
export function useFormerLinks({
  changeParams,
  go,
  params,
  setScope,
}: {
  changeParams: ReturnType<typeof useQueryParams>[1];
  go: ReturnType<typeof useNavigation>["go"];
  params: URLSearchParams;
  setScope: (expression: string) => void;
}) {
  useEffect(() => {
    const former = readFormerLink(params);
    if (former?.home) {
      go("Home", undefined, { replace: true });
      return;
    }
    const scope = former?.scope ?? params.get("scope");
    if (scope !== null && scope !== undefined) setScope(scope);
    if (former || params.has("scope")) {
      changeParams({ ...former?.patch, scope: null }, { replace: true });
    }
  }, [changeParams, go, params, setScope]);
}
