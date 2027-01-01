import { useMediaQuery } from "../../../components/ConsoleDataGrid";
import { Segmented } from "../../../ui/controls";
import { useServerAccess } from "../access";
import { useToolView } from "../pageParam";
import { ServerChooser } from "../ServerChooser";
import { WaitingNote } from "../WaitingNote";
import { AllProcesses } from "./AllProcesses";
import { ManagedProcesses } from "./ManagedProcesses";

/** What runs on one server, and the programs vpsman keeps running there. */
export function ServerProcesses({ clientId }: { clientId: string }) {
  const access = useServerAccess(clientId);
  const [view, setView] = useToolView("processes");
  const managed = view === "managed";
  const toolbar = (
    <Segmented
      label="Show"
      onChange={(next) => setView(next === "managed" ? next : null)}
      options={[
        { label: "All", value: "all" },
        { label: "Managed", value: "managed" },
      ]}
      value={managed ? "managed" : "all"}
    />
  );
  return (
    <div className="fill">
      <WaitingNote clientId={clientId} />
      {managed ? (
        <ManagedProcesses clientId={clientId} toolbar={toolbar} />
      ) : (
        <AllProcesses access={access} clientId={clientId} toolbar={toolbar} />
      )}
    </div>
  );
}

/** Managed processes everywhere, and beside them the servers to look at. */
export function AllManagedProcesses({
  onChoose,
}: {
  onChoose: (clientId: string | null) => void;
}) {
  // From here on the servers fit beside the list, as they do for terminals.
  const wide = useMediaQuery("(min-width: 1200px)");
  const list = (
    <div className="fill">
      <ManagedProcesses clientId={null} />
    </div>
  );
  if (!wide) return list;
  return (
    <div className="fill remPanes">
      <section aria-label="Processes of a server" className="remPane">
        <h2>Processes of one server</h2>
        <ServerChooser chosen={null} onChoose={onChoose} />
      </section>
      {list}
    </div>
  );
}
