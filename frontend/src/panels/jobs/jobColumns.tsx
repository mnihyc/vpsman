import type { ConsoleDataGridColumn } from "../../components/ConsoleDataGrid";
import { useServers } from "../../console/navigation";
import { durationText, jobTypeLabel, type StateLook } from "../../jobLabels";
import type { JobHistoryRecord } from "../../types";
import { Status, Time } from "../../ui/display";
import { formatMoment } from "../../utils";
import { StartedBy } from "./startedBy";

export type JobState = StateLook & {
  /** One more fact, such as the reason or the stage. */
  note?: string | null;
};

/**
 * The columns of every job list. Their ids are the names the control plane
 * sorts by, so only the words may change.
 */
export function jobColumns({
  explained,
  jobs,
  stateOf,
  titles,
}: {
  /** The state comes with a reason, which needs some room. */
  explained: boolean;
  jobs: readonly JobHistoryRecord[];
  /** Null while it is not known. */
  stateOf: (job: JobHistoryRecord) => JobState | null;
  /** What the jobs ran, where that was asked for. */
  titles: ReadonlyMap<string, string>;
}): ConsoleDataGridColumn<JobHistoryRecord>[] {
  const reference = jobReferences(jobs);
  return [
    {
      cell: (job) => {
        const command = titles.get(job.id);
        return (
          <span className="jobIdentity">
            <span className={command ? "code jobCommand" : undefined}>
              {command || jobTypeLabel(job.command_type)}
            </span>
            <small>
              <span className="code" title={job.id}>
                {reference(job.id)}
              </span>
              {job.privileged && " · Privileged"}
            </small>
          </span>
        );
      },
      header: "Job",
      id: "operation",
      minSize: 180,
      rowName: (job) =>
        `${jobTypeLabel(job.command_type)} ${reference(job.id)}`,
      size: 252,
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
      cell: (job) => <JobServers job={job} />,
      header: "Servers",
      headerTitle:
        "Sort by server count. Up to two servers are named in ID order.",
      id: "targets",
      minSize: 128,
      size: 252,
      width: "grow",
    },
    {
      cell: (job) => <StartedBy job={job} />,
      header: "Source",
      // Without these two the rest fits a tablet. The page of the job has them.
      hideBelow: 890,
      id: "startedBy",
      minSize: 120,
      size: 160,
      width: "grow",
    },
    {
      cell: (job) => (
        <span className="jobIdentity">
          <Time value={job.created_at} />
          <small>{formatMoment(job.created_at)}</small>
        </span>
      ),
      header: "Created",
      hideBelow: 768,
      id: "age",
      mobileValue: true,
      width: "fit",
    },
    {
      align: "end",
      cell: (job) => tookText(job) ?? NOTHING,
      header: "Took",
      headerTitle:
        "Elapsed time from creation to completion, including time spent waiting.",
      hideBelow: 960,
      id: "duration",
      width: "fit",
    },
  ];
}

/** Use the same first UUID segment as the archive names. If several jobs
 * share it, include the last four digits, or the full ID for a second tie. */
function jobReferences(jobs: readonly JobHistoryRecord[]) {
  const short = (id: string) => id.slice(0, 8);
  const longer = (id: string) => `${short(id)}…${id.slice(-4)}`;
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const { id } of jobs) {
    for (const value of [short(id), longer(id)]) {
      if (seen.has(value)) shared.add(value);
      seen.add(value);
    }
  }
  return (id: string) => {
    if (!shared.has(short(id))) return short(id);
    return shared.has(longer(id)) ? id : longer(id);
  };
}

function JobServers({ job }: { job: JobHistoryRecord }) {
  const { name } = useServers();
  const ids = job.preview_target_client_ids;
  const count = job.target_count;
  if (!ids?.length) return <>{count.toLocaleString()}</>;
  const names = ids.map(name).join(", ");
  if (count === 1) return <span title={ids[0]}>{names}</span>;
  return (
    <span className="jobIdentity">
      <span>{count.toLocaleString()} servers</span>
      <small title={ids.join(", ")}>
        {names}
        {count > ids.length && "…"}
      </small>
    </span>
  );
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
