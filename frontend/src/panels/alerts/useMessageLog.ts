import { useEffect, useMemo, useRef, useState } from "react";
import { apiGet } from "../../api";
import { useConsole } from "../../console/ConsoleContext";
import type {
  FleetAlertNotificationDeliveryRecord,
  WebhookRuleDeliveryRecord,
} from "../../types";
import { alertErrorText } from "./alertErrors";
import {
  messageLog,
  messagesInView,
  storedStates,
  type Message,
  type MessageView,
} from "./messages";
import { useMayReadWebhooks } from "./useMayReadWebhooks";

const ROWS_PER_STATE = 200;

type Extra = {
  manual: FleetAlertNotificationDeliveryRecord[];
  webhooks: WebhookRuleDeliveryRecord[];
};
const NONE: Extra = { manual: [], webhooks: [] };

/**
 * The messages of one view. The newest ones come with the fleet data and stay
 * live. When that part of the log is full, a view such as "Failed" asks for
 * its own messages, because the newest ones may not contain a single one.
 */
export function useMessageLog(view: MessageView) {
  const { dashboard } = useConsole();
  const mayReadWebhooks = useMayReadWebhooks();
  const {
    apiToken,
    fleetAlertNotifications,
    fleetAlertNotificationsTruncated,
    webhookRuleDeliveries,
    webhookRuleDeliveriesTruncated,
  } = dashboard;
  const askWebhooks =
    view !== "all" && mayReadWebhooks && webhookRuleDeliveriesTruncated;
  const askManual = view !== "all" && fleetAlertNotificationsTruncated;
  const [extra, setExtra] = useState<Extra>(NONE);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const generation = useRef(0);

  useEffect(() => {
    const mine = ++generation.current;
    setExtra(NONE);
    setError(null);
    if (view === "all" || (!askWebhooks && !askManual)) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const states = storedStates(view);
    const read = async <T>(path: string, ask: boolean): Promise<T[]> =>
      ask
        ? (
            await Promise.all(
              states.map((status) =>
                apiGet<T[]>(
                  `${path}?status=${status}&limit=${ROWS_PER_STATE}`,
                  apiToken,
                ),
              ),
            )
          ).flat()
        : [];
    Promise.all([
      read<WebhookRuleDeliveryRecord>("/api/v1/webhook-deliveries", askWebhooks),
      read<FleetAlertNotificationDeliveryRecord>(
        "/api/v1/fleet-alert-notifications",
        askManual,
      ),
    ])
      .then(([webhooks, manual]) => {
        if (mine === generation.current) setExtra({ manual, webhooks });
      })
      .catch((failure) => {
        if (mine === generation.current) setError(alertErrorText(failure));
      })
      .finally(() => {
        if (mine === generation.current) setLoading(false);
      });
    return () => {
      generation.current += 1;
    };
  }, [apiToken, askManual, askWebhooks, attempt, view]);

  const messages = useMemo<Message[]>(
    () =>
      messageLog(
        // The live row is the newer one when both lists have it.
        unique([...webhookRuleDeliveries, ...extra.webhooks]),
        unique([...fleetAlertNotifications, ...extra.manual]),
      ),
    [extra, fleetAlertNotifications, webhookRuleDeliveries],
  );
  return {
    /** Older messages exist that are not loaded. */
    capped: webhookRuleDeliveriesTruncated || fleetAlertNotificationsTruncated,
    error,
    loading,
    messages,
    retry: () => setAttempt((count) => count + 1),
    shown: useMemo(() => messagesInView(messages, view), [messages, view]),
  };
}

function unique<T extends { id: string }>(rows: readonly T[]): T[] {
  const byId = new Map<string, T>();
  for (const row of rows) if (!byId.has(row.id)) byId.set(row.id, row);
  return [...byId.values()];
}
