import { useMemo } from "react";
import { useConsole } from "../../console/ConsoleContext";

/**
 * The servers chosen in the sidebar, or null while all are shown. A tunnel
 * belongs to the choice when either of its servers does.
 */
export function useScopedServers(): ReadonlySet<string> | null {
  const { scope } = useConsole();
  return useMemo(
    () =>
      scope.active ? new Set(scope.agents.map((agent) => agent.id)) : null,
    [scope.active, scope.agents],
  );
}
