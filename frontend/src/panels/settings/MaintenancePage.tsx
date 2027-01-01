import { useConsole } from "../../console/ConsoleContext";
import { useNavigation } from "../../console/navigation";
import { Empty } from "../../ui/display";
import { SavedServerLists } from "./SavedServerLists";
import { StoredFiles } from "./StoredFiles";
import { useFileCleanup } from "./useFileCleanup";

/** Names the stored files had in earlier versions still lead to them. */
const FILE_TABS = ["files", "artifacts", "jobs"];

/** Upkeep that no other page takes care of. Only admins see any of it. */
export function MaintenancePage() {
  const { permissions } = useConsole();
  const { route } = useNavigation();
  // Outlives a look at the saved server lists.
  const cleanup = useFileCleanup();
  if (!permissions.admin) {
    return (
      <Empty title="Only admins can do maintenance">
        It changes schedules and deletes stored files for everybody.
      </Empty>
    );
  }
  return FILE_TABS.includes(route.tab ?? "") ? (
    <StoredFiles cleanup={cleanup} />
  ) : (
    <SavedServerLists />
  );
}
