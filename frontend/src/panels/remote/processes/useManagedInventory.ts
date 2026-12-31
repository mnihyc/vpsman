import { useCallback, useEffect, useRef, useState } from "react";
import { apiPost } from "../../../api";
import { useConsole } from "../../../console/ConsoleContext";
import { FLEET_DETAIL_LIMIT } from "../../../constants";
import { errorText } from "../../../errorText";
import type { ProcessSupervisorInventoryRecord } from "../../../types";

type Page = {
  checked: Record<string, string>;
  unavailable?: Record<string, string>;
  processes: ProcessSupervisorInventoryRecord[];
};

type Reading = {
  key: string;
  rows: ProcessSupervisorInventoryRecord[];
  checkedAt: string[];
  unavailable: string[];
  error: string | null;
};

/** Read the latest reports for the actual servers in view. The endpoint
 * accepts one fleet batch at a time. Keep reading until every selected
 * server has been included, even on a large fleet. */
export function useManagedInventory(clientId: string | null) {
  const { dashboard, permissions, scope } = useConsole();
  const { apiToken, documentVisible, operator } = dashboard;
  const ids = clientId
    ? [clientId]
    : scope.agents.map((agent) => agent.id).sort();
  const selection = JSON.stringify(ids);
  const key = JSON.stringify([
    apiToken?.epoch,
    operator?.id,
    permissions.readJobDetails,
    selection,
  ]);
  const [reading, setReading] = useState<Reading | null>(null);
  const [pending, setPending] = useState(false);
  const currentKey = useRef(key);
  currentKey.current = key;
  const active = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    if (
      !apiToken ||
      !permissions.readJobDetails ||
      !documentVisible ||
      currentKey.current !== key
    )
      return;
    active.current?.abort();
    const turn = new AbortController();
    active.current = turn;
    setPending(true);
    try {
      const current = JSON.parse(selection) as string[];
      const rows: ProcessSupervisorInventoryRecord[] = [];
      const checkedAt: string[] = [];
      const unavailable: string[] = [];
      for (let i = 0; i < current.length; i += FLEET_DETAIL_LIMIT) {
        const client_ids = current.slice(i, i + FLEET_DETAIL_LIMIT);
        const page = await apiPost<Page>(
          "/api/v1/process-supervisor/inventory",
          apiToken,
          { client_ids },
          turn.signal,
        );
        if (turn.signal.aborted) return;
        const requested = new Set(client_ids);
        if (
          !Array.isArray(page.processes) ||
          !page.checked ||
          page.processes.some((row) => !requested.has(row.client_id)) ||
          Object.keys(page.checked).some((id) => !requested.has(id)) ||
          Object.keys(page.unavailable ?? {}).some((id) => !requested.has(id))
        ) {
          throw new Error(
            "The control plane returned an unexpected process report.",
          );
        }
        for (const row of page.processes) rows.push(row);
        checkedAt.push(...Object.values(page.checked));
        unavailable.push(...Object.keys(page.unavailable ?? {}));
      }
      setReading({ key, rows, checkedAt, unavailable, error: null });
    } catch (failure) {
      if (!turn.signal.aborted)
        setReading((before) => ({
          key,
          error: errorText(failure),
          rows: before?.key === key ? before.rows : [],
          checkedAt: before?.key === key ? before.checkedAt : [],
          unavailable: [],
        }));
    } finally {
      if (!turn.signal.aborted) setPending(false);
    }
  }, [apiToken, permissions.readJobDetails, documentVisible, key, selection]);
  useEffect(() => {
    void load();
    return () => active.current?.abort();
  }, [load]);
  const shown = reading?.key === key ? reading : null;
  const rows = shown?.rows ?? [];
  const checkedAt = shown?.checkedAt ?? [];
  const latest = [...checkedAt, ...rows.map((row) => row.observed_at)].reduce<
    string | null
  >(
    (current, time) =>
      current === null || Date.parse(current) < Date.parse(time)
        ? time
        : current,
    null,
  );
  return {
    load,
    rows,
    unavailable: shown?.unavailable ?? [],
    allChecked: ids.length > 0 && checkedAt.length === ids.length,
    observedAt: latest,
    loading: !operator || (permissions.readJobDetails && (!shown || pending)),
    error:
      operator && !permissions.readJobDetails
        ? "Your account may not read the reports about managed processes."
        : (shown?.error ?? null),
  };
}
