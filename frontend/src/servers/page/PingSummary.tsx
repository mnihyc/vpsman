import { followInApp } from "../../ui/controls";
import { Status, Time } from "../../ui/display";
import { Section } from "../../ui/page";
import type { ServerPing } from "../serverPing";
import { pingText } from "../serverWords";
import type { ServerTabs } from "./serverTabs";

/** How the server answers from outside: the main ping target in one line. */
export function PingSummary({
  ping,
  tabs,
}: {
  ping: ServerPing;
  tabs: ServerTabs;
}) {
  return (
    <Section
      actions={
        <a
          className="srvMore"
          href={tabs.href("metrics", { show: "ping" })}
          onClick={(event) =>
            followInApp(event, () => tabs.open("metrics", { show: "ping" }))
          }
        >
          All targets
        </a>
      }
      title="Ping"
    >
      <div className="srvPing">
        <strong>{ping.targetName}</strong>
        {ping.state === "ok" ? (
          <span className="num">{pingText(ping)}</span>
        ) : (
          <Status detail={ping.reason} tone={ping.tone}>
            {pingText(ping)}
          </Status>
        )}
        {ping.checkedAt && (
          <span className="listRowMeta">
            <Time value={ping.checkedAt} />
          </span>
        )}
      </div>
    </Section>
  );
}
