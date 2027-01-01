import { ActivityPage } from "../../panels/activity/ActivityPage";
import { RetentionPage } from "../../panels/activity/RetentionPage";
import { useNavigation } from "../navigation";
import { pageForRoute } from "../routes";

/** The activity log, and under Settings how long history is kept. */
export default function ActivityPages() {
  const page = pageForRoute(useNavigation().route);
  return page.id === "settings.retention" ? (
    <RetentionPage />
  ) : (
    <ActivityPage />
  );
}
