import { BackupHistoryPage } from "../../panels/backups/BackupHistoryPage";
import { BackupServersPage } from "../../panels/backups/BackupServersPage";
import { PlansPage } from "../../panels/backups/PlansPage";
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
    default:
      return <BackupServersPage />;
  }
}
