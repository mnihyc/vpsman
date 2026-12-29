import { useMemo, useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { mergeAlerts } from "./alertList";
import { useCurrentAlerts } from "./useCurrentAlerts";
import type { WebhookFilter } from "./webhookFilter";
import {
  alertTestEvents,
  blankEventKind,
  type TestEvent,
} from "./webhookTest";

export type TestChoice =
  | { kind: "blank" }
  | { eventId: string; eventKind: string; kind: "other" }
  | { id: string; kind: "alert" };

const BLANK: TestChoice = { kind: "blank" };

/** What a webhook can be tested with, and what is chosen now. */
export function useTestEvents({
  expression,
  filter,
  webhookId,
}: {
  expression: string;
  filter: WebhookFilter;
  webhookId: string | null;
}) {
  const { dashboard } = useConsole();
  const { byId } = useServers();
  const current = useCurrentAlerts();
  const { fleetAlertHistory, webhookRuleDeliveries } = dashboard;
  const [picked, setPicked] = useState<TestChoice | null>(null);
  // Offered until something is picked. It changes with the condition, but not
  // because another alert starts or the test message was sent.
  const [first, setFirst] = useState<{
    choice: TestChoice;
    expression: string;
  } | null>(null);
  const pickedId = picked?.kind === "alert" ? picked.id : null;
  const firstId = first?.choice.kind === "alert" ? first.choice.id : null;
  const events = useMemo(
    () =>
      alertTestEvents({
        alerts: mergeAlerts(fleetAlertHistory, current),
        deliveries: webhookRuleDeliveries,
        expression,
        kept: new Set([pickedId, firstId].filter((id) => id !== null)),
        servers: byId,
        webhookId,
      }),
    [
      byId,
      current,
      expression,
      firstId,
      fleetAlertHistory,
      pickedId,
      webhookId,
      webhookRuleDeliveries,
    ],
  );
  // A real alert shows the most, so it comes first while there is one.
  const newest: TestChoice = events[0]?.id
    ? { id: events[0].id, kind: "alert" }
    : BLANK;
  if (
    dashboard.fleetAlertsEvidenceAvailable &&
    first?.expression !== expression
  ) {
    setFirst({ choice: newest, expression });
  }
  const offered = (choice: TestChoice | undefined | null) =>
    choice?.kind === "alert" && !events.some(({ id }) => id === choice.id)
      ? null
      : choice;
  const choice = offered(picked) ?? offered(first?.choice) ?? newest;
  return {
    choice,
    event: eventOf(choice, events, filter),
    events,
    setChoice: setPicked,
  };
}

function eventOf(
  choice: TestChoice,
  events: readonly TestEvent[],
  filter: WebhookFilter,
): Pick<TestEvent, "id" | "kind"> {
  switch (choice.kind) {
    case "alert": {
      const event = events.find(({ id }) => id === choice.id);
      return { id: choice.id, kind: event?.kind ?? blankEventKind(filter) };
    }
    case "other":
      return { id: choice.eventId.trim() || null, kind: choice.eventKind.trim() };
    case "blank":
      return { id: null, kind: blankEventKind(filter) };
  }
}
