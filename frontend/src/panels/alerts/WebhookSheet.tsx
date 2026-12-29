import { Ellipsis } from "lucide-react";
import { useConsole } from "../../console/ConsoleContext";
import type { WebhookRuleRecord } from "../../types";
import { Button, IconButton, Menu, Switch } from "../../ui/controls";
import {
  CodeBlock,
  CopyValue,
  Empty,
  Facts,
  LoadingRows,
} from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { Disclosure } from "../../ui/page";
import { DEFAULT_WEBHOOK_BODY_TEMPLATE } from "../../webhookTemplate";
import { formatTime } from "../../utils";
import { timeWords } from "./checkWords";
import { MessageRows } from "./MessageRows";
import { messageLog } from "./messages";
import { useOpenNotification } from "./notificationPart";
import { SheetPart } from "./SheetPart";
import type { WebhookActions } from "./useWebhookActions";
import { readWebhookFilter } from "./webhookFilter";
import { WebhookWhen } from "./WebhookWhen";

const MESSAGES_SHOWN = 5;

/** One webhook: when it sends, where to, and what became of it lately. */
export function WebhookSheet({
  actions,
  id,
  onClose,
}: {
  actions: WebhookActions;
  /** Null keeps the sheet closed. */
  id: string | null;
  onClose: () => void;
}) {
  const { dashboard } = useConsole();
  const { open } = useOpenNotification();
  const webhook =
    dashboard.webhookRules.find((candidate) => candidate.id === id) ?? null;
  const loaded =
    dashboard.webhookRules.length > 0 ||
    dashboard.fleetAlertsEvidenceAvailable ||
    Boolean(dashboard.apiError);
  return (
    <Sheet
      actions={
        webhook &&
        actions.allowed && (
          <Menu
            items={[
              {
                label: "Duplicate",
                onSelect: () => open({ id: webhook.id, kind: "webhook-copy" }),
              },
              {
                label: "Delete…",
                onSelect: () => actions.remove([webhook], onClose),
                separatorBefore: true,
                tone: "danger",
              },
            ]}
            label="More actions"
            trigger={<IconButton icon={Ellipsis} label="More actions" />}
          />
        )
      }
      footer={
        webhook &&
        actions.allowed && (
          <>
            <span data-align="start">
              <Switch
                checked={webhook.enabled}
                disabled={actions.busy}
                label={webhook.enabled ? "On" : "Off"}
                onChange={(enabled) => actions.setEnabled(enabled, [webhook])}
              />
            </span>
            <Button
              onClick={() => open({ id: webhook.id, kind: "webhook-test" })}
            >
              Test…
            </Button>
            <Button
              onClick={() => open({ id: webhook.id, kind: "webhook-edit" })}
              variant="primary"
            >
              Edit webhook
            </Button>
          </>
        )
      }
      onClose={onClose}
      open={id !== null}
      size="lg"
      title={webhook?.name ?? "Webhook"}
    >
      {webhook ? (
        <div className="alertDetail">
          {actions.failure}
          <WebhookDetail webhook={webhook} />
        </div>
      ) : loaded ? (
        <Empty
          actions={<Button onClick={onClose}>Show all webhooks</Button>}
          title="This webhook does not exist"
        >
          It may have been deleted. Its messages are still in the log.
        </Empty>
      ) : (
        <LoadingRows label="Loading the webhook" rows={4} />
      )}
    </Sheet>
  );
}

function WebhookDetail({ webhook }: { webhook: WebhookRuleRecord }) {
  const { dashboard } = useConsole();
  const messages = messageLog(
    dashboard.webhookRuleDeliveries.filter(
      (delivery) => delivery.rule_id === webhook.id,
    ),
    [],
  ).slice(0, MESSAGES_SHOWN);
  const { topic } = readWebhookFilter(webhook.expression);
  return (
    <div className="alertDetail">
      <Facts
        items={[
          {
            label: "Sends when",
            value: <WebhookWhen expression={webhook.expression} />,
          },
          {
            label: "To",
            value: <CopyValue label="address" value={webhook.target} />,
          },
          {
            label: "Message",
            value:
              webhook.body_template === DEFAULT_WEBHOOK_BODY_TEMPLATE
                ? "Standard"
                : webhook.body_template.trim()
                  ? "Own text"
                  : "Short",
          },
          {
            label: "Signature",
            value: webhook.signing_secret_set
              ? "Signed, so the receiver can check who sent it"
              : "Not signed",
          },
          // Alerts are always sent, whatever this says.
          webhook.cooldown_secs > 0 &&
            topic !== "alerts" && {
              label: "At most",
              value: `one message every ${timeWords(webhook.cooldown_secs)}`,
            },
          Boolean(webhook.notes) && { label: "Notes", value: webhook.notes },
        ]}
      />
      <SheetPart title="Latest messages">
        {messages.length > 0 ? (
          <MessageRows messages={messages} />
        ) : (
          <p className="muted">
            {dashboard.webhookRuleDeliveriesTruncated
              ? "None in the newest part of the log."
              : "Nothing was sent yet."}
          </p>
        )}
      </SheetPart>
      <Disclosure label="Technical details">
        <div className="alertTechnical">
          <Facts
            items={[
              {
                label: "Webhook ID",
                value: <CopyValue label="webhook ID" value={webhook.id} />,
              },
              { label: "Expression", value: <code>{webhook.expression}</code> },
              { label: "Created", value: formatTime(webhook.created_at) },
              { label: "Changed", value: formatTime(webhook.updated_at) },
            ]}
          />
          {webhook.body_template.trim() && (
            <CodeBlock copyLabel="Copy message text" wrap>
              {webhook.body_template}
            </CodeBlock>
          )}
        </div>
      </Disclosure>
    </div>
  );
}
