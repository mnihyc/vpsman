import type { ConsoleDataGridColumn } from "../../components/ConsoleDataGrid";
import { durationText, jobTypeLabel, type StateLook } from "../../jobLabels";
import type { JobHistoryRecord } from "../../types";
import { Status, Time } from "../../ui/display";
import { StartedBy } from "./startedBy";

export type JobState = StateLook & {
  /** One more fact, such as the reason or the stage. */
  note?: string | null;
};

/** On a phone only what tells jobs apart; the job's page has the rest. */
const PHONE = 620;

/**
 * The columns of every job list. Their ids are the names the control plane
 * sorts by, so only the words may change.
 */
export function jobColumns({
  explained,
  stateOf,
  titles,
}: {
  /** The state comes with a reason, which needs some room. */
  explained: boolean;
  /** Null while it is not known. */
  stateOf: (job: JobHistoryRecord) => JobState | null;
  /** What the jobs ran, where that was asked for. */
  titles: ReadonlyMap<string, string>;
}): ConsoleDataGridColumn<JobHistoryRecord>[] {
  return [
    {
      cell: (job) => {
        const command = titles.get(job.id);
        return command ? (
          <span className="code jobCommand">{command}</span>
        ) : (
          jobTypeLabel(job.command_type)
        );
      },
      header: "Job",
      id: "operation",
      minSize: 180,
      size: 300,
      // Commands may hold secrets, so they never turn into a tooltip.
      tooltip: () => null,
      width: "grow",
    },
    {
      cell: (job) => {
        const state = stateOf(job);
        if (!state) return NOTHING;
        return (
          <span className="jobState">
            <Status pulse={state.active} tone={state.tone}>
              {state.label}
            </Status>
            {state.note && <span className="muted">{state.note}</span>}
          </span>
        );
      },
      header: "Status",
      id: "result",
      minSize: 160,
      mobileState: true,
      size: 300,
      width: explained ? "grow" : "fit",
    },
    {
      align: "end",
      cell: (job) => job.target_count.toLocaleString(),
      header: "Servers",
      id: "targets",
      width: "fit",
    },
    {
      cell: (job) => <StartedBy job={job} />,
      header: "Started by",
      hideBelow: PHONE,
      id: "startedBy",
      minSize: 120,
      size: 160,
      width: "grow",
    },
    {
      cell: (job) => <Time value={job.created_at} />,
      header: "Started",
      id: "age",
      width: "fit",
    },
    {
      align: "end",
      cell: (job) => tookText(job) ?? NOTHING,
      header: "Took",
      hideBelow: PHONE,
      id: "duration",
      width: "fit",
    },
  ];
}

const NOTHING = <span className="muted">–</span>;

/** How long a finished job took, waiting included. */
export function tookText(
  job: Pick<JobHistoryRecord, "completed_at" | "created_at">,
): string | null {
  if (!job.completed_at) return null;
  const seconds =
    (Date.parse(job.completed_at) - Date.parse(job.created_at)) / 1000;
  return Number.isFinite(seconds) && seconds >= 0
    ? durationText(seconds)
    : null;
}
