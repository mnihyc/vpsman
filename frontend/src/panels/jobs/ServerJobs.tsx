import { RouteButton } from "../../console/navigation";
import { Empty } from "../../ui/display";
import "../../ui/pages/jobs.css";
import { JobTable } from "./JobTable";

/** Everything that ran on one server, with its result there. */
export function ServerJobs({ clientId }: { clientId: string }) {
  return (
    <JobTable
      clientId={clientId}
      condition={null}
      empty={
        <Empty
          actions={
            <RouteButton subpage="dispatch" view="Jobs">
              Run command
            </RouteButton>
          }
          title="Nothing has run on this server yet"
        />
      }
      key={clientId}
      storageKey="vpsman.grid.server.jobs"
      title="Jobs on this server"
    />
  );
}
