import { useConsole } from "../console/ConsoleContext";

/**
 * Mirrors what the API enforces, so a button says why it cannot be used
 * instead of leading into a rejected request. Null means allowed.
 */
export function useMonitoringAccess() {
  const { operator } = useConsole().dashboard;
  const scopes = operator?.scopes ?? [];
  const operates = operator?.role === "operator" || operator?.role === "admin";
  const may = (scope: string) =>
    operates && (scopes.includes("*") || scopes.includes(scope));
  return {
    pingReason: may("network:write")
      ? null
      : "Your account may look at ping targets but not change them",
    shareReason: may("sharing:write")
      ? null
      : "Your account may look at shared pages but not change them",
  };
}
