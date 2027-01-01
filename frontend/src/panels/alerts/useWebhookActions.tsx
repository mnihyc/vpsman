import { useConsole } from "../../console/ConsoleContext";
import type { WebhookRuleRecord } from "../../types";
import { cancelWords, messageLog } from "./messages";
import { useConfigurationActions } from "./useConfigurationActions";
import { useWebhookNames } from "./useWebhookNames";
import { addressHost } from "./webhookDraft";
import { readWebhookFilter } from "./webhookFilter";
import { webhookWords } from "./webhookWords";

/** Turning webhooks on or off and deleting them, with what it sets off. */
export function useWebhookActions() {
  const { dashboard,permissions } = useConsole();
  const names = useWebhookNames();
  const { webhookRuleDeliveries, webhookRules } = dashboard;

  const canceled = (webhooks: readonly WebhookRuleRecord[]) =>
    cancelWords(messageLog(webhookRuleDeliveries, []), webhooks);

  return useConfigurationActions<WebhookRuleRecord>({
    canManage: permissions.manageNotifications,
    deleteDetail: (webhooks) => (
      <>
        {canceled(webhooks)} What was already sent stays in the message log. This cannot
        be undone.
      </>
    ),
    items: webhookRules,
    mutate: dashboard.bulkMutateWebhookRules,
    noun: "webhook",
    switchDetail: (enabled, webhooks) => {
      if (!enabled) return canceled(webhooks);
      return (
        <>
          <p>From now on messages leave this console:</p>
          <ul className="alertNames">
            {webhooks.map((webhook) => (
              <li key={webhook.id}>
                <strong>{addressHost(webhook.target)}</strong>
                <span className="muted">
                  {webhookWords(readWebhookFilter(webhook.expression), names) ??
                    webhook.expression}
                </span>
              </li>
            ))}
          </ul>
        </>
      );
    },
  });
}

export type WebhookActions = ReturnType<typeof useWebhookActions>;
