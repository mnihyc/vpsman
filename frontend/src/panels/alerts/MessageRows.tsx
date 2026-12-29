import { useState } from "react";
import { useNavigation, useServers } from "../../console/navigation";
import { Button, followInApp } from "../../ui/controls";
import { LoadingRows, Notice, Time } from "../../ui/display";
import {
  messageError,
  messageServers,
  messagesInView,
  type Message,
  type MessageView,
} from "./messages";
import { MessageStatus, RetryTime } from "./MessageState";
import { notificationTab } from "./notificationRoute";
import { useMessageWords } from "./useMessageWords";
import { useDeliveryHistory } from "./useDeliveryHistory";
import { useConsole } from "../../console/ConsoleContext";
import { ResendDialog } from "./ResendDialog";

// A sheet should still leave room for the delivery policy below the list.
const FIRST = 5;

export function DeliveryAction({
  message,
  refresh,
}: {
  message: Message;
  refresh: () => void;
}) {
  const { permissions } = useConsole();
  const [review, setReview] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const status =
    message.state === "retrying"
      ? "failed"
      : message.state === "waiting"
        ? "queued"
        : null;
  if (!permissions.manageNotifications || !status) return null;
  return (
    <>
      <Button
        size="sm"
        onClick={() => {
          setProblem(null);
          setReview(true);
        }}
      >
        {status === "failed" ? "Retry message…" : "Send now…"}
      </Button>
      {problem && (
        <Notice tone="warn" onDismiss={() => setProblem(null)}>
          {problem}
        </Notice>
      )}
      {review && (
        <ResendDialog
          selected={[message]}
          status={status}
          onClose={() => {
            setReview(false);
            refresh();
          }}
          onProblem={setProblem}
        />
      )}
    </>
  );
}

/** Keep the sender and delivery failure side by side, with a link to the
 * payload and an action scoped to just the chosen attempt. */
export function MessageRows({
  id,
  kind,
}: {
  id: string;
  kind: Message["kind"];
}) {
  const { go, href } = useNavigation();
  const { name } = useServers();
  const words = useMessageWords();
  const [view, setView] = useState<MessageView>("all");
  const history = useDeliveryHistory({ kind, id }, view === "failed");
  const [limit, setLimit] = useState(FIRST);
  const selected = messagesInView(history.messages, view);
  const failed = messagesInView(history.messages, "failed");
  return (
    <div className="stack" data-gap="sm">
      <div className="btnRow">
        <Button
          size="sm"
          aria-pressed={view === "all"}
          onClick={() => setView("all")}
        >
          All messages
        </Button>
        <Button
          size="sm"
          aria-pressed={view === "failed"}
          onClick={() => setView("failed")}
        >
          Failed ({failed.length}
          {history.more ? "+" : ""})
        </Button>
        <Button size="sm" busy={history.loading} onClick={history.refresh}>
          Refresh messages
        </Button>
      </div>
      {history.error && <Notice tone="warn">{history.error}</Notice>}
      {history.loading && !selected.length && (
        <LoadingRows label="Loading deliveries" rows={2} />
      )}
      {!history.loading && !history.error && !selected.length && (
        <p className="muted">
          {view === "failed"
            ? "No failures in the retained messages."
            : kind === "manual"
              ? "No retained sends. This destination receives alerts only when someone sends them."
              : "No retained messages. Use Test to check a matching event."}
        </p>
      )}
      <div className="listRows">
        {selected.slice(0, limit).map((message) => {
          const tab = notificationTab({ id: message.id, kind: "message" });
          const servers = messageServers(message, name);
          const reason =
            message.state !== "delivered" ? messageError(message.error) : null;
          return (
            <div className="deliveryRow" key={message.id}>
              <a
                className="listRow"
                href={href("Observability", "webhooks", { tab })}
                onClick={(event) =>
                  followInApp(event, () =>
                    go("Observability", "webhooks", { tab }),
                  )
                }
              >
                <span className="listRowMain alertLine">
                  <strong>{words(message)}</strong>
                  {servers && <span>{servers}</span>}
                  {reason && <span>{reason}</span>}
                  {message.state === "retrying" && message.nextAttemptAt && (
                    <span>
                      <RetryTime at={message.nextAttemptAt} />
                    </span>
                  )}
                </span>
                <MessageStatus message={message} />
                <span className="listRowMeta">
                  <Time
                    value={
                      message.deliveredAt ??
                      message.lastAttemptAt ??
                      message.createdAt
                    }
                  />
                </span>
              </a>
              <DeliveryAction message={message} refresh={history.refresh} />
            </div>
          );
        })}
      </div>
      {(selected.length > limit || history.more) && (
        <Button
          disabled={history.loading}
          onClick={() => {
            if (selected.length <= limit) history.next();
            setLimit((count) => count + FIRST);
          }}
        >
          Show older messages
        </Button>
      )}
    </div>
  );
}
