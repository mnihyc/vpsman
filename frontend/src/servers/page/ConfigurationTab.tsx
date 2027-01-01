import { useRef } from "react";
import { useQueryParams } from "../../monitoring/queryState";
import { ServerConfiguration } from "../../panels/config/ServerConfiguration";
import { ServerTraffic } from "../../panels/config/ServerTraffic";
import { Segmented } from "../../ui/controls";

/** What the agent runs with, and what the server costs and may transfer. */
export function ConfigurationTab({ clientId }: { clientId: string }) {
  const [params, changeParams] = useQueryParams();
  const view = params.get("view") === "traffic" ? "traffic" : "settings";
  // Both are forms: what is typed in one stays while somebody looks at the other.
  const opened = useRef(new Set<string>()).current;
  opened.add(view);
  return (
    <>
      <div className="toolbar srvViews">
        <Segmented
          label="Show"
          onChange={(next) =>
            changeParams({ view: next === "traffic" ? next : null })
          }
          options={[
            { label: "Agent settings", value: "settings" },
            { label: "Traffic & billing", value: "traffic" },
          ]}
          value={view}
        />
      </div>
      {opened.has("settings") && (
        <div className="srvForm" hidden={view !== "settings"}>
          <ServerConfiguration clientId={clientId} />
        </div>
      )}
      {opened.has("traffic") && (
        <div className="srvForm" hidden={view !== "traffic"}>
          <ServerTraffic clientId={clientId} />
        </div>
      )}
    </>
  );
}
