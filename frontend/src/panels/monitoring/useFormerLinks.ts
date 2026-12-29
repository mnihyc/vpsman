import { useEffect } from "react";
import type { useNavigation } from "../../console/navigation";
import { exactServerExpression } from "../../serverChoice";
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
    const kind = params.get("scope_kind");
    const id = params.get("scope_value");
    const snapshot =
      former?.home || params.get("dashboard") === "group_posture";
    if (former?.home && params.size === 1) {
      go("Home", undefined, { replace: true });
      return;
    }
    const scope =
      kind === "client" && id
        ? exactServerExpression([id])
        : kind === "all"
          ? ""
          : (former?.scope ?? params.get("scope"));
    if (scope !== null && scope !== undefined) setScope(scope);
    if (former || params.has("scope")) {
      changeParams(
        {
          ...former?.patch,
          scope: null,
          ...(snapshot
            ? { snapshot: params.get("group_by") ?? "providers" }
            : {}),
        },
        { replace: true },
      );
    }
  }, [changeParams, go, params, setScope]);
}
