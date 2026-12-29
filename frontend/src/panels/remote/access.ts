import { useMemo } from "react";
import { agentDisplayState, lastContactAt } from "../../agentDisplayState";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { serverReach } from "../../runTargets";
import type { AgentView, OperatorView } from "../../types";
import { formatTime } from "../../utils";

export const LOOK_ONLY = "Your account may only look here";

/** What the API lets this operator do with the Remote tools. */
export type RemotePermissions = {
  /** Start jobs: refresh, change files, restart services, transfer. */
  operate: boolean;
  /** See terminals and what they have printed. */
  readTerminals: boolean;
};

export function remotePermissionsOf(
  operator: OperatorView | null,
): RemotePermissions {
  const scopes = new Set(operator?.scopes ?? []);
  const may = (scope: string) => scopes.has("*") || scopes.has(scope);
  const operate =
    (operator?.role === "operator" || operator?.role === "admin") &&
    may("jobs:write");
  return { operate, readTerminals: may("terminal:read") };
}

export type ServerAccess = RemotePermissions & {
  /** Why nothing can be done on the server now, or null when it can. */
  blocked: string | null;
  name: string;
  /** Connected, so a job starts there at once. */
  reachable: boolean;
  server: AgentView | null;
};

/** What is possible on a server right now, for one tool or a row of a list. */
export function serverAccess(
  server: AgentView | null,
  name: string,
  permissions: RemotePermissions,
): ServerAccess {
  const reachable = server !== null && serverReach(server) === "ready";
  return {
    ...permissions,
    blocked: !server
      ? "This server is no longer in the inventory"
      : !reachable
        ? unreachableText(server)
        : !permissions.operate
          ? LOOK_ONLY
          : null,
    name,
    reachable,
    server,
  };
}

/** The one server a tool works on. */
export function useServerAccess(clientId: string): ServerAccess {
  const { dashboard } = useConsole();
  const { byId, name } = useServers();
  const server = byId.get(clientId) ?? null;
  const { operator } = dashboard;
  return useMemo(
    () => serverAccess(server, name(clientId), remotePermissionsOf(operator)),
    [clientId, name, operator, server],
  );
}

function unreachableText(server: AgentView): string {
  const state = agentDisplayState(server);
  const contact = lastContactAt(server);
  return state.key === "offline" && contact
    ? `Offline since ${formatTime(contact)}`
    : state.label;
}
