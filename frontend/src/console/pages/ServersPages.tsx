import { CarriedQuery, CarriedQueryArea } from "../../monitoring/CarriedQuery";
import { LIST_PARAMS } from "../../servers/listView";
import { ServerPage } from "../../servers/page/ServerPage";
import { ServersPage } from "../../servers/ServersPage";
import { TagsPage } from "../../servers/tags/TagsPage";
import { ServerActionsProvider } from "../../servers/useServerActions";
import { useNavigation } from "../navigation";
import { pageForRoute } from "../routes";
import "../../ui/pages/automation.css";
import "../../ui/pages/backups.css";
import "../../ui/pages/servers.css";

/** The servers as a list and as cards, their tags, and one server. */
export default function ServersPages() {
  return (
    <ServerActionsProvider>
      <CarriedQueryArea>
        <ServersArea />
      </CarriedQueryArea>
    </ServerActionsProvider>
  );
}

const LIST = { servers: LIST_PARAMS };

function ServersArea() {
  const { route } = useNavigation();
  const page = pageForRoute(route);
  if (page.id === "servers.tags") return <TagsPage />;
  if (page.id === "server" && route.item) return <ServerPage id={route.item} />;
  return (
    // Whoever comes back from a server or the tags finds the same servers.
    <CarriedQuery key="list" owned={LIST}>
      <ServersPage />
    </CarriedQuery>
  );
}
