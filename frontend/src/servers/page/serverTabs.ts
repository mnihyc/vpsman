import { useCallback, useMemo } from "react";
import { useNavigation } from "../../console/navigation";
import { useQueryParams } from "../../monitoring/queryState";
import type { ServerReason } from "../serverRow";

/** Everything about one server, by how often it is looked for. */
export const SERVER_TABS = [
  { id: "overview", label: "Overview" },
  { id: "metrics", label: "Metrics" },
  { id: "terminal", label: "Terminal" },
  { id: "files", label: "Files" },
  { id: "processes", label: "Processes" },
  { id: "services", label: "Services" },
  { id: "storage", label: "Storage" },
  { id: "network", label: "Network" },
  { id: "config", label: "Configuration" },
  { id: "backups", label: "Backups" },
  { id: "activity", label: "Activity" },
] as const;

export type ServerTab = (typeof SERVER_TABS)[number]["id"];

export function serverTabOf(tab: string | null): ServerTab {
  return SERVER_TABS.find(({ id }) => id === tab)?.id ?? "overview";
}

/**
 * What a tab starts with, in the address parameters that tab reads. Without it
 * the tab shows what was looked at there last, so a link that says what it
 * leads to names it.
 */
export type TabStart = Partial<Record<"show" | "view", string>>;

/** The tab that explains or repairs it. Null when the overview says it all. */
export function whereToLook({
  code,
  tab,
}: ServerReason): [ServerTab, TabStart] | [null, TabStart] {
  switch (code) {
    case "ping_down":
    case "ping_overdue":
    case "packet_loss":
      return ["metrics", { show: "ping" }];
    case "over_quota":
    case "traffic_incomplete":
      return ["config", { view: "traffic" }];
    default:
      return [tab, tab === "metrics" ? { show: "performance" } : {}];
  }
}

/** Links to the tabs of any server. */
export function useTabsOfServers() {
  const { openServer, serverHref } = useNavigation();
  const [, changeParams] = useQueryParams();
  const href = useCallback(
    (serverId: string, tab: ServerTab, start: TabStart = {}) => {
      const query = new URLSearchParams(start).toString();
      const hash = serverHref(serverId, addressOf(tab));
      return query ? `${window.location.pathname}?${query}${hash}` : hash;
    },
    [serverHref],
  );
  const open = useCallback(
    (serverId: string, tab: ServerTab, start: TabStart = {}) => {
      openServer(serverId, addressOf(tab));
      // Unsaved work may keep the person where they are.
      if (window.location.hash !== serverHref(serverId, addressOf(tab))) return;
      const left = new URLSearchParams(window.location.search).keys();
      changeParams(
        {
          ...Object.fromEntries([...left].map((key) => [key, null])),
          ...start,
        },
        { replace: true },
      );
    },
    [changeParams, openServer, serverHref],
  );
  return useMemo(() => ({ href, open }), [href, open]);
}

/** Links between the tabs of one server. */
export function useServerTabs(serverId: string) {
  const { href, open } = useTabsOfServers();
  return useMemo(
    () => ({
      href: (tab: ServerTab, start?: TabStart) => href(serverId, tab, start),
      open: (tab: ServerTab, start?: TabStart) => open(serverId, tab, start),
    }),
    [href, open, serverId],
  );
}

export type ServerTabs = ReturnType<typeof useServerTabs>;

function addressOf(tab: ServerTab): string | null {
  return tab === "overview" ? null : tab;
}
