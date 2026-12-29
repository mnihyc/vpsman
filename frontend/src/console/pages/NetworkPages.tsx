import { AdapterList } from "../../panels/network/adapters/AdapterList";
import { AllResults } from "../../panels/network/AllResults";
import { TunnelEditor } from "../../panels/network/editor/TunnelEditor";
import { ForwardList } from "../../panels/network/forwarding/ForwardList";
import { NetworkMap } from "../../panels/network/map/NetworkMap";
import { TunnelList } from "../../panels/network/TunnelList";
import { TunnelPage } from "../../panels/network/TunnelPage";
import "../../ui/pages/network.css";
import { useNavigation } from "../navigation";

/** Network: the map, tunnels, port forwarding and adapters. */
export default function NetworkPages() {
  const { route } = useNavigation();
  switch (route.subpage) {
    case "adapters":
      return <AdapterList />;
    case "port_forwards":
      return <ForwardList />;
    case "tunnel_plans":
      if (route.item) return <TunnelPage id={route.item} />;
      if (route.tab === "new") return <TunnelEditor />;
      if (route.tab === "results") return <AllResults />;
      return <TunnelList />;
    default:
      return <NetworkMap />;
  }
}
