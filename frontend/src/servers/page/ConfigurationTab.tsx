import { useQueryParams } from "../../monitoring/queryState";
import { ServerConfiguration } from "../../panels/config/ServerConfiguration";
import { ServerTraffic } from "../../panels/config/ServerTraffic";
import { Segmented } from "../../ui/controls";
import { Section } from "../../ui/page";

/** What the agent runs with, and what the server costs and may transfer. */
export function ConfigurationTab({ clientId }: { clientId: string }) {
  const [params, changeParams] = useQueryParams();
  const view = params.get("view") === "traffic" ? "traffic" : "settings";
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
            { label: "Traffic and billing", value: "traffic" },
          ]}
          value={view}
        />
      </div>
      {view === "traffic" ? (
        <Section reading>
          <ServerTraffic clientId={clientId} />
        </Section>
      ) : (
        <ServerConfiguration clientId={clientId} />
      )}
    </>
  );
}
