import { AccountPage } from "../../panels/access/AccountPage";
import { ServerKeysPage } from "../../panels/access/ServerKeysPage";
import { TeamPage } from "../../panels/access/TeamPage";
import { useNavigation } from "../navigation";
import { pageForRoute } from "../routes";

/** My account, Team and Server keys, under Settings. */
export default function AccessPages() {
  const page = pageForRoute(useNavigation().route);
  switch (page.id) {
    case "settings.keys":
      return <ServerKeysPage />;
    case "settings.team":
      return <TeamPage />;
    default:
      return <AccountPage />;
  }
}
