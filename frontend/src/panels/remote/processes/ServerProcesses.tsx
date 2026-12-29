import { Segmented } from "../../../ui/controls";
import { useServerAccess } from "../access";
import { usePageParam } from "../pageParam";
import { WaitingNote } from "../WaitingNote";
import { AllProcesses } from "./AllProcesses";
import { ManagedProcesses } from "./ManagedProcesses";

/** What runs on one server, and the programs vpsman keeps running there. */
export function ServerProcesses({ clientId }: { clientId: string }) {
  const access = useServerAccess(clientId);
  const [view, setView] = usePageParam("view");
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

/** Managed processes everywhere, for the page without a chosen server. */
export function AllManagedProcesses() {
  return (
    <div className="fill">
      <ManagedProcesses clientId={null} />
    </div>
  );
}
