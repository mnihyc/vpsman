import { timestampMillis } from "../../utils";
import { Status, Time } from "../../ui/display";
import { messageLook, type Message } from "./messages";

const NEVER_SENT = "No recent message";

/** What a search finds in the column of the last message. */
export function latestWords(message: Message | undefined): string {
  return message ? messageLook(message.state).label : NEVER_SENT;
}

/** "Delivered 3 min ago", or that nothing was sent yet. */
export function LatestMessage({ message }: { message: Message | undefined }) {
  if (!message) return <span className="muted">{NEVER_SENT}</span>;
  return (
    <span className="alertLatest">
      <MessageStatus message={message} />{" "}
      <span className="muted">
        <Time value={message.deliveredAt ?? message.createdAt} />
      </span>
    </span>
  );
}

export function MessageStatus({ message }: { message: Message }) {
  const { active, label, tone } = messageLook(message.state);
  return (
    <Status pulse={active} tone={tone}>
      {label}
    </Status>
  );
}

export function RetryTime({
  at,
  label = true,
}: {
  at: string;
  label?: boolean;
}) {
  return timestampMillis(at) > Date.now() ? (
    <>
      {label ? "Next attempt " : ""}
      <Time value={at} />
    </>
  ) : (
    <>
      Retry due <Time value={at} />. Waiting for the worker.
    </>
  );
}
