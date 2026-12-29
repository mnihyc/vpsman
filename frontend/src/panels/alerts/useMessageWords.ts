import { useCallback, useMemo } from "react";
import { useConsole } from "../../console/ConsoleContext";
import type { FleetAlertRecord } from "../../types";
import { mergeAlerts } from "./alertList";
import { alertSummary } from "./alertSummary";
import type { Message } from "./messages";
import { useCurrentAlerts } from "./useCurrentAlerts";

/**
 * What a message was about. While its alert is loaded this is the measured
 * fact, "CPU use 94%: started", instead of the general title that was sent.
 */
export function useMessageWords(): (message: Message) => string {
  const { dashboard } = useConsole();
  const current = useCurrentAlerts();
  const { fleetAlertHistory } = dashboard;
  const alerts = useMemo(
    () =>
      new Map<string, FleetAlertRecord>(
        mergeAlerts(fleetAlertHistory, current).map((alert) => [alert.id, alert]),
      ),
    [current, fleetAlertHistory],
  );
  return useCallback(
    (message) => {
      const alert = message.alertId ? alerts.get(message.alertId) : undefined;
      if (!alert) return message.what;
      const { title } = alertSummary(alert);
      switch (message.webhook?.event_kind) {
        case "alert.triggered":
          return `${title}: started`;
        case "alert.resolved":
          return `${title}: cleared`;
        default:
          return title;
      }
    },
    [alerts],
  );
}
