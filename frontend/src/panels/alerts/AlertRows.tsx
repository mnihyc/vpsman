import {
  alertEnd,
  alertSeverityTone,
  alertState,
} from "../../alertPresentation";
import { useNavigation, useServers } from "../../console/navigation";
import { durationText } from "../../jobLabels";
import type { FleetAlertRecord } from "../../types";
import { followInApp } from "../../ui/controls";
import { Dot, Time } from "../../ui/display";
import { lastedSeconds } from "./alertList";
import { alertSummary } from "./alertSummary";

/** A short list of alerts inside a sheet or a server page. */
export function AlertRows({
  alerts,
  onOpen,
  showServer = true,
}: {
  alerts: readonly FleetAlertRecord[];
  /** Opens the alert in place instead of in the list of alerts. */
  onOpen?: (id: string) => void;
  showServer?: boolean;
}) {
  const { go, href } = useNavigation();
  const { name } = useServers();
  return (
    <div className="listRows">
      {alerts.map((alert) => {
        const { note, title } = alertSummary(alert);
        const ended = alertEnd(alert) !== null;
        return (
          <a
            className="listRow"
            href={href("Fleet", "alerts", { item: alert.id })}
            key={alert.id}
            onClick={(event) =>
              followInApp(event, () =>
                onOpen
                  ? onOpen(alert.id)
                  : go("Fleet", "alerts", { item: alert.id }),
              )
            }
          >
            <Dot tone={ended ? "off" : alertSeverityTone(alert.severity)} />
            <span className="listRowMain alertLine">
              <strong>{title}</strong>
              <span>
                {[
                  showServer && alert.client_id && name(alert.client_id),
                  note,
                  stateWords(alert),
                ]
                  .filter(Boolean)
                  .join(", ")}
              </span>
            </span>
            <span className="listRowMeta">
              <Time value={alert.lifecycle?.triggered_at} />
            </span>
          </a>
        );
      })}
    </div>
  );
}

/** "acknowledged", or how it ended: "back to normal after 12 min". */
function stateWords(alert: FleetAlertRecord): string | null {
  const end = alertEnd(alert);
  if (end) {
    const lasted = lastedSeconds(alert);
    const label = end.label.charAt(0).toLowerCase() + end.label.slice(1);
    return lasted === null ? label : `${label} after ${durationText(lasted)}`;
  }
  const { key, label } = alertState(alert);
  return key === "attention" ? null : label.toLowerCase();
}
