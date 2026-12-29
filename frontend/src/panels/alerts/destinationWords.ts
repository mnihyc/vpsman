import {
  alertCategoryLabel,
  alertOperatorStateLabel,
} from "../../alertPresentation";
import type { FleetAlertNotificationChannelRecord } from "../../types";
import { list } from "./checkWords";

type Filters = Pick<
  FleetAlertNotificationChannelRecord,
  | "categories"
  | "min_severity"
  | "operator_states"
  | "scope_kind"
  | "scope_value"
>;

/** Which alerts "Send now" sends to a destination, in one line. */
export function destinationWords(
  destination: Filters,
  serverName: (id: string) => string,
): string {
  return [
    SEVERITY_WORDS[destination.min_severity] ?? destination.min_severity,
    list(destination.categories.map(alertCategoryLabel), "or"),
    list(
      destination.operator_states.map((state) =>
        alertOperatorStateLabel(state).toLowerCase(),
      ),
      "or",
    ),
    scopeWords(destination, serverName),
  ]
    .filter(Boolean)
    .join(", ");
}

/** The severity is a lower limit: "warning" also takes critical alerts. */
const SEVERITY_WORDS: Record<string, string> = {
  critical: "Critical alerts",
  info: "All alerts",
  warning: "Critical and warning alerts",
};

function scopeWords(
  { scope_kind, scope_value }: Filters,
  serverName: (id: string) => string,
): string {
  const value = scope_value ?? "";
  switch (scope_kind) {
    case "client":
      return `server ${serverName(value)}`;
    case "tag":
      return `servers with the tag ${value}`;
    case "provider":
      return `servers at ${value}`;
    default:
      return "";
  }
}
