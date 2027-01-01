import { Download } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { OutputViewer } from "../../components/OutputViewer";
import { LazyDetails } from "../../components/RequestDetails";
import { useConsole } from "../../console/ConsoleContext";
import { RouteButton, ServerLink, useServers } from "../../console/navigation";
import { errorText } from "../../errorText";
import { parseLatestFileStatus } from "../../fileBrowser";
import { useServerOutput } from "../../hooks/useServerOutput";
import { structuredResult } from "../../jobData";
import {
  baseJobType,
  durationText,
  targetIsFinal,
  targetDetail,
  targetStatusLook,
} from "../../jobLabels";
import { outputStreams, type OutputStream } from "../../jobOutput";
import { serverReach } from "../../runTargets";
import { saveBlob } from "../../saveBlob";
import type { JobHistoryRecord, JobTargetRecord } from "../../types";
import { Button } from "../../ui/controls";
import {
  CopyValue,
  Facts,
  LoadingRows,
  Notice,
  Status,
  Time,
} from "../../ui/display";
import { formatFullTime } from "../../utils";
import { AgentUpdateResult, readAgentUpdate } from "./AgentUpdateResult";
import { AppliedSettings } from "./AppliedSettings";
import { readAppliedSettings } from "./applyResult";
import { ResultData } from "./ResultData";
import { secondsTaken } from "./targetFacts";
import { hasPermission } from "../access/permissions";
import { restoreAddress } from "../../backups/restoreHistory";

type Download = "combined" | "stderr" | "stdout";

/** What one server did in a job, and everything it wrote. */
export function ServerResult({
  children,
  footer,
  job,
  named = true,
  target,
}: {
  /** What it waits for, while there is nothing else to say. */
  children?: ReactNode;
  /**
   * Details of the job, when this server is the whole job. The page already
   * says how it ended, so only the reason is left to say here.
   */
  footer?: ReactNode;
  job: JobHistoryRecord;
  /** False where the server's name already is the title above. */
  named?: boolean;
  target: JobTargetRecord;
}) {
  const { id: jobId, command_type: command } = job;
  const {
    dashboard,
    permissions: { readJobDetails },
  } = useConsole();
  const { byId, name } = useServers();
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const { client_id: clientId, status } = target;
  useEffect(() => setProblem(null), [clientId]);
  const done = targetIsFinal(status);
  const { error, loading, outputs, retry } = useServerOutput(
    jobId,
    readJobDetails ? clientId : null,
    {
      done,
      version: target,
    },
  );
  const server = byId.get(clientId);
  const offline = server !== undefined && serverReach(server) === "offline";
  const look = targetStatusLook(status, { offline });
  const reason = targetDetail(target);
  const streams = useMemo(
    () =>
      outputStreams(outputs).map((stream) => {
        const update =
          stream.id === "status" ? readAgentUpdate(command, stream.text) : null;
        return {
          ...stream,
          applied: readAppliedSettings(stream.text),
          update,
          result: structuredResult(stream.text, update ? "events" : "table"),
        };
      }),
    [command, outputs],
  );
  const file = parseLatestFileStatus(outputs, "file_download");
  const hasFile =
    file?.type === "file_download" &&
    (file.status ?? "completed") === "completed" &&
    streams.some(({ complete, id }) => id === "stdout" && complete);
  const shortJob = jobId.slice(0, 8);

  async function download(what: Download) {
    setProblem(null);
    try {
      saveBlob(
        await dashboard.downloadJobOutputStream(jobId, clientId, what),
        `job-output-${shortJob}-${name(clientId)}-${what}.bin`,
      );
    } catch (failure) {
      setProblem(errorText(failure));
    }
  }

  async function saveFile() {
    setProblem(null);
    setSaving(true);
    try {
      saveBlob(
        await dashboard.downloadFileDownloadForClient(jobId, clientId),
        (file?.type === "file_download" && file.filename) ||
          `file-${shortJob}-${name(clientId)}.bin`,
      );
    } catch (failure) {
      setProblem(errorText(failure));
    } finally {
      setSaving(false);
    }
  }

  const downloadable = streams.filter(
    ({ complete, id }) => complete && (id === "stdout" || id === "stderr"),
  );
  const removed = streams.some(
    ({ complete, id }) => !complete && (id === "stdout" || id === "stderr"),
  );
  const took = secondsTaken(target);
  const facts = [
    reason,
    // A failure without another reason already is its exit code.
    target.exit_code !== null &&
      reason !== `Exit code ${target.exit_code}` &&
      `Exit code ${target.exit_code}`,
    // The page of a job on one server says how long it took.
    !footer && took !== null && `took ${durationText(took)}`,
  ].filter(Boolean);
  return (
    <section aria-label={`Result on ${name(clientId)}`} className="jobResult">
      <header>
        {named && (
          <h2>
            <ServerLink id={clientId} />
          </h2>
        )}
        {!footer && (
          <Status pulse={look.active} tone={look.tone}>
            {look.label}
          </Status>
        )}
        <span className="muted">
          {facts.join(", ")}
          {!footer && target.started_at && (
            <>
              {facts.length > 0 ? ", started " : "Started "}
              <Time value={target.started_at} />
            </>
          )}
        </span>
        <div className="btnRow">
          {["restore", "restore_rollback"].includes(baseJobType(command)) &&
            hasPermission(dashboard.operator?.scopes ?? [], "backups:read") && (
              <RouteButton {...restoreAddress(jobId, clientId)} size="sm">
                {baseJobType(command) === "restore" ? "Restore report" : "Undo report"}
              </RouteButton>
            )}
          {hasFile && (
            <Button
              busy={saving}
              icon={Download}
              onClick={() => void saveFile()}
              size="sm"
            >
              Save file
            </Button>
          )}
          {downloadable.length > 1 && !removed && (
            <Button
              icon={Download}
              onClick={() => void download("combined")}
              size="sm"
            >
              Output and errors
            </Button>
          )}
        </div>
      </header>
      {problem && (
        <Notice onDismiss={() => setProblem(null)} tone="bad">
          {problem}
        </Notice>
      )}
      {error && (
        <Notice
          action={
            <Button onClick={retry} size="sm">
              Try again
            </Button>
          }
          tone="bad"
        >
          {error}
        </Notice>
      )}
      {loading && !error ? (
        <LoadingRows label="Loading output" />
      ) : (
        <OutputViewer
          empty={
            !readJobDetails ? (
              "Your account can see job status and exit codes. Reading the output requires job details access."
            ) : done ? (
              "It wrote nothing."
            ) : offline && status === "dispatching" ? (
              "The command is sent as soon as the server connects again."
            ) : (
              <>
                Nothing yet. Output appears here as it arrives.
                {children}
              </>
            )
          }
          // Why it failed is what people came for.
          first={look.tone === "bad" ? "stderr" : undefined}
          label={`Output of ${name(clientId)}`}
          streams={streams.map((stream) => ({
            content: stream.result && (
              <ResultData result={stream.result}>
                {stream.update ? (
                  <AgentUpdateResult receipt={stream.update} target={target} />
                ) : (
                  stream.applied && (
                    <AppliedSettings settings={stream.applied} />
                  )
                )}
              </ResultData>
            ),
            id: stream.id,
            label: stream.label,
            note: stream.note,
            onDownload: downloads(stream)
              ? () => download(stream.id as Download)
              : undefined,
            text: stream.text,
          }))}
        />
      )}
      <footer>
        {footer}
        <LazyDetails label="About this result">
          {() => <TargetFacts target={target} />}
        </LazyDetails>
      </footer>
    </section>
  );
}

function downloads({ complete, id }: OutputStream): boolean {
  return complete && (id === "stdout" || id === "stderr");
}

function TargetFacts({ target }: { target: JobTargetRecord }) {
  const message = target.message?.trim();
  return (
    <Facts
      items={[
        {
          label: "Server ID",
          value: <CopyValue label="server ID" value={target.client_id} />,
        },
        target.exit_code !== null && {
          label: "Exit code",
          value: target.exit_code,
        },
        message
          ? {
              label: "Message",
              value: <code className="jobRaw">{message}</code>,
            }
          : null,
        {
          label: "Started",
          value: target.started_at
            ? formatFullTime(target.started_at)
            : "Not started",
        },
        target.deadline_at && !target.completed_at
          ? {
              label: "Given up at",
              value: formatFullTime(target.deadline_at),
            }
          : null,
        target.completed_at
          ? { label: "Ended", value: formatFullTime(target.completed_at) }
          : null,
      ]}
    />
  );
}
