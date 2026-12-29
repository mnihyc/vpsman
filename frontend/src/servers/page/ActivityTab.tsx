import { useQueryParams } from "../../monitoring/queryState";
import { ServerActivity } from "../../panels/activity/ServerActivity";
import { ServerAlerts } from "../../panels/alerts/ServerAlerts";
import { ServerJobs } from "../../panels/jobs/ServerJobs";
import { Segmented } from "../../ui/controls";
import { ServerRules } from "./ServerRules";

const VIEWS = [
  { label: "Jobs", value: "jobs" },
  { label: "Alerts", value: "alerts" },
  { label: "Everything", value: "log" },
] as const;

type View = (typeof VIEWS)[number]["value"];

/** What ran on the server, what went wrong there, and who changed it. */
export function ActivityTab({ clientId }: { clientId: string }) {
  const [params, changeParams] = useQueryParams();
  const view: View =
    VIEWS.find(({ value }) => value === params.get("show"))?.value ?? "jobs";
  return (
    <>
      <div className="toolbar srvViews">
        <Segmented
          label="Show"
          onChange={(next) =>
            changeParams({ show: next === "jobs" ? null : next })
          }
          options={VIEWS}
          value={view}
        />
      </div>
      {view === "jobs" ? (
        <ServerJobs clientId={clientId} />
      ) : view === "alerts" ? (
        <>
          <ServerAlerts clientId={clientId} />
          <ServerRules clientId={clientId} />
        </>
      ) : (
        <ServerActivity clientId={clientId} />
      )}
    </>
  );
}
