import { alertSeverityTone } from "../../alertPresentation";
import { RouteLink } from "../../console/navigation";
import type { FleetAlertPolicyRecord, FleetAlertRecord } from "../../types";
import { Status } from "../../ui/display";
import { severityCounts, severityRank } from "./alertList";
import { Nothing } from "./Nothing";

/** How many alerts of a rule are open, colored by the worst one. */
export function OpenAlertCounts({
  alerts,
  rule,
}: {
  alerts: readonly FleetAlertRecord[];
  rule: Pick<FleetAlertPolicyRecord, "id">;
}) {
  if (alerts.length === 0) return <Nothing />;
  const worst = [...alerts].sort(
    (left, right) => severityRank(left.severity) - severityRank(right.severity),
  )[0];
  return (
    <RouteLink subpage="alerts" tab={`rule-${rule.id}`} view="Fleet">
      <Status tone={alertSeverityTone(worst.severity)}>
        {alerts.length}
        <span className="srOnly"> open, {severityCounts(alerts)}</span>
      </Status>
    </RouteLink>
  );
}
