import { useLoadJobRequest } from "../../hooks/useJobRequest";
import { baseJobType, durationText, jobTypeLabel } from "../../jobLabels";
import { titleNeedsRequest } from "../../operationText";
import type { JobHistoryRecord } from "../../types";
import { CopyValue, Facts } from "../../ui/display";
import { formatFullTime } from "../../utils";
import { StartedBy } from "./startedBy";
import { SubmittedRequest } from "./SubmittedRequest";

/** What was submitted and the ids behind a job. */
export function JobFacts({ job }: { job: JobHistoryRecord }) {
  const load = useLoadJobRequest();
  return (
    <SubmittedRequest
      load={() =>
        load(job.id, {
          keep: titleNeedsRequest(baseJobType(job.command_type)),
        })
      }
    >
      <Facts
        items={[
          { label: "Kind", value: jobTypeLabel(job.command_type) },
          { label: "Source", value: <StartedBy job={job} /> },
          {
            label: "Authorization",
            value: job.privileged ? "Privileged" : "Standard",
          },
          { label: "Created", value: formatFullTime(job.created_at) },
          {
            label: "Ended",
            value: job.completed_at
              ? formatFullTime(job.completed_at)
              : "Not yet",
          },
          { label: "Time limit", value: durationText(job.max_timeout_secs) },
          {
            label: "Job ID",
            value: <CopyValue label="job ID" value={job.id} />,
          },
          {
            label: "Request hash",
            value: <CopyValue label="request hash" value={job.payload_hash} />,
          },
        ]}
      />
    </SubmittedRequest>
  );
}
