import { ChevronDown, Download, RotateCw, Square } from "lucide-react";
import { useState } from "react";
import { OperationDetail } from "../../components/OperationDetail";
import { RunReviewDialog } from "../../components/RunReviewDialog";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { errorText } from "../../errorText";
import { useOneAtATime } from "../../hooks/useOneAtATime";
import type { RepeatJob } from "../../hooks/useRepeatJob";
import { useStopJob } from "../../hooks/useStopJob";
import { baseJobType, countOutcomes, jobIsFinal } from "../../jobLabels";
import { failedServers, mayHaveRun } from "../../jobResults";
import { stagesEnded } from "../../jobStages";
import { mayRepeat } from "../../repeatJob";
import type { FrozenRun } from "../../runRequest";
import { serverCount } from "../../runTargets";
import { saveBlob } from "../../saveBlob";
import type {
  JobHistoryRecord,
  JobRolloutRecord,
  JobTargetRecord,
} from "../../types";
import { Button, ButtonGroup, IconButton, Menu } from "../../ui/controls";
import { RUN_JOB_TYPES } from "../run/runForm";
import { runWords } from "../run/runWords";

/* Stop -------------------------------------------------------------------------- */

export function StopJobButton({
  job,
  offline,
  onStopped,
  rollout,
  targets,
}: {
  job: JobHistoryRecord;
  /** Servers of this job that are waited for. */
  offline: number;
  /** With the servers that did not confirm, or null when all of them did. */
  onStopped: (refused: string | null) => void;
  rollout: JobRolloutRecord | null;
  targets: readonly JobTargetRecord[];
}) {
  const { permissions } = useConsole();
  const stop = useStopJob();
  const staged = rollout !== null && !stagesEnded(rollout);
  if (!permissions.runJobs || (jobIsFinal(job.status) && !staged)) return null;
  const { active } = countOutcomes(
    targets.map(({ status }) => status),
    job.target_count,
  );
  return (
    <Button
      icon={Square}
      onClick={() =>
        void stop({ active, jobId: job.id, offline, staged }).then(
          (refused) => {
            if (refused !== undefined) onStopped(refused);
          },
        )
      }
    >
      Stop
    </Button>
  );
}

/* Run again ------------------------------------------------------------------------ */

export function RunAgainButton({
  job,
  repeat: again,
  targets,
}: {
  job: JobHistoryRecord;
  repeat: RepeatJob;
  targets: readonly JobTargetRecord[];
}) {
  const { permissions } = useConsole();
  const type = baseJobType(job.command_type);
  const final = jobIsFinal(job.status);
  const everyone = targets.map((target) => target.client_id);
  const failed = failedServers(targets);
  // Servers that failed are done, so they need not wait for the others.
  const possible = final ? everyone.length > 0 : failed.length > 0;
  if (!permissions.runJobs || !mayRepeat(type) || !possible) return null;
  const some = failed.length > 0 && failed.length < everyone.length;
  const editable = RUN_JOB_TYPES.has(type);
  const main = some ? failed : everyone;
  return (
    <>
      <ButtonGroup label="Run again">
        <Button
          busy={again.busy}
          icon={RotateCw}
          onClick={() => again.repeat(job, targets, main)}
          variant={failed.length > 0 ? "primary" : "default"}
        >
          {some ? `Run again on ${failed.length} failed` : "Run again"}
        </Button>
        {((some && final) || editable) && (
          <Menu
            items={[
              some &&
                final && {
                  label: `Run again on all ${everyone.length}`,
                  onSelect: () => again.repeat(job, targets, everyone),
                },
              editable && {
                description: "Opens Run with everything filled in",
                label: "Change it first",
                onSelect: () => again.change(job, main),
              },
            ]}
            label="More ways to run it again"
            trigger={
              <IconButton
                icon={ChevronDown}
                label="More ways to run it again"
                variant={failed.length > 0 ? "primary" : "default"}
              />
            }
          />
        )}
      </ButtonGroup>
      <RepeatReview repeat={again} />
    </>
  );
}

/** The review of a job that is about to run again. Place it once per page. */
export function RepeatReview({ repeat }: { repeat: RepeatJob }) {
  return (
    <RunReviewDialog
      confirmLabel={(run) =>
        runWords(run.operation, run.servers.length).confirmLabel
      }
      detail={(run) => <RepeatDetail run={run} targets={repeat.targets} />}
      review={repeat.review}
      title={(run) => runWords(run.operation, run.servers.length).title}
    >
      {repeat.review.review?.run.rollout && (
        <div>
          <Button
            size="sm"
            onClick={() => {
              const draft = repeat.review.review?.draft;
              if (draft) repeat.review.prepare({ ...draft, repeatOrder: null });
            }}
          >
            Run all at once instead
          </Button>
        </div>
      )}
    </RunReviewDialog>
  );
}

function RepeatDetail({
  run,
  targets,
}: {
  run: FrozenRun;
  targets: readonly JobTargetRecord[];
}) {
  const { name } = useServers();
  const { permissions } = useConsole();
  const { effect } = runWords(run.operation, run.servers.length);
  const again = new Set(run.servers.map(({ id }) => id));
  const unsure = mayHaveRun(targets).filter((id) => again.has(id));
  return (
    <div className="runDetail">
      {effect && <p>{effect}</p>}
      {!permissions.readJobDetails && run.servers.length > 1 && (
        <p>Your account may not see the previous delivery order. This run starts all at once.</p>
      )}
      <OperationDetail operation={run.operation} />
      {unsure.length > 0 && run.needsConfirmation && (
        <p>
          It may already have run on{" "}
          {unsure.length <= 3
            ? unsure.map(name).join(", ")
            : serverCount(unsure.length)}
          , because no result came back.
        </p>
      )}
    </div>
  );
}

/* Download ------------------------------------------------------------------------- */

type Archive = "all" | "files" | "output" | "status";

export function DownloadJobButton({
  job,
  onError,
  targets,
}: {
  job: JobHistoryRecord;
  onError: (message: string | null) => void;
  targets: readonly JobTargetRecord[];
}) {
  const { dashboard, permissions } = useConsole();
  const [busy, setBusy] = useState(false);
  const once = useOneAtATime();
  const short = job.id.slice(0, 8);
  const hasFiles =
    ["file_archive_tar", "file_download"].includes(
      baseJobType(job.command_type),
    ) && targets.some(({ status }) => status === "completed");

  const download = (what: Archive) =>
    void once(async () => {
      setBusy(true);
      onError(null);
      try {
        const [blob, name] = await fetchArchive(what);
        saveBlob(blob, name);
      } catch (failure) {
        onError(errorText(failure));
      } finally {
        setBusy(false);
      }
    });

  async function fetchArchive(what: Archive): Promise<[Blob, string]> {
    switch (what) {
      case "files":
        return [
          await dashboard.downloadFileDownloadBundle(job.id, []),
          `file-download-${short}.tar`,
        ];
      case "output":
        return [
          await dashboard.downloadJobOutputArchive(job.id, []),
          `job-outputs-${short}.tar`,
        ];
      case "status":
        return [
          await dashboard.downloadJobTargetStatuses(job.id),
          `job-status-${short}.tar`,
        ];
      case "all":
        return [await dashboard.downloadJobArchive(job.id), `job-${short}.tar`];
    }
  }

  if (!permissions.readJobDetails)
    return (
      <Button busy={busy} icon={Download} onClick={() => download("status")}>
        Download statuses
      </Button>
    );
  return (
    <ButtonGroup label="Download">
      <Button busy={busy} icon={Download} onClick={() => download("all")}>
        Download all
      </Button>
      <Menu
        items={[
          hasFiles && {
            description: "The files the servers sent",
            label: "Files only",
            onSelect: () => download("files"),
          },
          {
            description: "Output and errors of every server",
            label: "Output only",
            onSelect: () => download("output"),
          },
          {
            description: "State, exit code and times of every server",
            label: "Results only",
            onSelect: () => download("status"),
          },
        ]}
        label="Download a part"
        trigger={
          <IconButton
            disabled={busy}
            icon={ChevronDown}
            label="Download a part"
            variant="default"
          />
        }
      />
    </ButtonGroup>
  );
}
