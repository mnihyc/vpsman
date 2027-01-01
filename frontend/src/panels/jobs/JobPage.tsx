import { useEffect, useMemo, useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { useMediaQuery } from "../../components/dataGrid/gridState";
import {
  RouteButton,
  ServerLink,
  useNavigation,
  useServers,
} from "../../console/navigation";
import { useErrorLines } from "../../hooks/useErrorLines";
import { useJobDetail } from "../../hooks/useJobDetail";
import { useBrowserFlag } from "../../hooks/useBrowserFlag";
import { useJobPeople } from "../../hooks/useJobPeople";
import { useLoadJobRequest } from "../../hooks/useJobRequest";
import { useRepeatJob } from "../../hooks/useRepeatJob";
import {
  baseJobType,
  countOutcomes,
  jobIsFinal,
  jobStatusLook,
  jobTypeLabel,
  outcomeText,
} from "../../jobLabels";
import {
  comparedOutputs,
  firstToLookAt,
  groupResults,
  notStarted,
  waitingForServer,
} from "../../jobResults";
import { runsACommand } from "../../jobOutput";
import { inCurrentStage, stagesEnded, stagesLook } from "../../jobStages";
import { operationTitle, titleNeedsRequest } from "../../operationText";
import { serverCount, serverReach } from "../../runTargets";
import type {
  JobHistoryRecord,
  JobRolloutRecord,
  JobTargetRecord,
} from "../../types";
import { Button } from "../../ui/controls";
import { Empty, LoadingRows, Notice, Status, Time } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import {
  PageActions,
  PageFill,
  PageSummary,
  usePageHeading,
} from "../../ui/page";
import "../../ui/pages/jobs.css";
import {
  DownloadJobButton,
  RunAgainButton,
  StopJobButton,
} from "./JobActions";
import { HeldBack, HeldBackLines } from "./HeldBack";
import { tookText } from "./jobColumns";
import { RetryPackages } from "../automation/RetryPackages";
import { JobFacts } from "./JobFacts";
import {
  CompareControls,
  JobResults,
  ResultViewSwitch,
} from "./JobResults";
import { ResultTable } from "./ResultTable";
import { ServerResult } from "./ServerResult";
import { StageStrip } from "./StageStrip";
import { StartedBy } from "./startedBy";
import { useHeldBack } from "./useHeldBack";

/** Longer commands are cut in the title; the request shows all of it. */
const TITLE_LENGTH = 90;
/** One server shows its whole output, so no line of it has to be picked. */
const NO_TARGETS: readonly JobTargetRecord[] = [];

/** One job: what it did on every server, and what to do about it. */
export function JobPage({ jobId }: { jobId: string }) {
  const { leave, listHref, route, setTab } = useNavigation();
  const { readJobDetails } = useConsole().permissions;
  const { byId } = useServers();
  const roomForBoth = useMediaQuery("(min-width: 1000px)");
  const [asTable, setAsTable] = useBrowserFlag(
    "vpsman.jobs.resultTable",
    false,
  );
  /** One server's result stands beside the list; otherwise it opens over it. */
  const wide = roomForBoth && !asTable;
  const detail = useJobDetail(jobId);
  const repeat = useRepeatJob();
  const [problem, setProblem] = useState<string | null>(null);
  const { comparison, job, rollout, targets } = detail;
  useJobPeople(job ? [job] : []);
  const { cut, title } = useJobTitle(job);
  usePageHeading({
    parent: { href: listHref("Jobs", "history"), label: "Jobs" },
    title: title ?? "Job",
  });

  const isOffline = useMemo(() => {
    const offline = new Set(
      [...byId.values()]
        .filter((server) => serverReach(server) === "offline")
        .map(({ id }) => id),
    );
    return (clientId: string) => offline.has(clientId);
  }, [byId]);
  const several = targets.length > 1;
  const errors = useErrorLines(jobId, readJobDetails && several ? targets : NO_TARGETS);
  const fromCommand = !!job && runsACommand(baseJobType(job.command_type));
  const groups = useMemo(
    () =>
      groupResults(targets, isOffline, {
        compared: comparedOutputs(comparison, { fromCommand }),
        errors,
      }),
    [comparison, errors, fromCommand, isOffline, targets],
  );
  const chosen = targets.find(({ client_id }) => client_id === route.tab);
  // The first result to read is offered until the person picks one. It gives
  // way only while there is nothing to read on that server yet.
  const [offered, setOffered] = useState<string | null>(null);
  const first = firstToLookAt(groups);
  const nothingThere = targets.every(
    (target) => target.client_id !== offered || notStarted(target),
  );
  useEffect(() => {
    if (nothingThere) setOffered(first);
  }, [first, nothingThere]);
  const shown =
    chosen ??
    (several && !wide
      ? undefined
      : targets.find(({ client_id }) => client_id === (offered ?? first)));

  if (!job) {
    return detail.jobError ? (
      <Empty
        actions={
          <>
            <Button onClick={detail.refresh}>Try again</Button>
            <RouteButton subpage="history" variant="primary" view="Jobs">
              All jobs
            </RouteButton>
          </>
        }
        title="This job cannot be shown"
      >
        {detail.jobError}
      </Empty>
    ) : (
      <LoadingRows label="Loading the job" />
    );
  }
  const waiting = waitingForServer(targets, isOffline);
  // Later stages wait for their turn, not for another job.
  const itsTurn = ({ client_id }: JobTargetRecord) =>
    !rollout || inCurrentStage(rollout, client_id);
  const queued = targets
    .filter(
      (target) =>
        target.status === "queued" &&
        !isOffline(target.client_id) &&
        itsTurn(target),
    )
    .map(({ client_id }) => client_id);
  const waitsFor = (target: JobTargetRecord) =>
    target.status !== "queued" ? null : itsTurn(target) ? (
      <HeldBack
        clientIds={queued.filter((id) => id === target.client_id)}
        jobId={jobId}
        version={targets}
      />
    ) : (
      <p>Its stage has not started yet.</p>
    );
  const resultControls = (
    <>
      <ResultViewSwitch
        onChange={(view) => setAsTable(view === "table")}
        value={asTable ? "table" : "groups"}
      />
      {readJobDetails && jobIsFinal(job.status) && (
        <CompareControls
          compare={detail.compare}
          comparing={detail.comparing}
          different={comparison?.group_count ?? null}
          mode={detail.comparisonMode}
        />
      )}
    </>
  );
  return (
    <PageFill className="jobPage" scrollPage>
      <PageSummary>
        <JobSummary
          job={job}
          offline={waiting.length}
          rollout={rollout}
          targets={targets}
        />
      </PageSummary>
      <PageActions>
        <DownloadJobButton job={job} onError={setProblem} targets={targets} />
        {readJobDetails && hasFilesToCompare(job, targets) && (
          <RouteButton
            subpage="bulk_files"
            tab={job.id}
            view="Remote Operations"
          >
            Compare files
          </RouteButton>
        )}
        <StopJobButton
          job={job}
          offline={waiting.length}
          onStopped={(refused) => {
            setProblem(refused);
            detail.refresh();
          }}
          rollout={rollout}
          targets={targets}
        />
        {["package_update_apply","package_update_batch"].includes(baseJobType(job.command_type))
          ? <RetryPackages targets={targets}/>
          : <RunAgainButton job={job} repeat={repeat} targets={targets} />}
      </PageActions>
      {rollout && (
        <StageStrip
          onChange={(next) => {
            detail.setRollout(next);
            detail.refresh();
          }}
          rollout={rollout}
        />
      )}
      <JobNotices
        problems={[
          { onDismiss: () => setProblem(null), text: problem },
          { onRetry: detail.refresh, text: detail.refreshError },
          { onRetry: () => detail.compare(), text: detail.comparisonError },
          { onDismiss: repeat.dismissError, text: repeat.error },
        ]}
        jobId={jobId}
        queued={queued}
        version={targets}
        waiting={waiting}
      />
      {!detail.targetsLoaded ? (
        !detail.refreshError && <LoadingRows label="Loading results" />
      ) : targets.length === 0 ? (
        <Empty title="No server was part of this job">
          <JobFacts job={job} open={cut} />
        </Empty>
      ) : several ? (
        <div className="jobPanes" data-table={asTable || undefined}>
          <div className="jobPanesList">
            {asTable ? (
              <ResultTable
                comparison={comparison}
                jobId={jobId}
                onOpen={setTab}
                targets={targets}
              >
                {resultControls}
              </ResultTable>
            ) : (
              <JobResults
                comparison={comparison}
                groups={groups}
                jobId={jobId}
                onSelect={(clientId) => setTab(clientId, { replace: wide })}
                selected={shown?.client_id ?? null}
                targets={targets}
              >
                {resultControls}
              </JobResults>
            )}
            <JobFacts job={job} open={cut} />
          </div>
          {wide ? (
            shown && (
              <ServerResult job={job} target={shown}>
                {waitsFor(shown)}
              </ServerResult>
            )
          ) : (
            <Sheet
              className="jobResultSheet"
              onClose={() => leave("Jobs", "history", { item: jobId })}
              open={chosen !== undefined}
              size="lg"
              title={chosen && <ServerLink id={chosen.client_id} />}
            >
              {chosen && (
                <ServerResult job={job} named={false} target={chosen}>
                  {waitsFor(chosen)}
                </ServerResult>
              )}
            </Sheet>
          )}
        </div>
      ) : (
        <ServerResult
          footer={<JobFacts job={job} open={cut} />}
          job={job}
          target={targets[0]}
        />
      )}
    </PageFill>
  );
}

/** The same file from several servers is compared where files are collected. */
function hasFilesToCompare(
  job: JobHistoryRecord,
  targets: readonly JobTargetRecord[],
): boolean {
  return (
    baseJobType(job.command_type) === "file_download" &&
    targets.filter(({ status }) => status === "completed").length > 1
  );
}

/** The command itself, or what kind of job it is while that is being read. */
function useJobTitle(job: JobHistoryRecord | null): {
  /** There is more of it than the title says. */
  cut: boolean;
  title: string | null;
} {
  const load = useLoadJobRequest();
  const [read, setRead] = useState<{ lines: number; title: string } | null>(
    null,
  );
  const jobId = job?.id ?? null;
  const type = job && baseJobType(job.command_type);
  useEffect(() => {
    if (!jobId || !type || !titleNeedsRequest(type)) return undefined;
    let current = true;
    load(jobId, { keep: true })
      .then((operation) => {
        if (!current || !operation) return;
        setRead({
          lines:
            operation.type === "shell_script"
              ? operation.script.trim().split("\n").length
              : 1,
          title: operationTitle(operation),
        });
      })
      .catch(() => {
        // The kind of job is title enough; the details say what went wrong.
      });
    return () => {
      current = false;
    };
  }, [jobId, load, type]);
  if (!job) return { cut: false, title: null };
  const full = read?.title ?? jobTypeLabel(job.command_type);
  const long = full.length > TITLE_LENGTH;
  return {
    cut: read !== null && (long || read.lines > 1),
    title: long ? `${full.slice(0, TITLE_LENGTH).trimEnd()}…` : full,
  };
}

function JobSummary({
  job,
  offline,
  rollout,
  targets,
}: {
  job: JobHistoryRecord;
  offline: number;
  rollout: JobRolloutRecord | null;
  targets: readonly JobTargetRecord[];
}) {
  // Between two stages the job counts as running although a person has to act.
  const look =
    rollout && !stagesEnded(rollout)
      ? stagesLook(rollout)
      : jobStatusLook(job.status);
  const counts = countOutcomes(
    targets.map(({ status }) => status),
    job.target_count,
  );
  const took = tookText(job);
  return (
    <span className="jobSummary">
      <Status pulse={look.active} tone={look.tone}>
        {look.label}
      </Status>
      {counts.total > 1 && <span>{outcomeText(counts, offline)}</span>}
      <span>
        Created <Time value={job.created_at} /> by <StartedBy inSentence job={job} />
        {took && <>, took {took}</>}
      </span>
    </span>
  );
}

function JobNotices({
  jobId,
  problems,
  queued,
  version,
  waiting,
}: {
  jobId: string;
  problems: ReadonlyArray<{
    onDismiss?: () => void;
    onRetry?: () => void;
    text: string | null;
  }>;
  /** Connected servers whose turn it is, but which did not start. */
  queued: readonly string[];
  version: unknown;
  waiting: readonly JobTargetRecord[];
}) {
  const held = useHeldBack(jobId, queued, version);
  const open = problems.filter(({ text }) => text);
  const deadlines = waiting.flatMap(({ deadline_at }) => deadline_at ?? []);
  const until = [...deadlines].sort()[deadlines.length - 1];
  if (open.length === 0 && waiting.length === 0 && held.size === 0) return null;
  return (
    <div className="jobNotices">
      {open.map(({ onDismiss, onRetry, text }) => (
        <Notice
          action={
            onRetry && (
              <Button onClick={onRetry} size="sm">
                Try again
              </Button>
            )
          }
          key={text}
          onDismiss={onDismiss}
          tone="bad"
        >
          {text}
        </Notice>
      ))}
      {waiting.length > 0 && (
        <Notice tone="info">
          Waiting for{" "}
          {waiting.length === 1 ? (
            <ServerLink id={waiting[0].client_id} />
          ) : (
            serverCount(waiting.length)
          )}{" "}
          to connect again.
          {until && (
            <>
              {" "}
              The job gives up <Time value={until} />.
            </>
          )}
        </Notice>
      )}
      {held.size > 0 && (
        <Notice tone="info">
          <HeldBackLines held={held} waiting={queued.length} />
        </Notice>
      )}
    </div>
  );
}
