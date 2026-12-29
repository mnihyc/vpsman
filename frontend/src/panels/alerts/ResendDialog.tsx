import { useEffect, useRef, useState } from "react";
import { ConfirmationPrompt } from "../../components/ConfirmationPrompt";
import { useConsole } from "../../console/ConsoleContext";
import type {
  FleetAlertNotificationDeliveryRecord,
  WebhookRuleDeliveryRecord,
} from "../../types";
import { LoadingRows, toast } from "../../ui/display";
import { alertErrorText } from "./alertErrors";
import { MessageNames } from "./MessageNames";
import { messageLog } from "./messages";
import {
  processedResult,
  processPreview,
  processRequest,
  SEND_LIMIT,
} from "./sendReview";
import { useMayReadWebhooks } from "./useMayReadWebhooks";

type Processed =
  | FleetAlertNotificationDeliveryRecord
  | WebhookRuleDeliveryRecord;
type Reviewed = {
  manual: FleetAlertNotificationDeliveryRecord[];
  webhooks: WebhookRuleDeliveryRecord[];
};

/**
 * Sends failed or waiting messages now instead of at their next turn. The list
 * is what will be sent: a message that changes meanwhile stops the action.
 */
export function ResendDialog({
  onClose,
  onProblem,
  status,
}: {
  onClose: () => void;
  /** Something is still not delivered; the page keeps saying so. */
  onProblem: (sentence: string) => void;
  status: "failed" | "queued";
}) {
  const { dashboard } = useConsole();
  const mayReadWebhooks = useMayReadWebhooks();
  const [reviewed, setReviewed] = useState<Reviewed | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const generation = useRef(0);
  const { processFleetAlertNotifications, processWebhookRuleDeliveries } =
    dashboard;

  async function review() {
    const mine = ++generation.current;
    setReviewed(null);
    setError(null);
    try {
      const request = processPreview(status);
      const [webhooks, manual] = await Promise.all([
        mayReadWebhooks
          ? processWebhookRuleDeliveries(request)
          : Promise.resolve<WebhookRuleDeliveryRecord[]>([]),
        processFleetAlertNotifications(request),
      ]);
      if (mine === generation.current) setReviewed({ manual, webhooks });
    } catch (failure) {
      if (mine === generation.current) setError(alertErrorText(failure));
    }
  }

  useEffect(() => {
    void review();
    return () => {
      generation.current += 1;
    };
    // The review belongs to the opening of this dialog, not to later renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function send({ manual, webhooks }: Reviewed) {
    setSending(true);
    setError(null);
    const request = processPreview(status);
    // Each kind is sent on its own, so one failure does not hide the other.
    const sends: Array<Promise<Processed[]>> = [];
    if (webhooks.length > 0) {
      sends.push(processWebhookRuleDeliveries(processRequest(request, webhooks)));
    }
    if (manual.length > 0) {
      sends.push(processFleetAlertNotifications(processRequest(request, manual)));
    }
    const results = await Promise.allSettled(sends);
    setSending(false);
    const done = results.flatMap((result) =>
      result.status === "fulfilled" ? result.value : [],
    );
    const refused = results.flatMap((result) =>
      result.status === "rejected" ? [alertErrorText(result.reason)] : [],
    );
    if (refused.length > 0 && done.length === 0) {
      setError([...new Set(refused)].join(" "));
      return;
    }
    const result = processedResult(done);
    if (result.attention || refused.length > 0) {
      onProblem([result.sentence, ...new Set(refused)].join(" "));
    } else {
      toast({ title: result.sentence.replace(/\.$/, "") });
    }
    onClose();
  }

  const messages = reviewed ? messageLog(reviewed.webhooks, reviewed.manual) : [];
  const count = messages.length;
  const verb = status === "failed" ? "Retry" : "Send";
  return (
    <ConfirmationPrompt
      cancelLabel={reviewed && count === 0 ? "Close" : "Cancel"}
      confirmDisabled={count === 0}
      confirmLabel={
        count === 0
          ? `${verb} messages`
          : `${verb} ${count} ${count === 1 ? "message" : "messages"}`
      }
      detail={
        reviewed && (
          <p>
            {count === 0
              ? status === "failed"
                ? "No message is waiting for another attempt."
                : "No message is waiting."
              : status === "failed"
                ? "They would be tried again by themselves, but later."
                : "They would go out by themselves in a moment."}
            {count >= SEND_LIMIT && ` This covers the newest ${SEND_LIMIT}.`}
          </p>
        )
      }
      error={error ?? undefined}
      onCancel={onClose}
      onConfirm={() => reviewed && void send(reviewed)}
      open
      pending={sending}
      title={
        status === "failed" ? "Retry failed messages?" : "Send waiting messages?"
      }
    >
      {!reviewed && !error ? (
        <LoadingRows label="Loading the messages" rows={3} />
      ) : (
        count > 0 && (
          <div className="alertReview">
            <MessageNames messages={messages} />
          </div>
        )
      )}
    </ConfirmationPrompt>
  );
}
