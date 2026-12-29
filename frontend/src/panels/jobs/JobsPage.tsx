import { Play } from "lucide-react";
import { useConsole } from "../../console/ConsoleContext";
import { RouteButton, useNavigation } from "../../console/navigation";
import { useLoadedOnce } from "../../hooks/useLoadedOnce";
import { useSteadyRefresh } from "../../hooks/useSteadyRefresh";
import { Tabs, type TabItem } from "../../ui/controls";
import { Empty } from "../../ui/display";
import { PageActions, PageTabs } from "../../ui/page";
import "../../ui/pages/jobs.css";
import { hasPermission } from "../access/permissions";
import { ArtifactInventory } from "./ArtifactInventory";
import { ApprovalList } from "./ApprovalList";
import { jobViewOf, viewCondition, type JobView } from "./jobQuery";
import { JobTable } from "./JobTable";

const noApprovals = async () => {};
const APPROVALS_REFRESH_MS = 60_000;

/** Every job, with the few questions people ask most as tabs. */
export function JobsPage() {
  const { dashboard, permissions, scope } = useConsole();
  const { jobApprovals, loadJobApprovals, operator } = dashboard;
  const { href, route, setTab } = useNavigation();
  const view = jobViewOf(route.tab);
  const canRead = hasPermission(operator?.scopes ?? [], "jobs:read");
  const readApprovals = canRead ? loadJobApprovals : noApprovals;
  const approvalsLoaded = useLoadedOnce(canRead ? loadJobApprovals : null);
  useSteadyRefresh(readApprovals, APPROVALS_REFRESH_MS);
  const waiting = jobApprovals.filter(
    ({ status }) => status === "pending",
  ).length;
  const tab = (
    id: JobView,
    label: string,
    more?: Pick<TabItem<JobView>, "count" | "countTone">,
  ): TabItem<JobView> => ({
    ...more,
    href: href("Jobs", "history", { tab: id === "all" ? null : id }),
    id,
    label,
  });
  const tabs = [
    tab("all", "All"),
    tab("running", "Running"),
    tab("failed", "Failed"),
    tab("mine", "Mine"),
    tab("scheduled", "Scheduled"),
    ...(canRead ? [tab("staged", "In stages")] : []),
    tab("artifacts", "Artifacts"),
    // Most control planes never ask for an approval.
    ...(canRead &&
    (jobApprovals.length > 0 ||
      view === "approvals" ||
      dashboard.jobSourcesError(["jobApprovals"]))
      ? [tab("approvals", "Approvals", { count: waiting, countTone: "warn" })]
      : []),
  ];
  return (
    <>
      <PageTabs>
        <Tabs
          items={tabs}
          label="Jobs"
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
      {view === "artifacts" ? (
        <ArtifactInventory />
      ) : !canRead && (view === "approvals" || view === "staged") ? (
        operator && (
          <Empty
            title={`No access to ${view === "approvals" ? "approvals" : "staged jobs"}`}
          >
            Your account needs permission to read job details.
          </Empty>
        )
      ) : view === "approvals" ? (
        <ApprovalList loaded={approvalsLoaded} />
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

const EMPTY: Record<Exclude<JobView, "approvals" | "artifacts">, string> = {
  all: "Nothing has run yet",
  failed: "No job has failed",
  mine: "You have not started a job yet",
  running: "Nothing is running",
  scheduled: "No schedule has run anything yet",
  staged: "No job has run in stages yet",
};
