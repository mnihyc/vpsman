import { useEffect, useRef, useState } from "react";
import { ConfirmationPrompt } from "../../components/ConfirmationPrompt";
import { useConsole } from "../../console/ConsoleContext";
import type {
  FleetAlertNotificationDeliveryRecord,
  WebhookRuleDeliveryRecord,
} from "../../types";
import { Button } from "../../ui/controls";
import { LoadingRows, toast } from "../../ui/display";
import { alertErrorText } from "./alertErrors";
import { MessageNames } from "./MessageNames";
import { messageLog, type Message } from "./messages";
import {
  processedResult,
  processPreview,
  processRequest,
  reviewHash,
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
  selected,
  status,
}: {
  selected?: readonly Message[];
  onClose: () => void;
  /** Something is still not delivered; the page keeps saying so. */
  onProblem: (sentence: string) => void;
  status: "failed" | "queued";
}) {
  // Freeze the IDs at the moment this review opens. No empty result or
  // missing source may turn the review into a global retry.
  const [picked] = useState(selected);
  function requestFor(kind: Message["kind"]) {
    const request = processPreview(status);
    if (!picked) return request;
    const ids = picked
      .filter((row) => row.kind === kind)
      .map((row) => row.id.slice(kind.length + 1))
      .sort();
    return ids.length
      ? { ...request, limit: ids.length, delivery_ids: ids }
      : null;
  }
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
      const hooks = requestFor("webhook");
      const destinations = requestFor("manual");
      const [webhooks, manual] = await Promise.all([
        mayReadWebhooks && hooks ? processWebhookRuleDeliveries(hooks) : [],
        destinations ? processFleetAlertNotifications(destinations) : [],
      ]);
      if (mine !== generation.current) return;
      // Validate both sources before enabling a send for either one.
      if (webhooks.length) reviewHash(webhooks);
      if (manual.length) reviewHash(manual);
      if (picked) {
        const ids = new Set(picked.map((row) => row.id));
        const returned = messageLog(webhooks, manual);
        if (
          returned.some((row) => !ids.has(row.id)) ||
          new Set(returned.map((row) => row.id)).size !== returned.length
        ) {
          throw new Error(
            "The control plane returned messages outside this selection. Nothing was sent.",
          );
        }
      }
      setReviewed({ manual, webhooks });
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
    const hooks = requestFor("webhook");
    const destinations = requestFor("manual");
    // Each kind is sent on its own, so one failure does not hide the other.
    const sends: Array<Promise<Processed[]>> = [];
    if (webhooks.length > 0 && hooks) {
      sends.push(processWebhookRuleDeliveries(processRequest(hooks, webhooks)));
    }
    if (manual.length > 0 && destinations) {
      sends.push(
        processFleetAlertNotifications(processRequest(destinations, manual)),
      );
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
      setReviewed(null);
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

  const messages = reviewed
    ? messageLog(reviewed.webhooks, reviewed.manual)
    : [];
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
                ? "Request the next attempt now. The normal retry limit still applies."
                : "Send now, before the next automatic run."}
            {picked &&
              count < picked.length &&
              ` ${picked.length - count} ${picked.length - count === 1 ? "message is" : "messages are"} no longer in this state.`}
            {!picked &&
              count > 0 &&
              ` This review spans all destinations, up to ${SEND_LIMIT} of each kind.`}
          </p>
        )
      }
      error={error ?? undefined}
      onCancel={onClose}
      onConfirm={() => reviewed && send(reviewed)}
      open
      pending={sending}
      title={
        status === "failed"
          ? "Retry failed messages?"
          : "Send waiting messages?"
      }
    >
      {error && !reviewed && (
        <Button size="sm" onClick={() => void review()}>
          Check again
        </Button>
      )}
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
