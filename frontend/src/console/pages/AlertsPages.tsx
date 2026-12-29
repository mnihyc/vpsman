import { AlertHistoryPage } from "../../panels/alerts/AlertHistoryPage";
import { CurrentAlertsPage } from "../../panels/alerts/CurrentAlertsPage";
import { NotificationsPage } from "../../panels/alerts/NotificationsPage";
import { RulesPage } from "../../panels/alerts/RulesPage";
import { useOneTimeAlertFeed } from "../../panels/alerts/useCurrentAlerts";
import "../../ui/pages/alerts.css";
import { useNavigation } from "../navigation";
import { pageForRoute } from "../routes";

export default function AlertsPages() {
  const { route } = useNavigation();
  useOneTimeAlertFeed();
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
