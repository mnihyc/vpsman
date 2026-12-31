import { useEffect, useState, type ReactNode } from "react";
import { UNDO_MAX_FILES } from "../../../backups/restore";
import type {
  RestoreOutcome,
  UndoOutcome,
} from "../../../backups/restoreOutcome";
import { useConsole } from "../../../console/ConsoleContext";
import { ToolLink } from "../../remote/ToolLink";
import { JobLink, RouteLink, useServers } from "../../../console/navigation";
import { Button } from "../../../ui/controls";
import {
  CodeBlock,
  CopyValue,
  Dot,
  Meter,
  Time,
  type Tone,
} from "../../../ui/display";
import { useTransferLook } from "../../remote/transfers/useTransfers";
import type { Restore, StepRun } from "./useRestore";

/** Usually a server takes a job within a second or two. */
const USUAL_START_MS = 15_000;

/** The three steps of a restore and how far each of them is. */
export function RestoreSteps({
  onCopyAgain,
  onUndo,
  restore,
  serverId,
}: {
  /** Null while another step is running or once the restore is done. */
  onCopyAgain: (() => void) | null;
  onUndo: () => void;
  restore: Restore;
  serverId: string;
}) {
  return (
    <ol aria-label="Steps" className="bakSteps">
      <CopyStep
        onCopyAgain={onCopyAgain}
        restore={restore}
        serverId={serverId}
      />
      <TestStep restore={restore} />
      <RestoreStep onUndo={onUndo} restore={restore} serverId={serverId} />
    </ol>
  );
}

/** A tone means that something has happened; without one the step is ahead. */
function Step({
  children,
  title,
  tone,
}: {
  children: ReactNode;
  title: string;
  tone: Tone | null;
}) {
  return (
    <li data-tone={tone ?? undefined}>
      <Dot pulse={tone === "info"} tone={tone ?? "off"} />
      <div>
        <strong>{title}</strong>
        <div aria-live="polite">{children}</div>
      </div>
    </li>
  );
}

function CopyStep({
  onCopyAgain,
  restore: { copy, copying, problem, receipt, stopCopying, waiting },
  serverId,
}: {
  onCopyAgain: (() => void) | null;
  restore: Restore;
  serverId: string;
}) {
  const { name } = useServers();
  const look = useTransferLook();
  const late = useTimePassed(copying?.startedAt ?? null, USUAL_START_MS);
  const title = `Copy the file to ${name(serverId)}`;
  if (copying) {
    const { doneBytes, jobId, sizeBytes } = copying;
    return (
      <Step title={title} tone="info">
        <span className="bakProgress">
          <Meter
            label="Copied"
            tone="accent"
            value={sizeBytes ? (doneBytes / sizeBytes) * 100 : 0}
          />
          <span>{look(copying).detail ?? "Starting"}</span>
          <Button onClick={stopCopying} size="sm" variant="link">
            Stop
          </Button>
        </span>
        {late && doneBytes === 0 && jobId && (
          <p>
            {name(serverId)} has not started with it yet.{" "}
            <JobLink id={jobId}>Open job</JobLink>
          </p>
        )}
      </Step>
    );
  }
  if (waiting) {
    return (
      <Step title={title} tone="info">
        {waiting === "fetch"
          ? "Fetching it from the control plane"
          : "Copied. Waiting for the control plane to confirm it"}
      </Step>
    );
  }
  if (problem?.step === "copy") {
    return (
      <Step title={title} tone="bad">
        <span role="alert">{problem.text}</span>
      </Step>
    );
  }
  if (receipt.checking) {
    return (
      <Step title={title} tone="info">
        Checking for a matching copy on {name(serverId)}
      </Step>
    );
  }
  if (receipt.error) {
    return (
      <Step title={title} tone="warn">
        Could not check for a copy. {receipt.error}{" "}
        <Button size="sm" variant="link" onClick={receipt.retry}>
          Check again
        </Button>
      </Step>
    );
  }
  if (copy) {
    return (
      <Step title={title} tone="ok">
        Copied <Time value={copy.observedAt} /> to <code>{copy.path}</code>{" "}
        {onCopyAgain && (
          <Button onClick={onCopyAgain} size="sm" variant="link">
            Copy again
          </Button>
        )}
      </Step>
    );
  }
  return (
    <Step title={title} tone={null}>
      Into /tmp, readable by root only
    </Step>
  );
}

function TestStep({ restore: { problem, test } }: { restore: Restore }) {
  const title = test ? "Test" : "Test (optional)";
  if (test?.running) {
    return (
      <Step title={title} tone="info">
        Checking the file on the server. <JobOf run={test} />
      </Step>
    );
  }
  if (test?.outcome?.kind === "tested") {
    const { files } = test.outcome;
    return (
      <Step title={title} tone="ok">
        Passed: {fileCount(files)} would be restored.
        {files > UNDO_MAX_FILES &&
          ` With more than ${UNDO_MAX_FILES} files the restore cannot be undone from here.`}
      </Step>
    );
  }
  const failure = test
    ? (test.problem ?? "The server did not report a result")
    : problem?.step === "test"
      ? problem.text
      : null;
  if (failure) {
    return (
      <Step title={title} tone="bad">
        <span role="alert">{failure}</span> <JobOf run={test} />
      </Step>
    );
  }
  return (
    <Step title={title} tone={null}>
      Reads the file on the server and changes nothing
    </Step>
  );
}

function RestoreStep({
  onUndo,
  restore: { restored, undone },
  serverId,
}: {
  onUndo: () => void;
  restore: Restore;
  serverId: string;
}) {
  const title = "Restore";
  if (!restored) {
    return (
      <Step title={title} tone={null}>
        Writes the files to the destination after you confirm
      </Step>
    );
  }
  if (restored.running) {
    return (
      <Step title={title} tone="info">
        Restoring. It goes on when you leave this page. <JobOf run={restored} />
      </Step>
    );
  }
  const { outcome } = restored;
  return (
    <Step
      title={title}
      tone={
        outcome?.kind !== "restored"
          ? "bad"
          : outcome.failedCommand
            ? "warn"
            : "ok"
      }
    >
      <RestoreResult
        onUndo={onUndo}
        run={restored}
        serverId={serverId}
        undone={!!undone?.running || undone?.outcome?.remaining === 0}
      />
      {undone && <UndoResult run={undone} />}
    </Step>
  );
}

/** What a finished restore has done, and the way back. */
export function RestoreResult({
  onUndo,
  run,
  serverId,
  undone,
  includeJobLink = true,
}: {
  onUndo: () => void;
  run: StepRun<RestoreOutcome>;
  serverId: string;
  /** Taking it back has begun, so the folder is no longer the point. */
  undone: boolean;
  includeJobLink?: boolean;
}) {
  const { permissions } = useConsole();
  const { outcome, problem } = run;
  if (outcome?.kind !== "restored") {
    return (
      <>
        <span role="alert">
          {problem ?? "The server did not report a result"}
        </span>{" "}
        {includeJobLink && <JobOf run={run} />}
      </>
    );
  }
  const { failedCommand, files, folder, undoable } = outcome;
  return (
    <div className="bakResult">
      <span role={failedCommand ? "alert" : undefined}>
        {fileCount(files)} restored
        {failedCommand
          ? `, but the command afterwards ${failedCommand.how}.`
          : "."}{" "}
        {includeJobLink && <JobOf run={run} />}
      </span>
      {outcome.incompleteReport && (
        <span>
          The file report is incomplete. Undo requires the complete file list.
        </span>
      )}
      {!outcome.incompleteReport &&
        files > 0 &&
        files <= UNDO_MAX_FILES &&
        !undoable && (
          <span>The agent did not provide an undo list for this restore.</span>
        )}
      {files > UNDO_MAX_FILES && (
        <span>
          Undo is limited to {UNDO_MAX_FILES} files. This restore has {files}.
        </span>
      )}
      {failedCommand?.printed && (
        <CodeBlock wrap>{failedCommand.printed}</CodeBlock>
      )}
      {!undone && (
        <>
          {folder && <CopyValue label="folder" value={folder} />}
          <div className="btnRow">
            <ToolLink
              clientId={serverId}
              size="sm"
              tool="files"
              params={{ path: folder ?? "/" }}
            >
              Open files there
            </ToolLink>
            {undoable && (
              <Button
                onClick={onUndo}
                disabledReason={
                  !permissions.runJobs && "Your account may not undo restores"
                }
                size="sm"
                variant="quiet-danger"
              >
                Undo restore
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** What taking the restore back has done, exceptions first. */
export function UndoResult({
  run,
  includeJobLink = true,
}: {
  run: StepRun<UndoOutcome>;
  includeJobLink?: boolean;
}) {
  if (run.running) return <span>Undoing the restore</span>;
  const failures = run.outcome?.failures ?? [];
  if (failures.length > 0) {
    return (
      <div className="bakResult" role="alert">
        <span>
          {fileCount(run.outcome?.undone ?? 0)} put back, {failures.length} not.{" "}
          {includeJobLink && <JobOf run={run} undo />}
        </span>
        <ul className="bakPaths">
          {failures.map((failure) => (
            <li key={failure.path}>
              <code>{failure.path}</code>{" "}
              <span className="muted">{failure.reason}</span>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  return run.problem ? (
    <span role="alert">
      The undo did not finish: {run.problem}. Undo again to put back what is
      left, without files that were changed since.{" "}
      {includeJobLink && <JobOf run={run} undo />}
    </span>
  ) : (
    <span>
      {run.outcome?.remaining
        ? `${fileCount(run.outcome.undone)} put back. ${fileCount(run.outcome.remaining)} still restored.`
        : `Undone. ${fileCount(run.outcome?.undone ?? 0)} put back as before.`}{" "}
      {includeJobLink && <JobOf run={run} undo />}
    </span>
  );
}

/** True once more time than this has passed since the given moment. */
function useTimePassed(since: number | null, milliseconds: number): boolean {
  const [passed, setPassed] = useState(false);
  useEffect(() => {
    setPassed(false);
    if (since === null) return undefined;
    const timer = window.setTimeout(
      () => setPassed(true),
      Math.max(0, since + milliseconds - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [milliseconds, since]);
  return passed;
}

function JobOf({
  run,
  undo,
}: {
  run: StepRun<unknown> | null;
  undo?: boolean;
}) {
  return run ? (
    <RouteLink
      className="bakJobLink"
      view="Jobs"
      subpage="history"
      item={run.jobId}
    >
      {undo ? "Open undo job" : "Open job"}
    </RouteLink>
  ) : null;
}

export function fileCount(count: number): string {
  return `${count} ${count === 1 ? "file" : "files"}`;
}
