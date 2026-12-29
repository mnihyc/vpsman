import { useMemo } from "react";
import { useConsole } from "./ConsoleContext";

/** An empty filter result includes no servers. Null means the whole fleet. */
export function useScopedServers(): ReadonlySet<string> | null {
  const { scope } = useConsole();
  return useMemo(
    () =>
      scope.active ? new Set(scope.agents.map((agent) => agent.id)) : null,
    [scope.active, scope.agents],
  );
}

/** New work can start with the operator's current selector. Explicit
 * selections and the saved values of an edit or copy take precedence. */
export function useInitialServers(): string | undefined {
  const { scope } = useConsole();
  return scope.active ? scope.fleetQuery.trim() : undefined;
}

/** Find assignments by their actual saved members. Filtering the list must
 * never rewrite a schedule, share or probe to include only the visible subset. */
export function useScopedAssignments<T extends { target_client_ids: string[] }>(
  records: T[],
) {
  const selected = useScopedServers();
  return useMemo(() => {
    if (!selected) return { rows: records, empty: false, mixed: false };
    const rows = records.filter((record) =>
      record.target_client_ids.some((id) => selected.has(id)),
    );
    return {
      rows,
      empty: records.length > 0 && rows.length === 0,
      mixed: rows.some((record) =>
        record.target_client_ids.some((id) => !selected.has(id)),
      ),
    };
  }, [selected, records]);
}
