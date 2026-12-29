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
  {
    done,
    version,
    stream,
  }: { done: boolean; version: unknown; stream?: JobOutputRecord["stream"] },
): ServerOutput {
  const { apiToken, loadJobOutputs } = useConsole().dashboard;
  const load = useRef(loadJobOutputs);
  load.current = loadJobOutputs;
  // The same server can occur in two jobs opened consecutively.
  const key =
    clientId && JSON.stringify([apiToken?.epoch, jobId, clientId, stream]);
  const known = useRef(new Map<string, Read>());
  const reads = useRef(new LatestReadConsumer<void>());
  const [shown, setShown] = useState<{
    key: string;
    error: string | null;
    outputs: JobOutputRecord[];
  } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!clientId || !key) return undefined;
    const before = known.current.get(key);
    if (before) setShown({ key, error: null, outputs: before.outputs });
    if (before?.complete) return undefined;
    let current = true;
    void reads.current.enqueue(async () => {
      if (!current) return;
      try {
        const outputs = (await load.current(jobId, clientId, stream)).filter(
          (output) =>
            output.client_id === clientId &&
            (!stream || output.stream === stream),
        );
        known.current.set(key, {
          complete: done && outputs.some((output) => output.done),
          outputs,
        });
        if (current) setShown({ key, error: null, outputs });
      } catch (error) {
        if (!current) return;
        setShown({
          key,
          error: errorText(error),
          outputs: before?.outputs ?? [],
        });
      }
    });
    return () => {
      current = false;
    };
  }, [attempt, clientId, done, jobId, key, stream, version]);

  const own = shown && shown.key === key ? shown : null;
  return {
    error: own?.error ?? null,
    loading: clientId !== null && own === null,
    outputs: own?.outputs ?? [],
    retry: () => {
      if (key) known.current.delete(key);
      setShown(null);
      setAttempt((value) => value + 1);
    },
  };
}
