import { useMemo } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";

/** The names behind the ids in the settings of a tunnel or a rule. */
export function useSettingNames() {
  const { networkAdapterDefinitions: adapters } = useConsole().dashboard;
  const { name: server } = useServers();
  return useMemo(
    () => ({
      // Two that are not known must still read as a change from one to the other.
      adapter: (id: string) =>
        adapters.find((adapter) => adapter.id === id)?.name ??
        `Unknown adapter ${id.slice(0, 8)}`,
      server,
    }),
    [adapters, server],
  );
}
