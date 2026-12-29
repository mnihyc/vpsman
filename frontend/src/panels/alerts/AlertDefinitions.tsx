import type { ReactNode } from "react";
import { LoadProblem } from "../../components/LoadProblem";
import { useConsole } from "../../console/ConsoleContext";
import { LoadingRows } from "../../ui/display";

const NAMES = {
  "fleet alert policies": "alert rules",
  "webhook rules": "webhooks",
  "notification channels": "destinations",
};

/** Current incidents, alert rules and delivery settings can each fail
 * independently. Keep the last known list and an open edit during a retry. */
export function AlertDefinitions({
  children,
  source,
  toolbar,
  requireCurrent = false,
}: {
  children: ReactNode;
  source: keyof typeof NAMES;
  toolbar?: ReactNode;
  requireCurrent?: boolean;
}) {
  const { dashboard } = useConsole();
  const read = dashboard.fleetListReads[source];
  const what = NAMES[source];
  const available = !!read?.known && (!requireCurrent || !read.error);
  return (
    <>
      {!read?.known && toolbar && <div className="toolbar">{toolbar}</div>}
      <LoadProblem
        what={what}
        available={available}
        error={read?.error ?? null}
        onRetry={() => dashboard.loadFleet(true)}
      >
        {read?.known ? children : <LoadingRows label={`Loading ${what}`} />}
      </LoadProblem>
    </>
  );
}
