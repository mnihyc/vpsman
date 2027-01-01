import {
  CarriedQuery,
  CarriedQueryArea,
  RANGE_PARAMS,
} from "../../monitoring/CarriedQuery";
import { COMPARE_PARAMS } from "../../monitoring/compareState";
import { TUNNEL_PARAMS } from "../../monitoring/tunnelCompare";
import { PingTargetsPage } from "../../panels/monitoring/PingTargetsPage";
import { ServersPage } from "../../panels/monitoring/ServersPage";
import { SharedPagesPage } from "../../panels/monitoring/SharedPagesPage";
import { TunnelsPage } from "../../panels/monitoring/TunnelsPage";
import "../../ui/pages/monitoring.css";
import { useNavigation } from "../navigation";

/** Monitoring: servers compared over time, tunnels, ping targets, shared pages. */
export default function MonitoringPages() {
  return (
    <CarriedQueryArea>
      <MonitoringPage />
    </CarriedQueryArea>
  );
}

const SERVERS = { range: RANGE_PARAMS, servers: COMPARE_PARAMS };
const TUNNELS = { range: RANGE_PARAMS, tunnels: TUNNEL_PARAMS };

function MonitoringPage() {
  const { route } = useNavigation();
  switch (route.subpage) {
    case "network_metrics":
      return (
        <CarriedQuery key="tunnels" owned={TUNNELS}>
          <TunnelsPage />
        </CarriedQuery>
      );
    case "ping_targets":
      return <PingTargetsPage />;
    case "shared_views":
      return <SharedPagesPage />;
    default:
      return (
        <CarriedQuery key="servers" owned={SERVERS}>
          <ServersPage />
        </CarriedQuery>
      );
  }
}
