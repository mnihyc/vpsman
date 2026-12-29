import { useNavigation, useServers } from "../../console/navigation";
import { followInApp } from "../../ui/controls";
import { Time } from "../../ui/display";
import { messageServers, type Message } from "./messages";
import { MessageStatus } from "./MessageState";
import { notificationTab } from "./notificationRoute";
import { useMessageWords } from "./useMessageWords";

/** A short list of messages inside a sheet; each one opens in the log. */
export function MessageRows({ messages }: { messages: readonly Message[] }) {
  const { go, href } = useNavigation();
  const { name } = useServers();
  const words = useMessageWords();
  return (
    <div className="listRows">
      {messages.map((message) => {
        const tab = notificationTab({ id: message.id, kind: "message" });
        const servers = messageServers(message, name);
        return (
          <a
            className="listRow"
            href={href("Observability", "webhooks", { tab })}
            key={message.id}
            onClick={(event) =>
              followInApp(event, () => go("Observability", "webhooks", { tab }))
            }
          >
            <span className="listRowMain alertLine">
              <strong>{words(message)}</strong>
              {servers && <span>{servers}</span>}
            </span>
            <MessageStatus message={message} />
            <span className="listRowMeta">
              <Time value={message.createdAt} />
            </span>
          </a>
        );
      })}
    </div>
  );
}
