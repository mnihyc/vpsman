import {
  CarriedQuery,
  CarriedQueryArea,
  RANGE_PARAMS,
} from "../../monitoring/CarriedQuery";
import { AdapterList } from "../../panels/network/adapters/AdapterList";
import { AllResults } from "../../panels/network/AllResults";
import { TunnelEditor } from "../../panels/network/editor/TunnelEditor";
import { ForwardList } from "../../panels/network/forwarding/ForwardList";
import { NetworkMap } from "../../panels/network/map/NetworkMap";
import { TunnelList } from "../../panels/network/TunnelList";
import { TunnelPage } from "../../panels/network/TunnelPage";
import { TunnelQuestion } from "../../panels/network/tunnelQuestion";
import "../../ui/pages/network.css";
import { useNavigation } from "../navigation";

/** Network: tunnels, their test results and map, port forwarding, adapters. */
export default function NetworkPages() {
  return (
    <CarriedQueryArea>
      <TunnelQuestion>
        <NetworkPage />
      </TunnelQuestion>
    </CarriedQueryArea>
  );
}

const TUNNEL = { range: RANGE_PARAMS };
const RESULTS = { range: RANGE_PARAMS, results: ["show"] };

function NetworkPage() {
  const { route } = useNavigation();
  switch (route.subpage) {
    case "adapters":
      return <AdapterList />;
    case "port_forwards":
      return <ForwardList />;
    case "tunnel_plans":
      if (route.item) {
        return (
          <CarriedQuery key={route.item} owned={TUNNEL}>
            <TunnelPage id={route.item} />
          </CarriedQuery>
        );
      }
      if (route.tab === "new") return <TunnelEditor />;
      if (route.tab === "results") {
        return (
          <CarriedQuery key="results" owned={RESULTS}>
            <AllResults />
          </CarriedQuery>
        );
      }
      return <TunnelList />;
    default:
      return <NetworkMap />;
  }
}
