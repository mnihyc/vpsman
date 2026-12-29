import { JobPage } from "../../panels/jobs/JobPage";
import { JobsPage } from "../../panels/jobs/JobsPage";
import { RunPage } from "../../panels/run/RunPage";
import { useNavigation } from "../navigation";

/** Run, the list of jobs, and the page of one job. */
export default function JobsPages() {
  const { route } = useNavigation();
  if (route.subpage === "dispatch") return <RunPage />;
  if (route.item) return <JobPage jobId={route.item} key={route.item} />;
  return <JobsPage />;
}
