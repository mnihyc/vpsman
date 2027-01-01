import type { ConsoleNavigation } from "../../console/navigation";

const CHANGE_SERVERS_KEY = "vpsman.config.bulk.selectorExpression";

export type ChangeKind = "preset" | "settings" | "template" | "text" | "traffic";

/** Opens "Change settings" with the servers already chosen. */
export function openChangeFlow(
  navigation: Pick<ConsoleNavigation, "go">,
  expression: string,
): void {
  rememberChangeServers(expression);
  navigation.go("Config", "bulk_patch", { tab: null });
}

export function rememberedChangeServers(): string {
  try {
    return window.localStorage.getItem(CHANGE_SERVERS_KEY) ?? "";
  } catch {
    return "";
  }
}

export function rememberChangeServers(expression: string): void {
  try {
    if (expression.trim()) {
      window.localStorage.setItem(CHANGE_SERVERS_KEY, expression);
    } else window.localStorage.removeItem(CHANGE_SERVERS_KEY);
  } catch {
    // Remembering the choice is a convenience only.
  }
}
