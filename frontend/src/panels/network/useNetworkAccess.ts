import { useConsole } from "../../console/ConsoleContext";

const NEEDS_WRITE = "Your account may look at the network but not change it";

/**
 * Mirrors what the API enforces, so a button says why it cannot be used
 * instead of leading into a rejected request.
 */
export function useNetworkAccess() {
  const { dashboard, permissions } = useConsole();
  const operator = dashboard.operator;
  const scopes = operator?.scopes ?? [];
  const operates = operator?.role === "operator" || operator?.role === "admin";
  const may = (scope: string) =>
    operates && (scopes.includes("*") || scopes.includes(scope));
  const mayChange = may("network:write");
  return {
    /** Dropping a rule without proof that the server cleaned up. */
    forgetReason: !mayChange
      ? NEEDS_WRITE
      : permissions.admin
        ? null
        : "Only an admin can forget a rule",
    /** Tests are jobs, so they need the right to run jobs. */
    testReason: may("jobs:write") ? null : "Your account may not run jobs",
    /** Null when changes are allowed. */
    writeReason: mayChange ? null : NEEDS_WRITE,
  };
}
