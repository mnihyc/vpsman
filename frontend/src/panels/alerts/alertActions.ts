import { presentFleetAlert } from "../../alertPresentation";
import type {
  FleetAlertBulkResolveRequest,
  FleetAlertRecord,
  FleetAlertStateBulkRequest,
  FleetAlertStateRecord,
} from "../../types";

/** The control plane changes at most this many alerts in one all-or-none call. */
export const MAX_ALERTS_PER_CHANGE = 1_000;
const MAX_NOTE_BYTES = 1_024;
const SHORTEST_MUTE = 60;
const LONGEST_MUTE = 90 * 86_400;

export type AlertAction = "acknowledge" | "clear" | "escalate" | "mute";

/** Sent when nobody typed a note; never shown as if a person had written it. */
const DEFAULT_REASONS: Record<AlertAction, string> = {
  acknowledge: "panel acknowledgement",
  clear: "panel triage reset to open",
  escalate: "panel escalation",
  mute: "panel mute",
};
const DEFAULT_REASON_TEXTS = new Set(Object.values(DEFAULT_REASONS));

/** The note a person left with the last change, if they left one. */
export function alertNote(alert: FleetAlertRecord): string | null {
  const reason = alert.state_reason?.trim();
  return reason && !DEFAULT_REASON_TEXTS.has(reason) ? reason : null;
}

/** The chosen alerts this action would change. */
export function alertsFor(
  action: AlertAction | "close",
  alerts: readonly FleetAlertRecord[],
): FleetAlertRecord[] {
  return alerts.filter((alert) => {
    const facts = presentFleetAlert(alert);
    if (!facts.current) return false;
    switch (action) {
      case "acknowledge":
        return facts.operatorState !== "acknowledged";
      case "clear":
        return facts.operatorState !== "open";
      case "close":
        return facts.resolvableIncident;
      case "escalate":
        return facts.operatorState !== "escalated";
      case "mute":
        return true;
    }
  });
}

export function alertChangeRequest(
  action: AlertAction,
  alerts: readonly FleetAlertRecord[],
  { mutedForSecs, note }: { mutedForSecs?: number; note?: string } = {},
): FleetAlertStateBulkRequest {
  return {
    action,
    items: alerts.map((alert) => ({
      alert_id: alert.id,
      expected_revision: alert.state_revision ?? 0,
    })),
    muted_for_secs: action === "mute" ? (mutedForSecs ?? null) : null,
    reason: note?.trim() || DEFAULT_REASONS[action],
    confirmed: true,
  };
}

/**
 * Undo is exact only when nobody had touched any of the alerts: the control
 * plane can go back to "not looked at", but not to an earlier mute or note.
 */
export function canUndoChange(alerts: readonly FleetAlertRecord[]): boolean {
  return alerts.every(
    (alert) => presentFleetAlert(alert).operatorState === "open",
  );
}

/** Undo refers to the revisions the change just produced, not to older ones. */
export function undoRequest(
  states: readonly FleetAlertStateRecord[],
): FleetAlertStateBulkRequest {
  return {
    action: "clear",
    items: states.map((state) => ({
      alert_id: state.alert_id,
      expected_revision: state.revision,
    })),
    muted_for_secs: null,
    reason: DEFAULT_REASONS.clear,
    confirmed: true,
  };
}

export function closeRequest(
  alerts: readonly FleetAlertRecord[],
  reason: string,
): FleetAlertBulkResolveRequest {
  return {
    confirmed: true,
    items: alerts.map((alert) => ({
      alert_id: alert.id,
      expected_trigger_generation: alert.lifecycle.trigger_generation,
    })),
    reason: reason.trim(),
  };
}

/**
 * True while the alerts are still what the person decided about. When one of
 * them changed meanwhile, the open form is closed instead of sent.
 */
export function stillAsChosen(
  chosen: readonly FleetAlertRecord[],
  current: readonly FleetAlertRecord[],
  purpose: "change" | "close",
): boolean {
  const byId = new Map(current.map((alert) => [alert.id, alert]));
  return chosen.every((before) => {
    const now = byId.get(before.id);
    if (!now) return false;
    const was = presentFleetAlert(before);
    const is = presentFleetAlert(now);
    const sameProblem =
      now.lifecycle.trigger_generation === before.lifecycle.trigger_generation;
    return purpose === "close"
      ? is.resolvableIncident && sameProblem
      : !was.malformed &&
          !is.malformed &&
          is.operatorState === was.operatorState &&
          is.lifecycleState === was.lifecycleState &&
          now.state_revision === before.state_revision &&
          sameProblem;
  });
}

/* Muting --------------------------------------------------------------------------- */

export const MUTE_CHOICES = [
  3_600,
  4 * 3_600,
  8 * 3_600,
  86_400,
  7 * 86_400,
] as const;

export const DEFAULT_MUTE = 4 * 3_600;

export function muteProblem(seconds: number | null): string | null {
  return seconds !== null &&
    Number.isInteger(seconds) &&
    seconds >= SHORTEST_MUTE &&
    seconds <= LONGEST_MUTE
    ? null
    : "Enter a time from 1 minute to 90 days";
}

export function noteProblem(note: string): string | null {
  return new TextEncoder().encode(note.trim()).length > MAX_NOTE_BYTES
    ? `Use at most ${MAX_NOTE_BYTES.toLocaleString("en")} characters`
    : null;
}
