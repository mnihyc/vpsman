import { useEffect, useRef, useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { JobLink, useServers } from "../../console/navigation";
import { DEFAULT_MAX_JOB_TIMEOUT_SECS } from "../../jobMaxTimeout";
import { serverReach } from "../../runTargets";
import type { JsonValue } from "../../types";
import { Button } from "../../ui/controls";
import { Notice } from "../../ui/display";
import { Dialog } from "../../ui/overlays";
import {
  runServerJob,
  ServerJobAbandoned,
  ServerJobError,
} from "../remote/serverJob";
import { useWaitingJobs } from "../remote/waitingJobs";
import { agentValueText, settingName } from "./agentSettings";
import { ChangeList } from "./ChangeList";
import { configErrorText } from "./configErrors";
import { JobWaits } from "./JobWaits";
import {
  liveConfigFromOutputs,
  liveDifferences,
  type LiveDifference,
} from "./savedChanges";

type Comparison = { differences: LiveDifference[]; jobId: string };

/** Asks the server itself what it runs and compares that with what is saved. */
export function useComparison(clientId: string) {
  const { dashboard } = useConsole();
  const [busy, setBusy] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [result, setResult] = useState<Comparison | null>(null);
  const [error, setError] = useState<{ jobId?: string; text: string } | null>(
    null,
  );
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  /** `saved` is what the server should run, without unsaved edits. */
  async function compare(saved: JsonValue) {
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true);
    setError(null);
    try {
      const { job } = await runServerJob(
        {
          createJob: dashboard.createJob,
          loadJobTargets: dashboard.loadJobTargets,
        },
        {
          clientId,
          confirmed: false,
          forceUnprivileged: true,
          maxTimeoutSecs: DEFAULT_MAX_JOB_TIMEOUT_SECS,
          operation: { type: "config_read" },
          privilegeMaterial: null,
        },
        {
          onStarted: (started) => setJobId(started.job_id),
          signal: controller.signal,
        },
      );
      const live = liveConfigFromOutputs(
        await dashboard.loadJobOutputs(job.job_id),
      );
      if (controller.signal.aborted) return;
      setResult({
        differences: liveDifferences(live, saved),
        jobId: job.job_id,
      });
    } catch (failure) {
      if (failure instanceof ServerJobAbandoned || controller.signal.aborted) {
        return;
      }
      setError({
        jobId: failure instanceof ServerJobError ? failure.jobId : undefined,
        text: configErrorText(failure),
      });
    } finally {
      if (!controller.signal.aborted) {
        setBusy(false);
        setJobId(null);
      }
    }
  }

  return {
    busy,
    clientId,
    close: () => {
      setResult(null);
      setError(null);
    },
    compare,
    error,
    /** Present from the moment the server was asked until it has answered. */
    jobId,
    result,
    /** Forgets about the answer. The server still reads its settings later. */
    stop: () => {
      abort.current?.abort();
      setBusy(false);
      setJobId(null);
    },
  };
}

export type ComparisonFlow = ReturnType<typeof useComparison>;

export function CompareWithServer({
  flow,
  wanted,
}: {
  flow: ComparisonFlow;
  wanted: JsonValue;
}) {
  const { permissions } = useConsole();
  const { byId, name } = useServers();
  const { busy, clientId, close, error, result } = flow;
  const server = byId.get(clientId);
  const reach = server ? serverReach(server) : "revoked";
  return (
    <>
      <Button
        busy={busy}
        disabledReason={
          !permissions.runJobs
            ? "Your account may not run jobs"
            : reach === "ready"
              ? null
              : "Only possible while the server is connected"
        }
        onClick={() => void flow.compare(wanted)}
        tooltip="Reads what the server runs right now"
      >
        Compare with the server
      </Button>
      <Dialog
        footer={
          <Button onClick={close} variant="primary">
            Close
          </Button>
        }
        onClose={close}
        open={Boolean(result ?? error)}
        size="lg"
        title={`What ${name(clientId)} runs`}
      >
        {error && (
          <Notice title="The server could not be read" tone="bad">
            {error.text}{" "}
            {error.jobId && <JobLink id={error.jobId}>Open job</JobLink>}
          </Notice>
        )}
        {result && result.differences.length === 0 && (
          <Notice title="It runs exactly the saved settings" tone="ok">
            <JobLink id={result.jobId}>Open job</JobLink>
          </Notice>
        )}
        {result && result.differences.length > 0 && (
          <>
            <Notice
              title={
                result.differences.length === 1
                  ? "One setting is different on the server"
                  : `${result.differences.length} settings are different on the server`
              }
              tone="warn"
            >
              The list shows the value on the server, then the saved one.{" "}
              <JobLink id={result.jobId}>Open job</JobLink>
            </Notice>
            <ChangeList
              items={result.differences.map((difference) => ({
                after: agentValueText(difference.path, difference.wanted),
                before: agentValueText(difference.path, difference.live),
                id: difference.path,
                name: settingName(difference.path),
              }))}
              label="Different settings"
            />
          </>
        )}
      </Dialog>
    </>
  );
}

/** Whether the server is busy with something else and answers only later. */
export function useComparisonWaits({ jobId }: ComparisonFlow): boolean {
  const waiting = useWaitingJobs();
  return jobId !== null && waiting.has(jobId);
}

/** Says why the answer takes long. A free server answers within seconds. */
export function ComparisonWaits({ flow }: { flow: ComparisonFlow }) {
  const { clientId, jobId, stop } = flow;
  if (!jobId) return null;
  return (
    <Notice
      action={
        <Button onClick={stop} size="sm">
          Stop waiting
        </Button>
      }
      title="The comparison waits for the server"
      tone="info"
    >
      <JobWaits clientId={clientId} jobId={jobId} />
    </Notice>
  );
}
