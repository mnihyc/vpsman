import { useEffect, useRef, useState } from "react";
import { LatestReadConsumer } from "../api";
import { useConsole } from "../console/ConsoleContext";
import { errorLine } from "../jobOutput";
import { mayExplain } from "../jobResults";
import type { JobTargetRecord } from "../types";

/** More new failures than this are read together instead of one by one. */
const ONE_BY_ONE = 4;

/**
 * Why servers failed, in their own words: one line of the error output of
 * each. A server that failed writes no more, so its output is read once.
 * Mount it once per job (`key={jobId}`).
 */
export function useErrorLines(
  jobId: string,
  targets: readonly JobTargetRecord[],
): ReadonlyMap<string, string> {
  const { loadJobOutputs } = useConsole().dashboard;
  const load = useRef(loadJobOutputs);
  load.current = loadJobOutputs;
  const reads = useRef(new LatestReadConsumer<void>());
  const read = useRef(new Set<string>());
  const [lines, setLines] = useState<ReadonlyMap<string, string>>(new Map());
  const failed = mayExplain(targets).sort().join("\n");

  useEffect(() => {
    let current = true;
    void reads.current.enqueue(async () => {
      const fresh = failed.split("\n").filter((id) => id && !read.current.has(id));
      if (!current || fresh.length === 0) return;
      try {
        const outputs =
          fresh.length > ONE_BY_ONE
            ? await load.current(jobId, undefined, "stderr")
            : (
                await Promise.all(
                  fresh.map((id) => load.current(jobId, id, "stderr")),
                )
              ).flat();
        const found = new Map<string, string>();
        for (const id of fresh) {
          read.current.add(id);
          const line = errorLine(outputs.filter((one) => one.client_id === id));
          if (line) found.set(id, line);
        }
        if (found.size > 0) setLines((known) => new Map([...known, ...found]));
      } catch {
        // The status and exit code still stand there; the result says more.
      }
    });
    return () => {
      current = false;
    };
  }, [failed, jobId]);

  return lines;
}
