import { useEffect, useMemo, useState } from "react";
import { baseJobType } from "../jobLabels";
import { operationTitle, titleNeedsRequest } from "../operationText";
import type { JobHistoryRecord } from "../types";
import { useLoadJobRequest } from "./useJobRequest";

/** Requests read at the same time while a page of jobs is on screen. */
const AT_ONCE = 4;

/**
 * What the visible jobs ran, by job id. Reads nothing until it is enabled;
 * jobs whose type already says everything are left out.
 */
export function useJobTitles(
  jobs: readonly JobHistoryRecord[],
  enabled: boolean,
): ReadonlyMap<string, string> {
  const load = useLoadJobRequest();
  const [titles, setTitles] = useState<ReadonlyMap<string, string>>(new Map());
  const wanted = useMemo(
    () =>
      enabled
        ? jobs
            .filter((job) => titleNeedsRequest(baseJobType(job.command_type)))
            .map((job) => job.id)
            .join(" ")
        : "",
    [enabled, jobs],
  );
  useEffect(() => {
    if (!wanted) return undefined;
    const queue = wanted.split(" ");
    let current = true;
    async function readNext(): Promise<void> {
      const id = queue.shift();
      if (!id || !current) return;
      try {
        const operation = await load(id, { keep: true });
        if (current && operation) {
          setTitles((known) =>
            known.has(id)
              ? known
              : new Map(known).set(id, operationTitle(operation)),
          );
        }
      } catch {
        // The kind of job stays as the title.
      }
      return readNext();
    }
    for (let index = 0; index < AT_ONCE; index += 1) void readNext();
    return () => {
      current = false;
    };
  }, [load, wanted]);
  return titles;
}
