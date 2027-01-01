import { Play } from "lucide-react";
import { useConsole } from "../../console/ConsoleContext";
import { RouteButton, useNavigation } from "../../console/navigation";
import { Tabs, type TabItem } from "../../ui/controls";
import { Empty, Notice } from "../../ui/display";
import { PageActions, PageTabs } from "../../ui/page";
import "../../ui/pages/jobs.css";
import { ArtifactInventory } from "./ArtifactInventory";
import { ApprovalList } from "./ApprovalList";
import { jobViewOf, viewCondition, type JobView } from "./jobQuery";
import { JobTable } from "./JobTable";
import { useApprovalCounts } from "./useApprovalCounts";

/** The pages of Jobs: every job, what waits for approval, and stored files. */
export function JobsPage() {
  const { route } = useNavigation();
  const view = jobViewOf(route.tab);
  switch (view) {
    case "approvals":
      return <Approvals />;
    case "artifacts":
      return <ArtifactInventory />;
    default:
      return <AllJobs view={view} />;
  }
}

/** One table, with the few questions people ask most as tabs. */
function AllJobs({
  view,
}: {
  view: Exclude<JobView, "approvals" | "artifacts">;
}) {
  const { dashboard, permissions, scope } = useConsole();
  const { operator } = dashboard;
  const { href, setTab } = useNavigation();
  const canRead = permissions.readJobDetails;
  const tab = (id: typeof view, label: string): TabItem<typeof view> => ({
    href: href("Jobs", "history", { tab: id === "all" ? null : id }),
    id,
    label,
  });
  return (
    <>
      <PageTabs>
        <Tabs
          items={[
            tab("all", "All"),
            tab("running", "Running"),
            tab("failed", "Failed"),
            tab("mine", "Mine"),
            tab("scheduled", "Scheduled"),
            ...(canRead ? [tab("staged", "In stages")] : []),
          ]}
          label="Job filters"
          onChange={(next) => setTab(next === "all" ? null : next)}
          value={view}
        />
      </PageTabs>
      {permissions.runJobs && (
        <PageActions>
          <RouteButton
            icon={Play}
            subpage="dispatch"
            variant="primary"
            view="Jobs"
          >
            Run command
          </RouteButton>
        </PageActions>
      )}
      {canRead && <WaitingApprovals />}
      {!canRead && view === "staged" ? (
        <NoAccess to="staged jobs" />
      ) : (
        <JobTable
          targetClientIds={
            scope.active ? scope.agents.map((server) => server.id) : undefined
          }
          condition={viewCondition(view, {
            me: operator?.id ?? null,
          })}
          empty={<Empty title={EMPTY[view]} />}
          everyStep={view === "scheduled" || view === "staged"}
          storageKey="vpsman.grid.jobs.history"
          title="Jobs"
        />
      )}
    </>
  );
}

function Approvals() {
  const canRead = useConsole().permissions.readJobDetails;
  const approvals = useApprovalCounts(canRead);
  return canRead ? (
    <ApprovalList approvals={approvals} />
  ) : (
    <NoAccess to="approvals" />
  );
}

/** Somebody has to act, so the list of jobs says so as long as it is true. */
function WaitingApprovals() {
  const { counts } = useApprovalCounts(true);
  if (!counts || counts.pending + counts.awaiting_dispatch === 0) return null;
  const { awaiting_dispatch: held, pending } = counts;
  return (
    <div className="pageNotice">
      <Notice
        action={
          <RouteButton size="sm" subpage="history" tab="approvals" view="Jobs">
            Show approvals
          </RouteButton>
        }
        tone="warn"
      >
        {[
          pending > 0 &&
            `${pending === 1 ? "1 request waits" : `${pending} requests wait`} for approval`,
          held > 0 &&
            `${held === 1 ? "1 approved request has" : `${held} approved requests have`} not started`,
        ]
          .filter(Boolean)
          .join(", ")}
        .
      </Notice>
    </div>
  );
}

function NoAccess({ to }: { to: string }) {
  // Before the account is known, nothing can be said about it.
  if (!useConsole().dashboard.operator) return null;
  return (
    <Empty title={`No access to ${to}`}>
      Your account needs the permission “Jobs, output and files”.
    </Empty>
  );
}

const EMPTY: Record<Exclude<JobView, "approvals" | "artifacts">, string> = {
  all: "Nothing has run yet",
  failed: "No job has failed",
  mine: "You have not started a job yet",
  running: "Nothing is running",
  scheduled: "No schedule has run anything yet",
  staged: "No job has run in stages yet",
};
