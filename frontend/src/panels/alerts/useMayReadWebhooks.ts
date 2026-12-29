import { useConsole } from "../../console/ConsoleContext";

/**
 * Messages can contain job output, so webhooks and their log also need the
 * permission to read jobs. Without it the list is empty for another reason
 * than "there are none".
 */
export function useMayReadWebhooks(): boolean {
  const scopes = useConsole().dashboard.operator?.scopes ?? [];
  return (
    scopes.includes("*") ||
    (scopes.includes("integrations:read") && scopes.includes("jobs:read"))
  );
}
