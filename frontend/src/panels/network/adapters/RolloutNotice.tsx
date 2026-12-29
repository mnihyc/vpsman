import { JobLink, useServers } from "../../../console/navigation";
import { Notice } from "../../../ui/display";
import { plural } from "../networkText";
import type { AdapterRollout } from "./AdapterEditor";

/** New commands are on their way. Only the jobs tell whether they worked. */
export function RolloutNotice({
  onDismiss,
  rollout,
}: {
  onDismiss: () => void;
  rollout: AdapterRollout;
}) {
  const { name } = useServers();
  const count = rollout.sync.length;
  const missed = rollout.sync.filter((entry) => entry.status !== "queued");
  return (
    <Notice
      onDismiss={onDismiss}
      title={
        missed.length === 0
          ? `${plural(count, "server")} ${count === 1 ? "is" : "are"} switching to the new commands of ${rollout.adapterName}`
          : `${plural(missed.length, "server")} did not get the new commands of ${rollout.adapterName}`
      }
      tone={missed.length === 0 ? "info" : "warn"}
    >
      <span className="netLines">
        {rollout.sync.map((entry) => (
          <span key={entry.client_id}>
            {name(entry.client_id)}:{" "}
            {entry.status === "queued" && entry.job_id ? (
              <JobLink id={entry.job_id}>see whether it worked</JobLink>
            ) : (
              (entry.error ?? "not started, the control plane gave no reason")
            )}
          </span>
        ))}
      </span>
    </Notice>
  );
}
