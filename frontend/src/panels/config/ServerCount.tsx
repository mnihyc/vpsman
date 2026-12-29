import { ServerNames } from "../../components/ServerPicker";
import { ServerLink, useServers } from "../../console/navigation";
import { serverCount } from "../../runTargets";
import type { AgentView } from "../../types";

/** One server by its name, several as a number that opens the list of names. */
export function ServerCount({ ids }: { ids: readonly string[] }) {
  const { byId } = useServers();
  if (ids.length === 1) return <ServerLink id={ids[0]} />;
  const servers = ids
    .map((id) => byId.get(id))
    .filter((server): server is AgentView => server !== undefined);
  if (servers.length === 0) return <>{serverCount(ids.length)}</>;
  return <ServerNames servers={servers}>{serverCount(ids.length)}</ServerNames>;
}
