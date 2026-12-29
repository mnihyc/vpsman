import { ServerPage } from "../../servers/page/ServerPage";
import { ServersPage } from "../../servers/ServersPage";
import { TagsPage } from "../../servers/tags/TagsPage";
import { ServerActionsProvider } from "../../servers/useServerActions";
import { useNavigation } from "../navigation";
import { pageForRoute } from "../routes";
import "../../ui/pages/automation.css";
import "../../ui/pages/backups.css";
import "../../ui/pages/servers.css";

/** The list of servers, their tags, and the page of one server. */
export default function ServersPages() {
  const { route } = useNavigation();
  const page = pageForRoute(route);
  return (
    <ServerActionsProvider>
      {page.id === "servers.tags" ? (
        <TagsPage />
      ) : page.id === "server" && route.item ? (
        <ServerPage id={route.item} />
      ) : (
        <ServersPage />
      )}
    </ServerActionsProvider>
  );
}
