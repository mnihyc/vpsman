import { useConsole } from "../../console/ConsoleContext";
import { Notice } from "../../ui/display";
import { RefreshProblem } from "../RefreshProblem";
import type { ServerRow } from "../serverRow";
import { AboutServer, ServerTags } from "./AboutServer";
import { NowSection } from "./NowSection";
import { PingSummary } from "./PingSummary";
import { Problems } from "./Problems";
import { RecentJobs } from "./RecentJobs";
import { ServerNotice } from "./ServerNotice";
import type { ServerTabs } from "./serverTabs";
import { TrafficSummary } from "./TrafficSummary";
import { Upkeep } from "./Upkeep";

/** Is it fine, what is it doing, and what happened last. */
export function OverviewTab({
  cardError,
  onAssignKey,
  onEditTags,
  pending,
  row,
  tabs,
}: {
  cardError: string | null;
  onAssignKey: () => void;
  onEditTags: () => void;
  pending: boolean;
  row: ServerRow;
  tabs: ServerTabs;
}) {
  const { refreshError } = useConsole().dashboard;
  const measured = row.state.key !== "suspended";
  return (
    <div className="srvOverviewPage">
      <RefreshProblem />
      {/* When everything failed for one reason, it is told once. */}
      {cardError && !refreshError?.includes(cardError) && (
        <div className="pageNotice">
          <Notice
            title="Ping, billing and system facts could not be refreshed"
            tone="warn"
          >
            {cardError}
          </Notice>
        </div>
      )}
      <ServerNotice onAssignKey={onAssignKey} row={row} tabs={tabs} />
      <Problems row={row} tabs={tabs} />
      {measured && <NowSection pending={pending} row={row} tabs={tabs} />}
      <div className="srvOverview">
        <div>
          <RecentJobs serverId={row.id} tabs={tabs} />
          <Upkeep server={row.server} tabs={tabs} />
          <TrafficSummary row={row} tabs={tabs} />
          {row.ping && <PingSummary ping={row.ping} tabs={tabs} />}
        </div>
        <div>
          <ServerTags onEdit={onEditTags} tags={row.server.tags} />
          <AboutServer row={row} />
        </div>
      </div>
    </div>
  );
}
