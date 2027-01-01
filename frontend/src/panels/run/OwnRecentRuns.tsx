import { useConsole } from "../../console/ConsoleContext";
import type { JobHistoryRecord } from "../../types";
import { RecentRuns } from "../automation/RecentRuns";

const RECENT_SHOWN = 6;

/** What this person ran last, so its result is as near as the next run. */
export function OwnRecentRuns({
  condition,
  empty = "You have not run anything yet.",
  hrefOf,
  title = "Your recent runs",
}: {
  /** The jobs that belong to the page, in the job search language. */
  condition: string;
  empty?: string;
  hrefOf?: (job: JobHistoryRecord) => string;
  title?: string;
}) {
  const { operator } = useConsole().dashboard;
  if (!operator) return null;
  return (
    <section aria-label={title} className="runRecent">
      <h2>{title}</h2>
      <RecentRuns
        empty={empty}
        hrefOf={hrefOf}
        limit={RECENT_SHOWN}
        query={`actor_id = ${operator.id} && ${condition}`}
        showType
      />
    </section>
  );
}
