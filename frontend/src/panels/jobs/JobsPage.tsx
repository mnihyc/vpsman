import { Play } from "lucide-react";
import { useConsole } from "../../console/ConsoleContext";
import { RouteButton, useNavigation } from "../../console/navigation";
import { useLoadedOnce } from "../../hooks/useLoadedOnce";
import { useSteadyRefresh } from "../../hooks/useSteadyRefresh";
import { Button, Tabs, type TabItem } from "../../ui/controls";
import { Empty, LoadingRows, Notice } from "../../ui/display";
import { PageActions, PageTabs } from "../../ui/page";
import "../../ui/pages/jobs.css";
import { ArtifactInventory } from "./ArtifactInventory";
import { ApprovalList } from "./ApprovalList";
import { jobViewOf, viewCondition, type JobView } from "./jobQuery";
import { JobTable } from "./JobTable";

const APPROVALS_REFRESH_MS = 60_000;

/** Every job, with the few questions people ask most as tabs. */
export function JobsPage() {
  const { dashboard, permissions, scope } = useConsole();
  const { jobApprovals, loadJobApprovals, operator } = dashboard;
  const { href, route, setTab } = useNavigation();
  const view = jobViewOf(route.tab);
  const approvalsLoaded = useLoadedOnce(loadJobApprovals);
  useSteadyRefresh(loadJobApprovals, APPROVALS_REFRESH_MS);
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
    tab("staged", "In stages"),
    tab("artifacts", "Artifacts"),
    // Most control planes never ask for an approval.
    ...(jobApprovals.length > 0 || view === "approvals"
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
      ) : view === "approvals" ? (
        <ApprovalList loaded={approvalsLoaded} />
      ) : view === "staged" ? (
        <StagedJobs />
      ) : (
        <JobTable
          targetClientIds={
            scope.active ? scope.agents.map((server) => server.id) : undefined
          }
          condition={viewCondition(view, {
            me: operator?.id ?? null,
            staged: [],
          })}
          empty={<Empty title={EMPTY[view]} />}
          everyStep={view === "scheduled"}
          storageKey="vpsman.grid.jobs.history"
          title="Jobs"
        />
      )}
    </>
  );
}

const EMPTY: Record<
  Exclude<JobView, "approvals" | "staged" | "artifacts">,
  string
> = {
  all: "Nothing has run yet",
  failed: "No job has failed",
  mine: "You have not started a job yet",
  running: "Nothing is running",
  scheduled: "No schedule has run anything yet",
};

/** Jobs that go from one group of servers to the next. */
function StagedJobs() {
  const { dashboard, scope } = useConsole();
  const {
    jobRollouts,
    jobRolloutsTruncated,
    jobSourcesError,
    jobSourcesLoading,
    loadJobRollouts,
  } = dashboard;
  const loaded = useLoadedOnce(loadJobRollouts);
  if (jobRollouts.length === 0) {
    if (!loaded) return <LoadingRows label="Loading jobs in stages" />;
    const error = jobSourcesError(["jobRollouts"]);
    return error ? (
      <Empty
        actions={
          <Button
            busy={jobSourcesLoading(["jobRollouts"])}
            onClick={() => void loadJobRollouts().catch(() => undefined)}
          >
            Try again
          </Button>
        }
        title="The jobs in stages could not be loaded"
      >
        {error}
      </Empty>
    ) : (
      <Empty title="No job has run in stages yet">
        Choose “In stages” under Options when you run something on several
        servers. It starts with one of them and goes on when that went well.
      </Empty>
    );
  }
  return (
    <>
      {jobRolloutsTruncated && (
        <div className="pageNotice">
          <Notice tone="info">
            These are the newest {jobRollouts.length} jobs that ran in stages.
          </Notice>
        </div>
      )}
      <JobTable
        targetClientIds={
          scope.active ? scope.agents.map((server) => server.id) : undefined
        }
        condition={viewCondition("staged", {
          me: null,
          staged: jobRollouts.map(({ job_id }) => job_id),
        })}
        empty={<Empty title="No job in stages matches" />}
        everyStep
        storageKey="vpsman.grid.jobs.history"
        title="Jobs"
      />
    </>
  );
}
