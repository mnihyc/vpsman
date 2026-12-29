import { useConsole } from "../../console/ConsoleContext";
import { useNavigation } from "../../console/navigation";
import { Segmented } from "../../ui/controls";
import { Empty } from "../../ui/display";
import { SavedServerLists } from "./SavedServerLists";
import { StoredFiles } from "./StoredFiles";

/** Names this tab had in earlier versions still lead to it. */
const FILE_TABS = ["files", "artifacts", "jobs"];

/** Upkeep that no other page takes care of. Only admins see any of it. */
export function MaintenancePage() {
  const { permissions } = useConsole();
  const { route, setTab } = useNavigation();
  if (!permissions.admin) {
    return (
      <Empty title="Only admins can do maintenance">
        It changes schedules and deletes stored files for everybody.
      </Empty>
    );
  }
  const files = FILE_TABS.includes(route.tab ?? "");
  const views = (
    <Segmented
      label="Show"
      onChange={(next) => setTab(next === "files" ? "files" : null)}
      options={[
        { label: "Saved server lists", value: "lists" },
        { label: "Stored files", value: "files" },
      ]}
      value={files ? "files" : "lists"}
    />
  );
  return files ? <StoredFiles views={views} /> : <SavedServerLists views={views} />;
}
