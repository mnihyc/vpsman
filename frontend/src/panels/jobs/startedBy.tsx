import { useConsole } from "../../console/ConsoleContext";
import { RouteLink } from "../../console/navigation";
import type { JobHistoryRecord, OperatorView } from "../../types";

type JobOrigin = Pick<JobHistoryRecord, "actor_id" | "source_schedule_id">;

type Known = {
  me: string | null;
  /** Empty unless this account may read them. */
  operators: readonly Pick<OperatorView, "id" | "username">[];
  scheduleName?: string;
};

/** Who started a job, in one or two words. */
function originText(
  job: JobOrigin,
  { me, operators, scheduleName }: Known,
): string {
  if (job.source_schedule_id) return scheduleName ?? "Schedule";
  if (!job.actor_id) return "Control plane";
  if (job.actor_id === me) return "You";
  return (
    operators.find(({ id }) => id === job.actor_id)?.username ??
    "Another operator"
  );
}

/** The same, linked to the schedule when it was one. */
export function StartedBy({
  inSentence = false,
  job,
}: {
  /** After "Started by": lower case where it is not a name. */
  inSentence?: boolean;
  job: JobOrigin;
}) {
  const {
    dashboard: { operator, operators, schedules },
    permissions,
  } = useConsole();
  const scheduleName = schedules.find(
    ({ id }) => id === job.source_schedule_id,
  )?.name;
  const text = originText(job, {
    me: operator?.id ?? null,
    operators,
    scheduleName,
  });
  if (job.source_schedule_id && !permissions.readSchedules) {
    return <>{inSentence ? "a schedule" : "Schedule"}</>;
  }
  if (job.source_schedule_id) {
    return (
      <RouteLink
        item={job.source_schedule_id}
        subpage="schedules"
        view="Automation"
      >
        {inSentence && !scheduleName ? "a schedule" : text}
      </RouteLink>
    );
  }
  return <>{inSentence ? (IN_SENTENCE[text] ?? text) : text}</>;
}

const IN_SENTENCE: Record<string, string> = {
  "Another operator": "another operator",
  "Control plane": "the control plane",
  You: "you",
};
