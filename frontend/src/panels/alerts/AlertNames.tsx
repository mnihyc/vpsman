import { useServers } from "../../console/navigation";
import type { FleetAlertRecord } from "../../types";
import { alertSummary } from "./alertSummary";

const SHOWN = 6;

/** The alerts an action is about, by name, with the rest as a number. */
export function AlertNames({ alerts }: { alerts: readonly FleetAlertRecord[] }) {
  const { name } = useServers();
  const more = alerts.length - SHOWN;
  return (
    <ul className="alertNames">
      {alerts.slice(0, SHOWN).map((alert) => (
        <li key={alert.id}>
          <span>{alertSummary(alert).title}</span>
          {alert.client_id && (
            <span className="muted">{name(alert.client_id)}</span>
          )}
        </li>
      ))}
      {more > 0 && <li className="muted">and {more} more</li>}
    </ul>
  );
}
