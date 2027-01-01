import { RefreshCw, RotateCw, Square } from "lucide-react";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { BackgroundSteps } from "../../components/BackgroundSteps";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
} from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation } from "../../console/navigation";
import { useBrowserFlag } from "../../hooks/useBrowserFlag";
import { useJobHistorySearch } from "../../hooks/useJobHistorySearch";
import { useJobPeople } from "../../hooks/useJobPeople";
import { useJobTitles } from "../../hooks/useJobTitles";
import { useRepeatJob } from "../../hooks/useRepeatJob";
import { useSteadyRefresh } from "../../hooks/useSteadyRefresh";
import { useStopJob } from "../../hooks/useStopJob";
import { useTableMemory } from "../../listMemory";
import {
  baseJobType,
  jobIsFinal,
  jobStatusLook,
  jobTypeLabel,
  targetIsFinal,
  targetReason,
  targetStatusLook,
} from "../../jobLabels";
import { stagePosition, stagesLook } from "../../jobStages";
import { mayRepeat } from "../../repeatJob";
import type { JobHistoryRecord } from "../../types";
import { Button, IconButton, Switch } from "../../ui/controls";
import { Notice, useCopy } from "../../ui/display";
import { RUN_JOB_TYPES } from "../run/runForm";
import { RepeatReview } from "./JobActions";
import { jobColumns, type JobState } from "./jobColumns";
import {
  asksForBackground,
  composeJobQuery,
  serverCondition,
  withoutBackgroundSteps,
} from "./jobQuery";
import { jobsInTheWay } from "./jobsInTheWay";
import { useServerResults } from "./useServerResults";

/** Live events report changes at once; this catches what they do not cover. */
const REFRESH_MS = 30_000;

/** Jobs that match a search, newest first, one page at a time. */
export function JobTable({
  clientId = null,
  targetClientIds,
  condition,
  empty,
  everyStep = false,
  storageKey,
  title,
}: {
  /** Only jobs on this server, each with its result there. */
  clientId?: string | null;
  /** A snapshot or the active fleet filter. Empty matches no jobs. */
  targetClientIds?: readonly string[];
  /** What the page asks for, in the job search language. */
  condition: string | null;
  empty: ReactNode;
  /** Background steps are part of what is asked for, so none are hidden. */
  everyStep?: boolean;
  storageKey: string;
  title: string;
}) {
  const { dashboard } = useConsole();
  const { apiToken, documentVisible, jobDetailsInvalidation, jobs } = dashboard;
  const { href } = useNavigation();
  const table = useTableMemory(storageKey);
  const [commands, setCommands] = useBrowserFlag(
    "vpsman.jobs.showCommands",
    false,
  );
  const [steps, setSteps] = useBrowserFlag("vpsman.jobs.showSteps", false);
  const { refresh, refreshing, refreshNow, remote, rows, stages } =
    useJobHistorySearch(
      apiToken,
      documentVisible,
      jobs,
      jobDetailsInvalidation,
      (typed) =>
        composeJobQuery("", [
          condition,
          clientId && serverCondition(clientId),
          everyStep || steps || asksForBackground(typed)
            ? null
            : withoutBackgroundSteps(),
        ]) || null,
      clientId ? [clientId] : targetClientIds,
    );
  // Pauses can change without a job event. Refresh the visible page at the
  // usual rollout cadence while it contains active stages.
  useSteadyRefresh(refresh, stages.size ? 10_000 : REFRESH_MS);
  useJobPeople(rows);
  const titles = useJobTitles(rows, commands);
  const {
    results,
    error: resultError,
    retry: retryResults,
  } = useServerResults(rows, clientId);
  // What a queued job waits for is mostly on the same page of the list.
  const activeHere = useMemo(
    () =>
      rows.flatMap((job) => {
        const result = results.get(job.id);
        return result && !targetIsFinal(result.status)
          ? [{ job, status: result.status }]
          : [];
      }),
    [results, rows],
  );
  const stateOf = useCallback(
    (job: JobHistoryRecord): JobState | null => {
      if (clientId) {
        const result = results.get(job.id);
        if (!result)
          return resultError ? { label: "Unavailable", tone: "off" } : null;
        const [first] =
          result.status === "queued" ? jobsInTheWay(job, activeHere) : [];
        return {
          ...targetStatusLook(result.status),
          note: first
            ? `for ${jobTypeLabel(first.job.command_type)}`
            : targetReason(result),
        };
      }
      const rollout = stages.get(job.id);
      return rollout
        ? { ...stagesLook(rollout), note: stagePosition(rollout) }
        : jobStatusLook(job.status);
    },
    [activeHere, clientId, resultError, results, stages],
  );
  const columns = useMemo(
    () =>
      jobColumns({ explained: clientId !== null, jobs: rows, stateOf, titles }),
    [clientId, rows, stateOf, titles],
  );
  const [refused, setRefused] = useState<string | null>(null);
  const { actions, repeat, rowActions } = useJobActions({
    inStages: (job) => stages.has(job.id),
    onStopped: (text) => {
      setRefused(text);
      refresh();
    },
  });
  const failed = remote.error !== null && remote.queryError === null;
  return (
    <>
      {(failed || refused || repeat.error || resultError) && (
        <div className="pageNotice">
          {resultError && (
            <Notice
              tone="bad"
              title="Cannot read results for this server"
              action={
                <Button size="sm" onClick={retryResults}>
                  Try again
                </Button>
              }
            >
              {resultError}
            </Notice>
          )}
          {failed && (
            <Notice
              action={
                <Button busy={refreshing} onClick={refreshNow} size="sm">
                  Try again
                </Button>
              }
              title={
                rows.length > 0
                  ? "The list could not be refreshed"
                  : "The jobs could not be loaded"
              }
              tone="bad"
            >
              {rows.length > 0 && remote.error}
            </Notice>
          )}
          {refused && (
            <Notice onDismiss={() => setRefused(null)} tone="bad">
              {refused}
            </Notice>
          )}
          {repeat.error && (
            <Notice onDismiss={repeat.dismissError} tone="bad">
              {repeat.error}
            </Notice>
          )}
        </div>
      )}
      <ConsoleDataGrid
        {...table}
        actions={actions}
        columns={columns}
        defaultSorting={NEWEST_FIRST}
        empty={empty}
        fill
        getRowId={jobIdOf}
        itemLabel="jobs"
        remote={remote}
        rowActions={rowActions}
        rowHref={(job) =>
          href("Jobs", "history", { item: job.id, tab: clientId })
        }
        rows={rows}
        searchPlaceholder="Search by type, status, server, operator or time"
        storageKey={storageKey}
        title={title}
        toolbarActions={
          <>
            <Switch
              checked={commands}
              label="Show commands"
              onChange={setCommands}
            />
            {!everyStep && (
              <BackgroundSteps onChange={setSteps} shown={steps} />
            )}
            <IconButton
              busy={refreshing}
              icon={RefreshCw}
              label="Refresh"
              onClick={refreshNow}
            />
          </>
        }
      />
      <RepeatReview repeat={repeat} />
    </>
  );
}

const NEWEST_FIRST = [{ desc: true, id: "age" }];
const jobIdOf = (job: JobHistoryRecord) => job.id;

function useJobActions({
  inStages,
  onStopped,
}: {
  inStages: (job: JobHistoryRecord) => boolean;
  onStopped: (refused: string | null) => void;
}) {
  const { permissions } = useConsole();
  const repeat = useRepeatJob();
  const stop = useStopJob();
  const [, copy] = useCopy();
  const repeatable = ([job]: JobHistoryRecord[]) =>
    permissions.runJobs &&
    jobIsFinal(job.status) &&
    mayRepeat(baseJobType(job.command_type));
  const rowActions: ConsoleDataGridAction<JobHistoryRecord>[] = [
    {
      hidden: (jobs) => !repeatable(jobs),
      label: "Run again",
      onSelect: ([job]) => repeat.repeat(job),
      quick: RotateCw,
    },
    {
      hidden: (jobs) =>
        !repeatable(jobs) ||
        !RUN_JOB_TYPES.has(baseJobType(jobs[0].command_type)),
      label: "Change and run",
      onSelect: ([job]) => repeat.change(job),
    },
    {
      hidden: ([job]) => !permissions.runJobs || jobIsFinal(job.status),
      label: "Stop",
      onSelect: ([job]) =>
        void stop({ jobId: job.id, staged: inStages(job) }).then((refused) => {
          if (refused !== undefined) onStopped(refused);
        }),
      quick: Square,
      tone: "danger",
    },
    {
      label: "Copy job ID",
      onSelect: ([job]) => void copy(job.id),
      separatorBefore: true,
    },
  ];
  const actions: ConsoleDataGridAction<JobHistoryRecord>[] = [
    {
      label: "Copy job IDs",
      sameAs: "Copy job ID",
      onSelect: (jobs) => void copy(jobs.map(jobIdOf).join("\n")),
    },
  ];
  return { actions, repeat, rowActions };
}
