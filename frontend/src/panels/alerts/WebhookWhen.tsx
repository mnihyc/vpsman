import { useWebhookNames } from "./useWebhookNames";
import { readWebhookFilter } from "./webhookFilter";
import { webhookWords } from "./webhookWords";

/** When a webhook sends, in words, or its expression where words would lie. */
export function WebhookWhen({ expression }: { expression: string }) {
  const names = useWebhookNames();
  return (
    <>
      {webhookWords(readWebhookFilter(expression), names) ?? (
        <code>{expression}</code>
      )}
    </>
  );
}
