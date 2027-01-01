import { BackupHistoryPage } from "../../panels/backups/BackupHistoryPage";
import { BackupServersPage } from "../../panels/backups/BackupServersPage";
import { PlansPage } from "../../panels/backups/PlansPage";
import { PreparedRestoresPage } from "../../panels/backups/restore/PreparedRestores";
import { RecentRestoresPage } from "../../panels/backups/restore/RecentRestores";
import { RestorePage } from "../../panels/backups/RestorePage";
import { useNavigation } from "../navigation";

export default function BackupsPages() {
  const { route } = useNavigation();
  switch (route.subpage) {
    case "policies":
      return <PlansPage />;
    case "requests":
      return <BackupHistoryPage />;
    case "restore":
      return <RestorePage />;
    case "restore_drafts":
      return <PreparedRestoresPage />;
    case "restore_history":
      return <RecentRestoresPage />;
    default:
      return <BackupServersPage />;
  }
}
