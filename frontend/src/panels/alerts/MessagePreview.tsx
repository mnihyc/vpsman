import { useServers } from "../../console/navigation";
import type { AgentView } from "../../types";
import { CodeBlock } from "../../ui/display";
import { Disclosure } from "../../ui/page";

const NAMES_SHOWN = 20;

/** The text of a message, the servers it names, and all data sent with it. */
export function MessagePreview({
  message,
  payload,
  servers,
}: {
  message: string;
  payload: unknown;
  servers: readonly AgentView[];
}) {
  const { name } = useServers();
  return (
    <div className="alertPreview">
      {message.trim() && (
        <CodeBlock copyLabel="Copy message" wrap>
          {message}
        </CodeBlock>
      )}
      {servers.length > 0 && (
        <p className="muted">
          {servers.length === 1 ? "Server: " : "Servers: "}
          {servers
            .slice(0, NAMES_SHOWN)
            .map(({ id }) => name(id))
            .join(", ")}
          {servers.length > NAMES_SHOWN &&
            ` and ${servers.length - NAMES_SHOWN} more`}
        </p>
      )}
      <Disclosure label="Everything that is sent">
        <CodeBlock copyLabel="Copy JSON">
          {JSON.stringify(payload, null, 2)}
        </CodeBlock>
      </Disclosure>
    </div>
  );
}
