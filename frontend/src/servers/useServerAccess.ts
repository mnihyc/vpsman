import { useConsole } from "../console/ConsoleContext";

/**
 * Mirrors what the API enforces, so an action says why it cannot be used
 * instead of leading into a rejected request. Null means allowed.
 */
export function useServerAccess() {
  const { dashboard, permissions } = useConsole();
  const operator = dashboard.operator;
  const scopes = operator?.scopes ?? [];
  const operates = operator?.role === "operator" || operator?.role === "admin";
  const may = (scope: string) =>
    operates && (scopes.includes("*") || scopes.includes(scope));
  return {
    /** Adding a server and changing its key. */
    keysReason: permissions.admin ? null : "Only an admin can do this",
    /** Stop, restart, commands: everything that starts a job. */
    runReason: may("jobs:write") ? null : "Your account may not run jobs",
    /** Names, tags, suspension, deletion. */
    writeReason: may("inventory:write")
      ? null
      : "Your account may look at servers but not change them",
  };
}
