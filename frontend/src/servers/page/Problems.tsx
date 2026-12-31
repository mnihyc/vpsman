import { useMemo, useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { byImportance } from "../../panels/alerts/alertList";
import { AlertRows } from "../../panels/alerts/AlertRows";
import { AlertSheet } from "../../panels/alerts/AlertSheet";
import { useByteCountFormatter } from "../../panelDisplay";
import { Button, followInApp } from "../../ui/controls";
import { Dot } from "../../ui/display";
import { Section } from "../../ui/page";
import { alertsByServer } from "../serverAlerts";
import type { ServerReason, ServerReasonCode, ServerRow } from "../serverRow";
import { trafficHint } from "../serverWords";
import type { ServerTab, ServerTabs, TabStart } from "./serverTabs";

/** Said by the notice about the server's state, or by the alerts themselves. */
const SAID_ELSEWHERE: ReadonlySet<ServerReasonCode> = new Set([
  "critical_alert",
  "never_connected",
  "no_heartbeat",
  "not_responding",
  "offline",
  "revoked",
  "warning_alert",
]);

/** Everything that needs a person on this server, each with its own way in. */
export function Problems({ row, tabs }: { row: ServerRow; tabs: ServerTabs }) {
  const { dashboard, permissions } = useConsole();
  const [openAlert, setOpenAlert] = useState<string | null>(null);
  const connected = row.state.key === "online";
  const alerts = useMemo(
    () =>
      (alertsByServer(dashboard.fleetAlerts).get(row.id) ?? [])
        // That it is offline is already said above.
        .filter((alert) => connected || alert.category !== "agent_status")
        .sort(byImportance),
    [connected, dashboard.fleetAlerts, row.id],
  );
  const reasons = row.reasons.filter(({ code }) => !SAID_ELSEWHERE.has(code));
  const suspended = row.state.key === "suspended";
  const alertsMissing =
    !suspended && !row.alerts.known && dashboard.apiError !== null;
  if (
    alerts.length + reasons.length === 0 &&
    !(alertsMissing && permissions.readAlerts)
  ) {
    return null;
  }
  return (
    <>
      <Section title="Needs attention">
        {alertsMissing && (
          <p className="muted">
            {permissions.readAlerts
              ? "Alerts could not be loaded"
              : "Your account may not see alerts"}
            , so something may be missing here.
          </p>
        )}
        <AlertRows alerts={alerts} onOpen={setOpenAlert} showServer={false} />
        <div className="listRows">
          {reasons.map((reason) => (
            <ReasonRow
              key={reason.code}
              reason={reason}
              row={row}
              tabs={tabs}
            />
          ))}
        </div>
        {alerts.length > 0 && row.alerts.atLeast && (
          <Button
            onClick={() => tabs.open("activity", { show: "alerts" })}
            variant="link"
          >
            There may be more alerts
          </Button>
        )}
      </Section>
      <AlertSheet
        id={openAlert}
        known={alerts}
        onClose={() => setOpenAlert(null)}
      />
    </>
  );
}

function ReasonRow({
  reason,
  row,
  tabs,
}: {
  reason: ServerReason;
  row: ServerRow;
  tabs: ServerTabs;
}) {
  const bytes = useByteCountFormatter();
  const [tab, start] = whereToLook(reason);
  const note =
    reason.code === "over_quota"
      ? trafficHint(row.traffic, bytes)
      : reason.detail;
  const body = (
    <>
      <Dot tone={reason.tone} />
      <span className="listRowMain srvReasonLine">
        <strong>{reason.text}</strong>
        {note && <span>{note}</span>}
      </span>
    </>
  );
  return tab ? (
    <a
      className="listRow"
      href={tabs.href(tab, start)}
      onClick={(event) => followInApp(event, () => tabs.open(tab, start))}
    >
      {body}
    </a>
  ) : (
    <div className="listRow">{body}</div>
  );
}

/** The tab that explains or repairs it. */
function whereToLook({
  code,
  tab,
}: ServerReason): [ServerTab, TabStart] | [null, TabStart] {
  switch (code) {
    case "ping_down":
    case "ping_overdue":
    case "packet_loss":
      return ["metrics", { show: "ping" }];
    case "over_quota":
    case "traffic_incomplete":
      return ["config", { view: "traffic" }];
    default:
      return [tab, {}];
  }
}
