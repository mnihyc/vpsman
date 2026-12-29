import { AgentUpdatesPage } from "../../panels/automation/AgentUpdatesPage";
import { OsUpdatesPage } from "../../panels/automation/OsUpdatesPage";
import { SchedulesPage } from "../../panels/automation/SchedulesPage";
import { useNavigation } from "../navigation";

export default function AutomationPages() {
  const { route } = useNavigation();
  switch (route.subpage) {
    case "agent_updates":
      return <AgentUpdatesPage />;
    case "os_updates":
      return <OsUpdatesPage />;
    default:
      return <SchedulesPage />;
  }
}
