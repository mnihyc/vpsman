import { useServers } from "../../console/navigation";
import { messageServers, type Message } from "./messages";
import { useMessageWords } from "./useMessageWords";
import { addressHost } from "./webhookDraft";

/** Every message a question is about: what, which server and where it goes. */
export function MessageNames({ messages }: { messages: readonly Message[] }) {
  const { name } = useServers();
  const words = useMessageWords();
  return (
    <ul className="alertNames">
      {messages.map((message) => (
        <li key={message.id}>
          <strong>{words(message)}</strong>
          {message.servers.length > 0 && (
            <span>{messageServers(message, name)}</span>
          )}
          <span className="muted">
            to {message.via.name}, {addressHost(message.target)}
          </span>
        </li>
      ))}
    </ul>
  );
}
