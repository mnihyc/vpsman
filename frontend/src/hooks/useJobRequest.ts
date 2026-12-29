import { useCallback } from "react";
import { useConsole } from "../console/ConsoleContext";
import { storedOperation } from "../operationText";
import type { JobOperation } from "../types";

/** Requests do not change once a job exists, so each is read once. */
const kept = new Map<string, Promise<JobOperation | null>>();
const KEPT_AT_MOST = 300;
let keptFor: string | null = null;

/**
 * Reads what a job was asked to do. Null when the control plane kept nothing.
 * Pass `keep: false` for requests that may contain whole files.
 */
export function useLoadJobRequest() {
  const { apiToken, loadJobRequest } = useConsole().dashboard;
  const session = apiToken?.epoch ?? null;
  return useCallback(
    (jobId: string, { keep }: { keep: boolean }) => {
      if (keptFor !== session) {
        kept.clear();
        keptFor = session;
      }
      const known = kept.get(jobId);
      if (known) return known;
      const read = loadJobRequest(jobId).then(({ operation }) =>
        storedOperation(operation),
      );
      if (keep) {
        kept.set(jobId, read);
        read.catch(() => kept.delete(jobId));
        const [oldest] = kept.keys();
        if (kept.size > KEPT_AT_MOST && oldest) kept.delete(oldest);
      }
      return read;
    },
    [loadJobRequest, session],
  );
}
