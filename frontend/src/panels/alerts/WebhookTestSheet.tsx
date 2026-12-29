import { AlertDefinitions } from "./AlertDefinitions";
import { useEffect, useRef, useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import type {
  WebhookRuleDeliveryRecord,
  WebhookRuleDispatchRequest,
  WebhookRuleRecord,
} from "../../types";
import { Button } from "../../ui/controls";
import { Empty, LoadingRows, Notice } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { alertErrorText } from "./alertErrors";
import { MessagePreview } from "./MessagePreview";
import { messageError, webhookMessage } from "./messages";
import { MessageStatus } from "./MessageState";
import { useOpenNotification } from "./notificationPart";
import { testSendPreview, testSendRequest } from "./sendReview";
import { TestEventFields } from "./TestEventFields";
import { useTestEvents } from "./useTestEvents";
import {
  addressHost,
  draftFromWebhook,
  webhookPreviewRequest,
} from "./webhookDraft";
import { readWebhookFilter } from "./webhookFilter";
import { nothingSentReason, previewOutcome } from "./webhookTest";

/** Shows what a saved webhook sends for one event, and sends exactly that. */
export function WebhookTestSheet({
  id,
  onClose,
}: {
  id: string;
  onClose: () => void;
}) {
  const { dashboard } = useConsole();
  const webhook = dashboard.webhookRules.find(
    (candidate) => candidate.id === id,
  );
  if (webhook) return <TestForm onClose={onClose} webhook={webhook} />;
  return (
    <Sheet onClose={onClose} open size="lg" title="Test webhook">
      <AlertDefinitions source="webhook rules" requireCurrent>
        <Empty
          actions={<Button onClick={onClose}>Show all webhooks</Button>}
          title="This webhook does not exist"
        >
          It may have been deleted.
        </Empty>
      </AlertDefinitions>
    </Sheet>
  );
}

type Previewed = {
  request: WebhookRuleDispatchRequest;
  rows: WebhookRuleDeliveryRecord[];
};

function TestForm({
  onClose,
  webhook,
}: {
  onClose: () => void;
  webhook: WebhookRuleRecord;
}) {
  const { dashboard } = useConsole();
  const { open } = useOpenNotification();
  const { choice, event, events, setChoice } = useTestEvents({
    expression: webhook.expression,
    filter: readWebhookFilter(webhook.expression),
    webhookId: webhook.id,
  });
  const generation = useRef(0);
  const sending = useRef(false);
  const [busy, setBusy] = useState<"preview" | "send" | null>(null);
  const [previewed, setPreviewed] = useState<Previewed | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sentId, setSentId] = useState<string | null>(null);

  async function preview() {
    const mine = ++generation.current;
    const asked = event;
    setBusy("preview");
    setPreviewed(null);
    setReason(null);
    setError(null);
    setSentId(null);
    try {
      const request = testSendPreview(webhook.id, asked.kind, asked.id);
      const rows = await dashboard.dispatchWebhookRules(request);
      if (mine !== generation.current) return;
      if (rows.length > 0) {
        setPreviewed({ request, rows });
        return;
      }
      // No message: the other preview knows why.
      const explained = await dashboard.dryRunWebhookRule(
        webhookPreviewRequest(draftFromWebhook(webhook), asked.kind, asked.id),
      );
      if (mine !== generation.current) return;
      setReason(
        previewOutcome(explained, asked).reason ?? nothingSentReason(webhook),
      );
    } catch (failure) {
      if (mine === generation.current) setError(alertErrorText(failure));
    } finally {
      if (mine === generation.current) setBusy(null);
    }
  }

  // A chosen event shows its message at once; a typed one when it is complete.
  const key = `${webhook.id}:${webhook.updated_at}:${choice.kind === "other" ? "other" : (event.id ?? event.kind)}`;
  useEffect(() => {
    if (choice.kind === "other") {
      generation.current += 1;
      setBusy(null);
      setPreviewed(null);
      setReason(null);
      setError(null);
      setSentId(null);
    } else {
      void preview();
    }
    return () => {
      generation.current += 1;
    };
    // `key` stands for everything the preview depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  async function send() {
    if (!previewed || sending.current) return;
    sending.current = true;
    setBusy("send");
    setError(null);
    try {
      const sent = await dashboard.dispatchWebhookRules(
        testSendRequest(previewed.request, previewed.rows),
      );
      if (sent.length > 0) setSentId(sent[0].id);
      else setReason(nothingSentReason(webhook));
    } catch (failure) {
      setError(alertErrorText(failure));
    } finally {
      sending.current = false;
      setBusy(null);
    }
  }

  const row = previewed?.rows[0];
  const sent = dashboard.webhookRuleDeliveries.find(({ id }) => id === sentId);
  return (
    <Sheet
      closeDisabled={busy === "send"}
      description={`Sends to ${addressHost(webhook.target)}`}
      footer={
        <>
          <Button disabled={busy === "send"} onClick={onClose}>
            Close
          </Button>
          <Button
            busy={busy === "send"}
            disabledReason={
              !webhook.enabled
                ? "This webhook is off. Turn it on to send a test"
                : sentId
                  ? "This event was sent. Choose another one to test again"
                  : !previewed && "Choose an event this webhook reacts to"
            }
            onClick={() => void send()}
            variant="primary"
          >
            Send test
          </Button>
        </>
      }
      onClose={onClose}
      open
      size="lg"
      title={`Test ${webhook.name}`}
    >
      <div className="alertForm">
        <TestEventFields choice={choice} events={events} onChange={setChoice} />
        {choice.kind === "other" && (
          <div>
            <Button
              busy={busy === "preview"}
              disabledReason={!event.kind && "Enter the kind of event"}
              onClick={() => void preview()}
              size="sm"
            >
              Show message
            </Button>
          </div>
        )}
        {sent && <Sent delivery={sent} onOpen={open} />}
        {error && (
          <Notice
            action={
              <Button onClick={() => void preview()} size="sm">
                Check again
              </Button>
            }
            tone="bad"
          >
            {error}
          </Notice>
        )}
        {reason && <Notice tone="warn">{reason}</Notice>}
        {row ? (
          <MessagePreview
            message={row.message}
            payload={row.payload}
            servers={row.matched_vps}
          />
        ) : (
          busy === "preview" && (
            <LoadingRows label="Loading the message" rows={3} />
          )
        )}
      </div>
    </Sheet>
  );
}

/** What became of the test message; it updates while this stays open. */
function Sent({
  delivery,
  onOpen,
}: {
  delivery: WebhookRuleDeliveryRecord;
  onOpen: ReturnType<typeof useOpenNotification>["open"];
}) {
  const message = webhookMessage(delivery);
  const problem = messageError(message.error);
  return (
    <Notice
      action={
        <Button
          onClick={() => onOpen({ id: message.id, kind: "message" })}
          size="sm"
        >
          Open in the log
        </Button>
      }
      title={<MessageStatus message={message} />}
      tone={
        message.state === "delivered"
          ? "ok"
          : message.state === "gave_up"
            ? "bad"
            : "info"
      }
    >
      {problem ??
        (message.state === "delivered"
          ? "The receiver accepted the test message."
          : "The test message is on its way.")}
    </Notice>
  );
}
