import { useEffect, useRef, useState } from "react";
import { LatestReadConsumer } from "../api";
import { useConsole } from "../console/ConsoleContext";
import { errorText } from "../errorText";
import type { JobOutputRecord } from "../types";

export type ServerOutput = {
  error: string | null;
  /** Nothing has been read yet for this server. */
  loading: boolean;
  outputs: JobOutputRecord[];
  retry: () => void;
};

type Read = { complete: boolean; outputs: JobOutputRecord[] };

/**
 * The output of one server in one job. It is read again when `version`
 * changes, until the server is done; servers looked at before stay in memory.
 */
export function useServerOutput(
  jobId: string,
  clientId: string | null,
  { done, version }: { done: boolean; version: unknown },
): ServerOutput {
  const { loadJobOutputs } = useConsole().dashboard;
  const load = useRef(loadJobOutputs);
  load.current = loadJobOutputs;
  const known = useRef(new Map<string, Read>());
  const reads = useRef(new LatestReadConsumer<void>());
  const [shown, setShown] = useState<{
    clientId: string;
    error: string | null;
    outputs: JobOutputRecord[];
  } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!clientId) return undefined;
    const before = known.current.get(clientId);
    if (before) setShown({ clientId, error: null, outputs: before.outputs });
    if (before?.complete) return undefined;
    let current = true;
    void reads.current.enqueue(async () => {
      if (!current) return;
      try {
        const outputs = (await load.current(jobId, clientId)).filter(
          (output) => output.client_id === clientId,
        );
        known.current.set(clientId, {
          complete: done && outputs.some((output) => output.done),
          outputs,
        });
        if (current) setShown({ clientId, error: null, outputs });
      } catch (error) {
        if (!current) return;
        setShown({
          clientId,
          error: errorText(error),
          outputs: before?.outputs ?? [],
        });
      }
    });
    return () => {
      current = false;
    };
  }, [attempt, clientId, done, jobId, version]);

  const own = shown && shown.clientId === clientId ? shown : null;
  return {
    error: own?.error ?? null,
    loading: clientId !== null && own === null,
    outputs: own?.outputs ?? [],
    retry: () => setAttempt((value) => value + 1),
  };
}
