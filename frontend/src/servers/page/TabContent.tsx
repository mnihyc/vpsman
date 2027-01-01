import { retryableLazy } from "../../lazyImport";
import { CarriedQuery } from "../../monitoring/CarriedQuery";
import { Button } from "../../ui/controls";
import { Empty } from "../../ui/display";
import { Section } from "../../ui/page";
import type { ServerRow } from "../serverRow";
import { useServerAccess } from "../useServerAccess";
import { useServerActions } from "../useServerActions";
import { ActivityTab } from "./ActivityTab";
import { OverviewTab } from "./OverviewTab";
import type { ServerTab, ServerTabs } from "./serverTabs";

/* Tools bring large libraries along, so each comes with its first use. */

const ServerHistory = retryableLazy(async () => ({
  default: (await import("../../components/charts/ServerHistory"))
    .ServerHistory,
}));
const ServerTerminal = retryableLazy(async () => ({
  default: (await import("./remoteTools")).ServerTerminal,
}));
const ServerFiles = retryableLazy(async () => ({
  default: (await import("./remoteTools")).ServerFiles,
}));
const ServerProcesses = retryableLazy(async () => ({
  default: (await import("./remoteTools")).ServerProcesses,
}));
const ServerServices = retryableLazy(async () => ({
  default: (await import("./remoteTools")).ServerServices,
}));
const ServerStorage = retryableLazy(async () => ({
  default: (await import("./remoteTools")).ServerStorage,
}));
const NetworkTab = retryableLazy(async () => ({
  default: (await import("./NetworkTab")).NetworkTab,
}));
const ConfigurationTab = retryableLazy(async () => ({
  default: (await import("./ConfigurationTab")).ConfigurationTab,
}));
const ServerBackups = retryableLazy(async () => ({
  default: (await import("../../panels/backups/ServerBackups")).ServerBackups,
}));

/** The choice inside a tab is found again after a look at another tab. */
const ACTIVITY = { "server:activity": ["show"] };
const CONFIGURATION = { "server:config": ["view"] };
const METRICS = { "server:metrics": ["show"] };

export function TabContent({
  cardError,
  onAssignKey,
  onEditTags,
  pending,
  row,
  tab,
  tabs,
}: {
  /** Why ping, billing and system facts could not be refreshed. */
  cardError: string | null;
  onAssignKey: () => void;
  onEditTags: () => void;
  /** The first values are still on their way. */
  pending: boolean;
  row: ServerRow;
  tab: ServerTab;
  tabs: ServerTabs;
}) {
  const { id } = row;
  switch (tab) {
    case "overview":
      return (
        <OverviewTab
          cardError={cardError}
          onAssignKey={onAssignKey}
          onEditTags={onEditTags}
          pending={pending}
          row={row}
          tabs={tabs}
        />
      );
    case "metrics":
      return row.state.key === "suspended" ? (
        <NotMeasured row={row} />
      ) : (
        <Section>
          <CarriedQuery key={`${id}:metrics`} owned={METRICS}>
            <ServerHistory clientId={id} />
          </CarriedQuery>
        </Section>
      );
    case "terminal":
      return <ServerTerminal clientId={id} />;
    case "files":
      return <ServerFiles clientId={id} />;
    case "processes":
      return <ServerProcesses clientId={id} />;
    case "services":
      return <ServerServices clientId={id} />;
    case "storage":
      return <ServerStorage clientId={id} />;
    case "network":
      return <NetworkTab row={row} tabs={tabs} />;
    case "config":
      return (
        <CarriedQuery key={`${id}:config`} owned={CONFIGURATION}>
          <ConfigurationTab clientId={id} />
        </CarriedQuery>
      );
    case "backups":
      return (
        <div className="srvTables">
          <Section>
            <ServerBackups clientId={id} />
          </Section>
        </div>
      );
    case "activity":
      return (
        <CarriedQuery key={`${id}:activity`} owned={ACTIVITY}>
          <ActivityTab clientId={id} />
        </CarriedQuery>
      );
  }
}

/** The control plane keeps no metrics of a server that is expected offline. */
function NotMeasured({ row }: { row: ServerRow }) {
  const { start } = useServerActions();
  const { writeReason } = useServerAccess();
  return (
    <Empty
      actions={
        <Button
          disabledReason={writeReason}
          onClick={() => void start("lift", [row.server])}
        >
          Lift suspension
        </Button>
      }
      title="Nothing is measured while a server is suspended"
    >
      Its earlier metrics are back as soon as the suspension ends.
    </Empty>
  );
}
