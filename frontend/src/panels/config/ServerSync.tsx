import { useCallback, useEffect, useRef, useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { JobLink, useServers } from "../../console/navigation";
import { outputStreams } from "../../jobOutput";
import type { ConfigurationSourceView } from "../../types";
import { Button } from "../../ui/controls";
import { Status, Time } from "../../ui/display";
import { readAppliedSettings, type AppliedLine } from "../jobs/applyResult";
import { configErrorText } from "./configErrors";
import { hasPermission } from "../access/permissions";
import { JobWaits } from "./JobWaits";
import { useMayChange } from "./mayChange";
import { PresetChangeReview } from "./PresetChangeReview";
import { useRetrySettings } from "./useRetrySettings";
import { retryTarget, serverIsConnected, serverSync } from "./syncState";
import { usePresetChange } from "./usePresetChange";
import { savedNote, type ServerSettings } from "./useServerSettings";

/** The presets one server uses, and how the control plane compares it. */
export function useServerSources(clientId: string) {
  const {
    loadServerConfigurationSources,
    runtimeConfigApplyEvidenceAvailable: reportsKnown,
    runtimeConfigApplyStates,
  } = useConsole().dashboard;
  const [sources, setSources] = useState<ConfigurationSourceView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((current) => current + 1), []);
  useEffect(() => {
    let current = true;
    loadServerConfigurationSources(clientId)
      .then((rows) => {
        if (!current) return;
        setSources(rows);
        setError(null);
      })
      .catch((failure) => {
        if (current) setError(configErrorText(failure));
      });
    return () => {
      current = false;
    };
  }, [clientId, loadServerConfigurationSources, version]);

  const report = runtimeConfigApplyStates.find(
    (state) => state.client_id === clientId,
  );
  const reportedAt = reportsKnown ? (report?.updated_at ?? "never") : null;
  const lastReport = useRef(reportedAt);
  // Both are read when the page opens. A change that is confirmed between the
  // two answers would otherwise look as if it was still on its way.
  const outdated =
    sources[0]?.runtime_sync.state === "queued" &&
    reportsKnown &&
    report?.pending_status !== "queued";
  useEffect(() => {
    if (reportedAt === null) return;
    const before = lastReport.current;
    lastReport.current = reportedAt;
    // The first report is as old as the comparison, so it is no news.
    if ((before !== null && before !== reportedAt) || outdated) reload();
  }, [outdated, reload, reportedAt]);
  return { error, reload, sources };
}

/** Whether the server runs what is saved, and what keeps it from doing so. */
export function ServerSync({
  clientId,
  onSent,
  settings,
  sources,
  unreadable,
}: {
  clientId: string;
  onSent: () => void;
  settings: ServerSettings;
  sources: readonly ConfigurationSourceView[];
  /** The comparison could not be read. */
  unreadable: boolean;
}) {
  const { dashboard } = useConsole();
  const status = useServers().byId.get(clientId)?.status;
  const applied =
    dashboard.runtimeConfigApplyStates.find(
      (state) => state.client_id === clientId,
    ) ?? settings.workspace?.apply_state;
  const look = serverSync({
    applied,
    serverStatus: status,
    sync: sources[0]?.runtime_sync,
    unreadable,
  });
  // An open terminal, for example, makes everything else wait.
  const canReadJobs = hasPermission(
    dashboard.operator?.scopes ?? [],
    "jobs:read",
  );
  const waitingJob =
    canReadJobs &&
    look.state === "sending" &&
    serverIsConnected(status) &&
    applied?.pending_status === "queued"
      ? applied.pending_job_id
      : null;
  const mayChange = useMayChange();
  const recovery = useRetrySettings();
  const failed = look.state === "failed" ? retryTarget(applied) : null;
  const again = usePresetChange(onSent);
  const explicit = sources.find(
    (source) => source.selection_origin === "explicit_override",
  );
  const savedDocument = settings.workspace?.saved_override.exists ?? false;
  const failedJob =
    canReadJobs && look.state === "failed" ? applied?.pending_job_id : null;
  const note = settings.workspace && savedNote(settings.workspace);
  return (
    <div className="cfgSync">
      <Status pulse={look.state === "sending"} tone={look.tone}>
        {look.label}
      </Status>
      {look.detail && <span>{look.detail}</span>}
      {!look.detail && applied?.applied_at && (
        <span className="muted">
          Last sent <Time value={applied.applied_at} />
        </span>
      )}
      {note && <span className="muted">Note: {note}</span>}
      {failedJob && <JobLink id={failedJob}>Open job</JobLink>}
      {failed && recovery.canChange && (
        <Button
          disabledReason={
            settings.changed
              ? "Save or discard this draft before retrying the saved settings."
              : recovery.unavailable([failed])
          }
          onClick={() => void recovery.retry([failed], onSent)}
          size="sm"
        >
          Retry failed
        </Button>
      )}
      {look.state === "outdated" &&
        mayChange &&
        (explicit || savedDocument) &&
        !settings.changed && (
          <Button
            busy={again.reviewing || settings.reviewing}
            onClick={() => {
              if (savedDocument) settings.sendAgain();
              else if (explicit) {
                void again.open(
                  {
                    behavior: explicit.behavior,
                    clientIds: [clientId],
                    presetId: explicit.effective_preset_id,
                  },
                  { again: true },
                );
              }
            }}
            size="sm"
          >
            Send again
          </Button>
        )}
      {again.reviewError && (
        <span className="fieldError" role="alert">
          {again.reviewError}
        </span>
      )}
      {waitingJob && (
        <JobWaits clientId={clientId} jobId={waitingJob} key={waitingJob} />
      )}
      {failedJob && (
        <FailedParts clientId={clientId} jobId={failedJob} key={failedJob} />
      )}
      <PresetChangeReview flow={again} />
    </div>
  );
}

/**
 * A server keeps new settings even when a tunnel or port forwarding does not
 * work with them. Which one it was is only written in the job's result.
 */
function FailedParts({ clientId, jobId }: { clientId: string; jobId: string }) {
  const { loadJobOutputs } = useConsole().dashboard;
  const [lines, setLines] = useState<readonly AppliedLine[]>([]);
  useEffect(() => {
    let current = true;
    loadJobOutputs(jobId, clientId)
      .then((outputs) => {
        const result = outputStreams(outputs).find(({ id }) => id === "status");
        const read = result && readAppliedSettings(result.text);
        if (current && read) {
          setLines(
            read.lines.filter(({ tone }) => tone === "bad" || tone === "warn"),
          );
        }
      })
      // The link to the job stays, and says the same there.
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [clientId, jobId, loadJobOutputs]);
  if (lines.length === 0) return null;
  return (
    <ul aria-label="What did not work" className="cfgFailed">
      {lines.map((line, index) => (
        <li key={index}>
          <strong>{line.subject}</strong> {line.detail}
        </li>
      ))}
    </ul>
  );
}
