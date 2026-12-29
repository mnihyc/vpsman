import { useEffect, useRef, useState } from "react";
import {
  alertCategoryLabel,
  alertSeverityLabel,
} from "../../alertPresentation";
import { VpsCombobox } from "../../components/VpsCombobox";
import { useConsole } from "../../console/ConsoleContext";
import {
  ALERT_EVENT_CATEGORIES,
  ALERT_EVENT_SEVERITIES,
} from "../../generated/protocolContracts";
import type {
  FleetAlertNotificationDeliveryRecord,
  FleetAlertNotificationDispatchRequest,
} from "../../types";
import { Button, Checkbox, Field, Select } from "../../ui/controls";
import { LoadingRows, Notice, toast } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { alertErrorText } from "./alertErrors";
import { MessageNames } from "./MessageNames";
import { messageLog } from "./messages";
import { useOpenNotification } from "./notificationPart";
import {
  SEND_LIMIT,
  sendPreview,
  sendRequest,
  sentResult,
  type SendChoice,
} from "./sendReview";

const EVERYTHING: SendChoice = {
  category: "",
  clientId: "",
  includeMuted: false,
  severity: "",
};

type Reviewed = {
  request: FleetAlertNotificationDispatchRequest;
  rows: FleetAlertNotificationDeliveryRecord[];
};

/**
 * Sends current alerts to the destinations now. The list shows every message
 * and where it goes; exactly these are sent.
 */
export function SendNowSheet({ onClose }: { onClose: () => void }) {
  const { agents, dashboard } = useConsole();
  const { open } = useOpenNotification();
  const [choice, setChoice] = useState<SendChoice>(EVERYTHING);
  const [reviewed, setReviewed] = useState<Reviewed | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const generation = useRef(0);
  const running = useRef(false);
  const targets = dashboard.fleetAlertNotificationChannels.filter(
    (destination) => destination.enabled && !destination.configuration_error,
  );
  const key = JSON.stringify(choice);

  async function review() {
    const mine = ++generation.current;
    setReviewed(null);
    setError(null);
    setResult(null);
    try {
      const request = sendPreview(choice);
      const rows = await dashboard.dispatchFleetAlertNotifications(request);
      if (mine === generation.current) setReviewed({ request, rows });
    } catch (failure) {
      if (mine === generation.current) setError(alertErrorText(failure));
    }
  }

  // Another choice means other messages, so the list is made anew.
  useEffect(() => {
    void review();
    return () => {
      generation.current += 1;
    };
    // `key` stands for the whole choice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  async function send({ request, rows }: Reviewed) {
    if (running.current) return;
    running.current = true;
    setSending(true);
    setError(null);
    try {
      const sent = await dashboard.dispatchFleetAlertNotifications(
        sendRequest(request, rows),
      );
      const outcome = sentResult(rows.length, sent.length);
      if (outcome.attention) {
        setResult(outcome.sentence);
        setReviewed(null);
      } else {
        toast({ title: outcome.sentence.replace(/\.$/, "") });
        open("log");
      }
    } catch (failure) {
      setReviewed(null);
      setError(alertErrorText(failure));
    } finally {
      running.current = false;
      setSending(false);
    }
  }

  const messages = reviewed ? messageLog([], reviewed.rows) : [];
  const count = messages.length;
  const change = (part: Partial<SendChoice>) =>
    setChoice((current) => ({ ...current, ...part }));
  return (
    <Sheet
      closeDisabled={sending}
      description="To every destination that is on and takes the alert"
      footer={
        <>
          <Button disabled={sending} onClick={onClose}>
            {result ? "Close" : "Cancel"}
          </Button>
          <Button
            busy={sending}
            disabledReason={
              targets.length === 0
                ? "No destination is on"
                : count === 0 && "There is nothing to send"
            }
            onClick={() => reviewed && void send(reviewed)}
            variant="primary"
          >
            {count === 0
              ? "Send now"
              : `Send ${count} ${count === 1 ? "message" : "messages"}`}
          </Button>
        </>
      }
      onClose={onClose}
      open
      size="lg"
      title="Send current alerts"
    >
      <div className="alertForm">
        <div className="alertPair">
          <Field label="Severity">
            <Select
              onChange={(event) => change({ severity: event.target.value })}
              options={[
                { label: "Any severity", value: "" },
                ...[...ALERT_EVENT_SEVERITIES].reverse().map((value) => ({
                  label: `Only ${alertSeverityLabel(value).toLowerCase()}`,
                  value,
                })),
              ]}
              value={choice.severity}
            />
          </Field>
          <Field label="Kind of alert">
            <Select
              onChange={(event) => change({ category: event.target.value })}
              options={[
                { label: "Any kind", value: "" },
                ...ALERT_EVENT_CATEGORIES.map((value) => ({
                  label: alertCategoryLabel(value),
                  value,
                })),
              ]}
              value={choice.category}
            />
          </Field>
          <Field label="Server">
            <VpsCombobox
              agents={agents}
              ariaLabel="Server"
              onChange={(clientId) => change({ clientId })}
              placeholder="Any server"
              value={choice.clientId}
            />
          </Field>
        </div>
        <Checkbox
          checked={choice.includeMuted}
          label="Include muted alerts"
          onChange={(includeMuted) => change({ includeMuted })}
        />
        {error && (
          <Notice
            action={
              <Button onClick={() => void review()} size="sm">
                Check again
              </Button>
            }
            tone="bad"
          >
            {error}
          </Notice>
        )}
        {result && <Notice tone="warn">{result}</Notice>}
        {!error &&
          !result &&
          (!reviewed ? (
            <LoadingRows label="Loading the messages" rows={3} />
          ) : count === 0 ? (
            <p className="muted">
              {targets.length === 0
                ? "No destination is on, so nothing would be sent."
                : "No current alert matches a destination that is on."}
            </p>
          ) : (
            <section aria-label="Messages" className="alertPart">
              <h3>
                {count} {count === 1 ? "message" : "messages"}
              </h3>
              <MessageNames messages={messages} />
              <p className="muted">
                Alerts that went to the same destination a short while ago are
                left out.
                {new Set(messages.map(({ alertId }) => alertId)).size >=
                  SEND_LIMIT && ` One send covers ${SEND_LIMIT} alerts.`}
              </p>
            </section>
          ))}
      </div>
    </Sheet>
  );
}
