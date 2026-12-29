import { alertEnd, presentFleetAlert } from "../../alertPresentation";
import type { FleetAlertRecord } from "../../types";
import type { Tone } from "../../ui/display";
import { alertNote } from "./alertActions";
import { messageError, messageLook, type Message } from "./messages";

/** What happened to one alert, oldest first. */
export type AlertEvent = {
  at: string;
  key: string;
  note: string | null;
  /** Opens the message in the log. */
  message: Message | null;
  state: { label: string; tone: Tone } | null;
  text: string;
};

export function alertTimeline(
  alert: FleetAlertRecord,
  messages: readonly Message[],
  operatorName: (id: string | null) => string | null,
): AlertEvent[] {
  const facts = presentFleetAlert(alert);
  if (facts.malformed) return [];
  const by = (id: string | null) => {
    const name = operatorName(id);
    return name ? ` by ${name}` : "";
  };
  const events: AlertEvent[] = [
    event("started", alert.lifecycle.triggered_at, "Started"),
    ...messages
      .filter((message) => message.alertId === alert.id)
      .map((message): AlertEvent => {
        const { label, tone } = messageLook(message.state);
        return {
          at: message.createdAt,
          key: message.id,
          message,
          note: message.state==="delivered"?null:messageError(message.error),
          state: { label, tone },
          text:
            message.kind === "manual"
              ? `Message to ${message.via.name}, sent by hand`
              : `Message to ${message.via.name}`,
        };
      }),
  ];
  // Only the latest change is stored with the alert; earlier ones are in the
  // activity log.
  if (alert.state_updated_at) {
    events.push(
      event(
        "changed",
        alert.state_updated_at,
        `${CHANGED[facts.operatorState ?? "open"]}${by(alert.state_actor_id)}`,
        alertNote(alert),
      ),
    );
  }
  const end = alertEnd(alert);
  if (end && alert.lifecycle.resolved_at) {
    events.push(
      event(
        "ended",
        alert.lifecycle.resolved_at,
        end.kind === "person"
          ? `Closed${by(alert.lifecycle.resolution_actor_id) || " by hand"}`
          : end.label,
        alert.lifecycle.resolution_note,
      ),
    );
  }
  return events
    .map((entry, index) => ({ entry, index }))
    .sort(
      (left, right) =>
        Date.parse(left.entry.at) - Date.parse(right.entry.at) ||
        left.index - right.index,
    )
    .map(({ entry }) => entry);
}

const CHANGED: Record<string, string> = {
  acknowledged: "Acknowledged",
  escalated: "Marked urgent",
  muted: "Muted",
  open: "Reopened",
};

function event(
  key: string,
  at: string,
  text: string,
  note: string | null = null,
): AlertEvent {
  return { at, key, message: null, note, state: null, text };
}
