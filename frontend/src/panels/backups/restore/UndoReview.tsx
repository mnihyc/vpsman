import { useEffect, useMemo, useRef, useState } from "react";
import { apiGet } from "../../../api";
import {
  undoOperation,
  undoSelectionProblem,
} from "../../../backups/restoreOutcome";
import { ConfirmationPrompt } from "../../../components/ConfirmationPrompt";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../../components/ConsoleDataGrid";
import { useConsole } from "../../../console/ConsoleContext";
import { RouteButton, useServers } from "../../../console/navigation";
import { errorText } from "../../../errorText";
import { durationText } from "../../../jobLabels";
import { jobTimeoutProblem } from "../../../jobMaxTimeout";
import type { JobOutputRecord, RestoreRollbackFile } from "../../../types";
import { Button, DurationInput, Field } from "../../../ui/controls";
import { LoadingRows, Notice } from "../../../ui/display";
import { Disclosure } from "../../../ui/page";
import { fileCount } from "./RestoreSteps";
import type { useUndo } from "./useRestore";

type Previous = { completed: string[]; pending: string[] };
type Review = {
  files: RestoreRollbackFile[];
  completed: number;
  pending: number;
};

const columns: ConsoleDataGridColumn<RestoreRollbackFile>[] = [
  {
    id: "destination",
    header: "Destination",
    width: "grow",
    cell: (f) => <code>{f.destination_path}</code>,
    searchValue: (f) => f.destination_path,
  },
  {
    id: "effect",
    header: "Undo will",
    width: "fit",
    cell: (f) =>
      f.rollback_path ? "Restore previous file" : "Remove new file",
    searchValue: (f) => (f.rollback_path ? "restore previous" : "remove new"),
  },
];

/** Review the agent's complete report first. Filtering never silently
 * changes the selection. Submit one verified request in manifest order. */
export function UndoReview({
  sourceId,
  serverId,
  report,
  seconds,
  withoutRoot,
  undo,
  onClose,
}: {
  sourceId: string;
  serverId: string;
  /** The report of a completed job is immutable. Recheck earlier undos
   * every time, and fetch the report again on an explicit retry. */
  report?: JobOutputRecord[];
  seconds: number;
  withoutRoot: boolean;
  undo: ReturnType<typeof useUndo>;
  onClose: () => void;
}) {
  const { dashboard, privilege } = useConsole();
  const { name } = useServers();
  const [duration, setDuration] = useState<number | null>(seconds);
  const [review, setReview] = useState<Review | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [readingError, setReadingError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  const { loadJobOutputs, apiToken } = dashboard;
  useEffect(() => {
    mounted.current = true;
    let current = true;
    setReadingError(null);
    void Promise.all([
      report && !attempt
        ? report
        : loadJobOutputs(sourceId, serverId, "status"),
      apiGet<Previous>(
        `/api/v1/jobs/${encodeURIComponent(sourceId)}/targets/${encodeURIComponent(serverId)}/restore-undos`,
        apiToken,
      ),
    ])
      .then(([outputs, prior]) => {
        if (!current) return;
        const manifest = undoOperation(
          sourceId,
          serverId,
          outputs,
        ).restored_files;
        const already = new Set(prior.completed),
          pending = new Set(prior.pending);
        const files = manifest.filter(
          (f) =>
            !already.has(f.destination_path) &&
            !pending.has(f.destination_path),
        );
        setSelected(files.map((f) => f.destination_path));
        setReview({ files, completed: already.size, pending: pending.size });
      })
      .catch((error: unknown) => {
        if (current) setReadingError(errorText(error));
      });
    return () => {
      current = false;
      mounted.current = false;
    };
  }, [sourceId, serverId, attempt, loadJobOutputs, apiToken, report]);
  const chosen = useMemo(() => {
    const keep = new Set(selected);
    return (
      review?.files.filter((file) => keep.has(file.destination_path)) ?? []
    );
  }, [review, selected]);
  const removed = chosen.filter((f) => !f.rollback_path).length;
  const issue = useMemo(() => undoSelectionProblem(chosen), [chosen]);
  const limitIssue = jobTimeoutProblem(duration);
  async function send() {
    if (!review || issue || limitIssue || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const material = await privilege.ensure("to undo this restore");
      if (!material || !mounted.current) return;
      await undo.send(
        {
          type: "restore_rollback",
          source_restore_job_id: sourceId,
          restored_files: chosen,
        },
        { timeLimitSecs: duration ?? seconds, withoutRoot },
        material,
        review.files.length,
      );
      if (mounted.current) onClose();
    } catch (error) {
      setFailure(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <ConfirmationPrompt
      open
      title={`Undo the restore on ${name(serverId)}?`}
      tone="danger"
      confirmLabel={
        review && chosen.length !== review.files.length
          ? "Undo " + fileCount(chosen.length)
          : "Undo restore"
      }
      confirmDisabled={!review || !!issue || !!limitIssue}
      onConfirm={send}
      onCancel={onClose}
      pending={busy}
      error={failure}
    >
      {readingError ? (
        <Notice
          action={
            <Button onClick={() => setAttempt((a) => a + 1)}>Try again</Button>
          }
          tone="bad"
        >
          {readingError}
        </Notice>
      ) : !review ? (
        <LoadingRows label="Reading restored files" rows={2} />
      ) : (
        <>
          {(review.completed > 0 || review.pending > 0) && (
            <p>
              {review.completed} already undone, {review.pending} in progress.
            </p>
          )}
          {review.files.length === 0 ? (
            <p>There are no files left to undo from this restore.</p>
          ) : (
            <>
              <p>
                {chosen.length > removed && (
                  <>
                    Put back the saved copies of{" "}
                    {fileCount(chosen.length - removed)}.{" "}
                  </>
                )}
                {removed > 0 && (
                  <>Remove {fileCount(removed)} created by this restore. </>
                )}
                The agent checks every selected file first. If one changed, the
                job stops before writing.
              </p>
              <Disclosure
                label="Choose files"
                summary={`${chosen.length} of ${review.files.length} selected`}
                needed={issue}
              >
                <fieldset className="bakUndoList" disabled={busy}>
                  <ConsoleDataGrid
                    columns={columns}
                    rows={review.files}
                    getRowId={(f) => f.destination_path}
                    selectedIds={selected}
                    onSelectedIdsChange={setSelected}
                    selectable
                    renderMatchingActions={(rows) => (
                      <div className="btnRow">
                        <Button
                          size="sm"
                          onClick={() =>
                            setSelected(
                              review.files.map((f) => f.destination_path),
                            )
                          }
                        >
                          All files
                        </Button>
                        {rows.length !== review.files.length && (
                          <Button
                            size="sm"
                            disabled={!rows.length}
                            onClick={() =>
                              setSelected(rows.map((f) => f.destination_path))
                            }
                          >
                            Only matches ({rows.length})
                          </Button>
                        )}
                      </div>
                    )}
                    title="Restored files"
                    itemLabel="files"
                    storageKey="vpsman.backups.undo"
                    searchPlaceholder="Find a destination or action"
                  />
                </fieldset>
                {issue && <Notice tone="warn">{issue}</Notice>}
              </Disclosure>
              <Disclosure
                label="Options"
                summary={durationText(duration ?? seconds)}
                needed={limitIssue}
              >
                <Field label="Time limit" error={limitIssue}>
                  <DurationInput
                    disabled={busy}
                    onChange={setDuration}
                    value={duration}
                  />
                </Field>
              </Disclosure>
            </>
          )}
        </>
      )}
      <div className="btnRow">
        <RouteButton
          item={sourceId}
          view="Jobs"
          subpage="history"
          variant="link"
        >
          Open restore job
        </RouteButton>
      </div>
    </ConfirmationPrompt>
  );
}
