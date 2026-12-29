import type { ReactNode } from "react";
import {
  ACCESS_REVOKED_RECOVERY_DETAIL,
  lastContactAt,
} from "../../agentDisplayState";
import { useConsole } from "../../console/ConsoleContext";
import { Button, followInApp } from "../../ui/controls";
import { Notice, Time } from "../../ui/display";
import type { ServerRow } from "../serverRow";
import { useServerAccess } from "../useServerAccess";
import { useServerActions } from "../useServerActions";
import type { ServerTabs } from "./serverTabs";

/**
 * Why the server is not simply online, and the one thing to do about it.
 * Nothing at all while it is.
 */
export function ServerNotice({
  onAssignKey,
  row,
  tabs,
}: {
  onAssignKey: () => void;
  row: ServerRow;
  tabs: ServerTabs;
}) {
  const { permissions } = useConsole();
  const { writeReason } = useServerAccess();
  const { start } = useServerActions();
  const contact = lastContactAt(row.server);
  const newKey = (label: string) =>
    permissions.admin && (
      <Button onClick={onAssignKey} size="sm">
        {label}
      </Button>
    );

  const notice = ((): ReactNode => {
    switch (row.state.key) {
      case "suspended":
        return (
          <Notice
            action={
              <Button
                disabledReason={writeReason}
                onClick={() => void start("lift", [row.server])}
                size="sm"
              >
                Lift suspension…
              </Button>
            }
            title="Suspended: it is expected to be offline"
          >
            Alerts and new jobs are paused, and nothing is measured. This ends
            when the server reconnects.{" "}
            <a
              href={tabs.href("activity", { show: "log" })}
              onClick={(event) =>
                followInApp(event, () => tabs.open("activity", { show: "log" }))
              }
            >
              Who suspended it, and why
            </a>
          </Notice>
        );
      case "offline":
        return (
          <Notice
            action={
              <Button
                disabledReason={writeReason}
                onClick={() => void start("suspend", [row.server])}
                size="sm"
              >
                Suspend…
              </Button>
            }
            title="Offline"
            tone="bad"
          >
            {contact ? (
              <>
                Last contact <Time value={contact} />. Suspend it if that is
                expected: its alerts then stay quiet.
              </>
            ) : (
              "It has not reconnected yet. Suspend it if that is expected: its alerts then stay quiet."
            )}
          </Notice>
        );
      case "never":
        return (
          <Notice
            action={newKey("Get an install command…")}
            title="It has never connected"
            tone="warn"
          >
            Run the install command on the server to bring it online.
          </Notice>
        );
      case "deleted":
      case "revoked":
        return (
          <Notice
            action={newKey("Assign new key…")}
            title={row.state.label}
            tone="bad"
          >
            {ACCESS_REVOKED_RECOVERY_DETAIL}
          </Notice>
        );
      case "no_heartbeat":
      case "stale":
      case "unknown":
        return (
          <Notice title={row.state.label} tone="warn">
            {row.state.detail}
          </Notice>
        );
      case "online":
        return row.reasons.some(({ code }) => code === "not_responding") ? (
          <Notice title="Not responding" tone="warn">
            {row.server.stale_reason ?? "Its last report is too old."}
          </Notice>
        ) : null;
    }
  })();
  return notice && <div className="pageNotice">{notice}</div>;
}
