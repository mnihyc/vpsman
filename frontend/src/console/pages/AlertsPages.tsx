import { AlertHistoryPage } from "../../panels/alerts/AlertHistoryPage";
import { CurrentAlertsPage } from "../../panels/alerts/CurrentAlertsPage";
import { NotificationsPage } from "../../panels/alerts/NotificationsPage";
import { RulesPage } from "../../panels/alerts/RulesPage";
import { CurrentAlertFeed } from "../../panels/alerts/CurrentAlertFeed";
import "../../ui/pages/alerts.css";
import { useNavigation } from "../navigation";
import { pageForRoute } from "../routes";

export default function AlertsPages() {
  return (
    <CurrentAlertFeed>
      <AlertPage />
    </CurrentAlertFeed>
  );
}

function AlertPage() {
  const { route } = useNavigation();
  switch (pageForRoute(route).id) {
    case "alerts.history":
      return <AlertHistoryPage />;
    case "alerts.rules":
      return <RulesPage />;
    case "alerts.notifications":
      return <NotificationsPage />;
    default:
      return <CurrentAlertsPage />;
  }
}
