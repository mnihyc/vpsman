import { useEffect, useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import type { JobHistoryRecord, JobTargetRecord } from "../../types";

/**
 * How each of these jobs ended on one server, by job id. A job on many servers
 * says nothing about this one, so its result is read separately. Reads nothing
 * without a server.
 */
export function useServerResults(
  jobs: readonly JobHistoryRecord[],
  clientId: string | null,
): ReadonlyMap<string, JobTargetRecord> {
  const { loadExactJobTargetStatuses } = useConsole().dashboard;
  const [results, setResults] = useState<ReadonlyMap<string, JobTargetRecord>>(
    new Map(),
  );
  useEffect(() => {
    if (!clientId || jobs.length === 0) return undefined;
    let current = true;
    loadExactJobTargetStatuses(
      jobs.map((job) => ({ client_id: clientId, job_id: job.id })),
    )
      .then((targets) => {
        if (current) {
          setResults(new Map(targets.map((target) => [target.job_id, target])));
        }
      })
      .catch(() => {
        // The next refresh of the list reads them again.
      });
    return () => {
      current = false;
    };
  }, [clientId, jobs, loadExactJobTargetStatuses]);
  return results;
}
