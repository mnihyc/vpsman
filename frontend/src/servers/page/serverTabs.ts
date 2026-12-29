import { useCallback, useMemo } from "react";
import { useNavigation } from "../../console/navigation";
import { useQueryParams } from "../../monitoring/queryState";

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

/** What a tab starts with, in the address parameters that tab reads. */
export type TabStart = Partial<Record<"show" | "view", string>>;

/** Links between the tabs of one server. */
export function useServerTabs(serverId: string) {
  const { openServer, serverHref } = useNavigation();
  const [, changeParams] = useQueryParams();
  const href = useCallback(
    (tab: ServerTab, start: TabStart = {}) => {
      const query = new URLSearchParams(start).toString();
      const hash = serverHref(serverId, addressOf(tab));
      return query ? `${window.location.pathname}?${query}${hash}` : hash;
    },
    [serverHref, serverId],
  );
  const open = useCallback(
    (tab: ServerTab, start: TabStart = {}) => {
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
    [changeParams, openServer, serverHref, serverId],
  );
  return useMemo(() => ({ href, open }), [href, open]);
}

export type ServerTabs = ReturnType<typeof useServerTabs>;

function addressOf(tab: ServerTab): string | null {
  return tab === "overview" ? null : tab;
}
