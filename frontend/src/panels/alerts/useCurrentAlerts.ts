import { createContext, useContext, useEffect, useMemo } from "react";
import { useConsole } from "../../console/ConsoleContext";
import type { FleetAlertRecord } from "../../types";
import { mergeAlerts } from "./alertList";

/**
 * One-time alerts, such as failed jobs, come from their own feed. It runs while
 * any alert page is open; mount this once for the whole area.
 */
export function useOneTimeAlertFeed(): void {
  const { dashboard } = useConsole();
  const { activateFleetAlertEventReview, deactivateFleetAlertEventReview } =
    dashboard;
  useEffect(() => {
    void activateFleetAlertEventReview();
    return deactivateFleetAlertEventReview;
  }, [activateFleetAlertEventReview, deactivateFleetAlertEventReview]);
}

/**
 * Everything that is wrong right now: ongoing alerts from the fleet snapshot,
 * and one-time alerts only once their feed has verified them.
 */
export function useSnapshotAlerts(): FleetAlertRecord[] {
  const { dashboard } = useConsole();
  const {
    fleetAlertEventReviewItems,
    fleetAlertEventReviewVerified,
    fleetAlertEventSearchItems,
    fleetAlerts,
  } = dashboard;
  return useMemo(
    () =>
      mergeAlerts(
        fleetAlertEventReviewVerified ? fleetAlertEventReviewItems : [],
        fleetAlertEventReviewVerified ? fleetAlertEventSearchItems : [],
        fleetAlerts.filter((alert) => alert.record_kind !== "event"),
      ),
    [
      fleetAlertEventReviewItems,
      fleetAlertEventReviewVerified,
      fleetAlertEventSearchItems,
      fleetAlerts,
    ],
  );
}

export const AlertCoverage = createContext<{
  alerts: FleetAlertRecord[];
  complete: boolean;
  eventsPaged: boolean;
  pending: boolean;
  retry: () => void;
} | null>(null);

export function useAlertCoverage() {
  const data = useContext(AlertCoverage);
  if (!data) throw new Error("Missing current alert feed");
  return data;
}

/** A linked alert may also be opened from Activity or Notifications. */
export function useCurrentAlerts() {
  const source = useContext(AlertCoverage);
  const snapshot = useSnapshotAlerts();
  return source?.alerts ?? snapshot;
}

const NONE: readonly FleetAlertRecord[] = [];

/** One alert by id, wherever the console has it: current or past. */
export function useAlert(
  id: string | null,
  known: readonly FleetAlertRecord[] = NONE,
): FleetAlertRecord | null {
  const { dashboard } = useConsole();
  const current = useCurrentAlerts();
  const { fleetAlertHistory, fleetAlerts } = dashboard;
  return useMemo(() => {
    if (!id) return null;
    const find = (alerts: readonly FleetAlertRecord[]) =>
      alerts.find((alert) => alert.id === id);
    return (
      find(current) ??
      find(fleetAlerts) ??
      find(fleetAlertHistory) ??
      find(known) ??
      null
    );
  }, [current, fleetAlertHistory, fleetAlerts, id, known]);
}

/** Who did something: "you", a name, or null when it is not known here. */
export function useOperatorName(): (id: string | null) => string | null {
  const { dashboard } = useConsole();
  const { operator, operators } = dashboard;
  return useMemo(
    () => (id) => {
      if (!id) return null;
      if (id === operator?.id) return "you";
      return operators.find((other) => other.id === id)?.username ?? null;
    },
    [operator?.id, operators],
  );
}
