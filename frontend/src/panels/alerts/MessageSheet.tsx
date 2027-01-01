import { DeliveryAction } from "./MessageRows";
import { useDeliveryHistory } from "./useDeliveryHistory";
import { useConsole } from "../../console/ConsoleContext";
import { RouteLink, ServerLink } from "../../console/navigation";
import { Button } from "../../ui/controls";
import {
  CodeBlock,
  CopyValue,
  Empty,
  Facts,
  LoadingRows,
  Notice,
  Time,
} from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { Disclosure } from "../../ui/page";

import { MessageStatus, RetryTime } from "./MessageState";
import { messageError, type Message } from "./messages";
import { notificationTab } from "./notificationRoute";
import { useMessageWords } from "./useMessageWords";

const SERVERS_SHOWN = 20;
/** The control plane tries this often before it gives up. */
const ATTEMPTS = 4;

/** One message: what it said, whether it arrived, and what happens next. */
export function MessageSheet({
  id,
  messages,
  onClose,
}: {
  /** Null keeps the sheet closed. */
  id: string | null;
  messages: readonly Message[];
  onClose: () => void;
}) {
  const { dashboard } = useConsole();
  const words = useMessageWords();
  const listed = messages.find((candidate) => candidate.id === id);
  const history = useDeliveryHistory(
    id && !listed ? { kind: "message", id } : null,
  );
  const message =
    listed ?? history.messages.find((candidate) => candidate.id === id) ?? null;
  const loaded =
    messages.length > 0 ||
    dashboard.fleetAlertsEvidenceAvailable ||
    Boolean(dashboard.apiError);
  return (
    <Sheet
      onClose={onClose}
      open={id !== null}
      size="lg"
      title={message ? words(message) : "Message"}
    >
      {message ? (
        <div className="alertDetail">
          <div className="btnRow">
            <DeliveryAction
              key={message.id}
              message={message}
              refresh={history.refresh}
            />
          </div>
          <MessageDetail message={message} />
        </div>
      ) : history.error ? (
        <Notice
          tone="bad"
          action={<Button onClick={history.refresh}>Try again</Button>}
        >
          {history.error}
        </Notice>
      ) : loaded && !history.loading ? (
        <Empty
          actions={<Button onClick={onClose}>Show the message log</Button>}
          title="This message is no longer available"
        >
          {id?.startsWith("webhook:") && !history.hooks
            ? "Your account may not read webhook deliveries."
            : "The link may be incorrect or the message was removed."}
        </Empty>
      ) : (
        <LoadingRows label="Loading the message" rows={4} />
      )}
    </Sheet>
  );
}

function MessageDetail({ message }: { message: Message }) {
  const error = messageError(message.error);
  const { servers, webhook } = message;
  return (
    <div className="alertDetail">
      {error && message.state !== "delivered" && (
        <Notice
          title={
            message.state === "retrying"
              ? "The last attempt failed"
              : message.state === "gave_up"
                ? "This message was not delivered"
                : "This message was not sent"
          }
          tone={
            message.state === "gave_up"
              ? "bad"
              : message.state === "canceled"
                ? "info"
                : "warn"
          }
        >
          {error}
          {message.state === "gave_up" &&
            `. After ${ATTEMPTS} attempts it is not tried again.`}
        </Notice>
      )}
      <Facts
        items={[
          { label: "State", value: <MessageStatus message={message} /> },
          {
            label: message.kind === "webhook" ? "Webhook" : "Destination",
            value: (
              <RouteLink
                subpage="webhooks"
                tab={
                  notificationTab({
                    id: message.via.id,
                    kind:
                      message.kind === "webhook" ? "webhook" : "destination",
                  }) ?? undefined
                }
                view="Observability"
              >
                {message.via.name}
              </RouteLink>
            ),
          },
          {
            label: "To",
            value: <CopyValue label="address" value={message.target} />,
          },
          message.alertId !== null && {
            label: "Alert",
            value: (
              <RouteLink item={message.alertId} subpage="alerts" view="Fleet">
                Open the alert
              </RouteLink>
            ),
          },
          servers.length > 0 && {
            label: servers.length === 1 ? "Server" : "Servers",
            value: (
              <span className="alertWhere">
                {servers.slice(0, SERVERS_SHOWN).map(({ id }) => (
                  <ServerLink id={id} key={id} />
                ))}
                {servers.length > SERVERS_SHOWN && (
                  <span className="muted">
                    and {servers.length - SERVERS_SHOWN} more
                  </span>
                )}
              </span>
            ),
          },
          { label: "Created", value: <Time value={message.createdAt} /> },
          message.state === "delivered"
            ? {
                label: "Delivered",
                value: <Time value={message.deliveredAt} />,
              }
            : message.lastAttemptAt !== null && {
                label: "Last attempt",
                value: <Time value={message.lastAttemptAt} />,
              },
          message.attempts > 0 && {
            label: "Attempts",
            value: `${message.attempts} of ${ATTEMPTS}`,
          },
          message.state === "retrying" &&
            message.nextAttemptAt !== null && {
              label: "Next attempt",
              value: <RetryTime at={message.nextAttemptAt} label={false} />,
            },
        ]}
      />
      {webhook?.message.trim() && (
        <CodeBlock copyLabel="Copy message" wrap>
          {webhook.message}
        </CodeBlock>
      )}
      <Disclosure label="Everything that was sent">
        <CodeBlock copyLabel="Copy JSON">
          {JSON.stringify(message.payload, null, 2)}
        </CodeBlock>
      </Disclosure>
      <Disclosure label="Technical details">
        <Facts
          items={[
            {
              label: "Message ID",
              value: (
                <CopyValue
                  label="message ID"
                  value={message.id.slice(message.id.indexOf(":") + 1)}
                />
              ),
            },
            message.error !== null &&
              error !== message.error && {
                label: "Stored error",
                value: message.error,
              },
            webhook && {
              label: "Event",
              value: <CopyValue label="event ID" value={webhook.event_id} />,
            },
            webhook && {
              label: "Event kind",
              value: <code>{webhook.event_kind}</code>,
            },
          ]}
        />
      </Disclosure>
    </div>
  );
}
