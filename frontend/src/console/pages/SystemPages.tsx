import { ControlPlanePage } from "../../panels/settings/ControlPlanePage";
import { HealthPage } from "../../panels/settings/HealthPage";
import { MaintenancePage } from "../../panels/settings/MaintenancePage";
import { PreferencesPage } from "../../panels/settings/PreferencesPage";
import { useNavigation } from "../navigation";
import { pageForRoute } from "../routes";
import "../../ui/pages/config.css";
import "../../ui/pages/settings.css";

export default function SystemPages() {
  const { route } = useNavigation();
  const page = pageForRoute(route);
  switch (page.id) {
    case "settings.health":
      return <HealthPage />;
    case "settings.control":
      return <ControlPlanePage />;
    case "settings.maintenance":
      return <MaintenancePage />;
    default:
      return <PreferencesPage />;
  }
}
