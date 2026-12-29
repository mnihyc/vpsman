import { PingTargetsPage } from "../../panels/monitoring/PingTargetsPage";
import { ServersPage } from "../../panels/monitoring/ServersPage";
import { SharedPagesPage } from "../../panels/monitoring/SharedPagesPage";
import { TunnelsPage } from "../../panels/monitoring/TunnelsPage";
import "../../ui/pages/monitoring.css";
import { useNavigation } from "../navigation";

/** Monitoring: servers compared over time, tunnels, ping targets, shared pages. */
export default function MonitoringPages() {
  const { route } = useNavigation();
  switch (route.subpage) {
    case "network_metrics":
      return <TunnelsPage />;
    case "ping_targets":
      return <PingTargetsPage />;
    case "shared_views":
      return <SharedPagesPage />;
    default:
      return <ServersPage />;
  }
}
