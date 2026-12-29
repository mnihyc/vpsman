import { useEffect, useMemo, useRef, useState } from "react";
import { useConsole } from "../../../console/ConsoleContext";
import { errorText } from "../../../errorText";
import {
  parseLatestFileStatus,
  type FileOperationStatus,
} from "../../../fileBrowser";
import { useJobProgress } from "../../../hooks/useJobProgress";
import { targetIsFinal } from "../../../jobLabels";
import type { JobHistoryRecord, JobOutputRecord } from "../../../types";
import { loadAllOutputs } from "../remoteApi";
import type { FileAnswers } from "./compareFiles";

/** Several servers finish within moments; their answers are read together. */
const COLLECT_MS = 800;

/** The job itself, by its id alone, so that its address can be opened again. */
export function useJobRecord(jobId: string) {
  const { loadJob } = useConsole().dashboard;
  const [job, setJob] = useState<JobHistoryRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const load = useRef(loadJob);
  load.current = loadJob;
  useEffect(() => {
    let current = true;
    setError(null);
    load
      .current(jobId)
      .then((record) => current && setJob(record))
      .catch((problem: unknown) => current && setError(errorText(problem)));
    return () => {
      current = false;
    };
  }, [attempt, jobId]);
  return { error, job, retry: () => setAttempt((value) => value + 1) };
}

/** What every server has answered so far. */
export function useFileAnswers(job: JobHistoryRecord) {
  const { apiToken } = useConsole().dashboard;
  const progress = useJobProgress(job.id, job.target_count);
  const [outputs, setOutputs] = useState<JobOutputRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const done = progress.targets.filter((target) =>
    targetIsFinal(target.status),
  ).length;
  const session = useRef(apiToken);
  session.current = apiToken;
  useEffect(() => {
    if (done === 0) return undefined;
    let current = true;
    const timer = window.setTimeout(() => {
      loadAllOutputs(session.current, job.id, "status")
        .then((loaded) => {
          if (!current) return;
          setOutputs(loaded);
          setError(null);
        })
        .catch((problem: unknown) => current && setError(errorText(problem)));
    }, progress.finished ? 0 : COLLECT_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [done, job.id, progress.finished]);

  const answers: FileAnswers = useMemo(() => {
    const byServer = new Map<string, JobOutputRecord[]>();
    for (const output of outputs) {
      const known = byServer.get(output.client_id);
      if (known) known.push(output);
      else byServer.set(output.client_id, [output]);
    }
    const parsed = new Map<string, FileOperationStatus>();
    for (const [clientId, own] of byServer) {
      const status = parseLatestFileStatus(own, job.command_type);
      if (status) parsed.set(clientId, status);
    }
    return parsed;
  }, [job.command_type, outputs]);

  return {
    answers,
    error: error ?? progress.error,
    finished: progress.finished,
    targets: progress.targets,
  };
}
