import { AccountPage } from "../../panels/access/AccountPage";
import { ServerKeysPage } from "../../panels/access/ServerKeysPage";
import { TeamPage } from "../../panels/access/TeamPage";
import { useNavigation } from "../navigation";
import { pageForRoute } from "../routes";

/** My account, Team and Server keys, under Settings. */
export default function AccessPages() {
  const page = pageForRoute(useNavigation().route);
  if (page.id === "settings.keys") return <ServerKeysPage />;
  if (page.id === "settings.team") return <TeamPage />;
  return <AccountPage />;
}
