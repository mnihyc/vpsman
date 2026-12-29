import {
  Activity,
  Archive,
  Bell,
  CalendarClock,
  ChartLine,
  House,
  ListChecks,
  Play,
  Server,
  Settings,
  SlidersHorizontal,
  SquareTerminal,
  Waypoints,
  type LucideIcon,
} from "lucide-react";
import type { ActiveView } from "../types";

/**
 * One table drives the sidebar, the tabs in the page header, URLs, page
 * titles, the command palette and pinned pages. `view` and `subpage` are the
 * keys the data layer loads by; people only ever see `label` and `path`.
 */

export type ConsolePage = {
  /** Hidden from people who are not admins. */
  adminOnly?: boolean;
  /** Stable id, stored with pinned pages and the start page. */
  id: string;
  /** Pages about one object, such as one server or one job. */
  item?: {
    /** Prefix the data layer uses for this object, e.g. "history:job:". */
    key?: string;
    /**
     * The object fills the page and gets its own title and tabs. Otherwise it
     * opens as a sheet, or as a choice, on the page that lists it.
     */
    ownPage?: boolean;
    /** URL prefix when it differs from the page's own path. */
    path?: string;
  };
  /** Extra words that find this page in the command palette. */
  keywords?: string;
  label: string;
  /** Reachable by link only; not shown as a tab in the page header. */
  linkOnly?: boolean;
  path: string;
  subpage: string;
  /** The data layer needs the open tab too, as "<subpage>:<tab>". */
  tabInKey?: boolean;
  view: ActiveView;
};

export type ConsoleSection = {
  group: string;
  icon: LucideIcon;
  id: string;
  label: string;
  pages: readonly ConsolePage[];
};

export type ConsoleRoute = {
  /** Id of the object the page is about, when the URL names one. */
  item: string | null;
  subpage: string;
  /** Open tab or mode inside the page, when it is not the default one. */
  tab: string | null;
  view: ActiveView;
};

export const SECTIONS: readonly ConsoleSection[] = [
  {
    group: "",
    icon: House,
    id: "home",
    label: "Home",
    pages: [
      {
        id: "home",
        keywords: "dashboard overview start",
        label: "Home",
        path: "home",
        subpage: "overview",
        view: "Home",
      },
    ],
  },
  {
    group: "",
    icon: Server,
    id: "servers",
    label: "Servers",
    pages: [
      {
        id: "servers",
        keywords: "vps fleet instances monitor cards inventory agents",
        label: "All servers",
        path: "servers",
        subpage: "instances",
        view: "Fleet",
      },
      {
        id: "servers.tags",
        keywords: "groups assignments bulk labels provider country",
        label: "Tags",
        path: "servers/tags",
        subpage: "groups",
        view: "Fleet",
      },
      {
        id: "server",
        item: { key: "instance_detail:", ownPage: true, path: "server" },
        label: "Server",
        linkOnly: true,
        path: "server",
        subpage: "instance_detail",
        view: "Fleet",
      },
    ],
  },
  {
    group: "",
    icon: Bell,
    id: "alerts",
    label: "Alerts",
    pages: [
      {
        id: "alerts",
        item: { path: "alert" },
        keywords: "inbox incidents acknowledge mute resolve",
        label: "Current",
        path: "alerts",
        subpage: "alerts",
        view: "Fleet",
      },
      {
        id: "alerts.history",
        keywords: "past alerts resolved",
        label: "History",
        path: "alerts/history",
        subpage: "alert_history",
        view: "Fleet",
      },
      {
        id: "alerts.rules",
        item: { key: "alerts:policy:", path: "alerts/rule" },
        keywords: "policies thresholds conditions checks",
        label: "Rules",
        path: "alerts/rules",
        subpage: "alerts",
        view: "Observability",
      },
      {
        id: "alerts.notifications",
        keywords: "webhooks channels telegram email destinations deliveries integrations",
        label: "Notifications",
        path: "alerts/notifications",
        subpage: "webhooks",
        view: "Observability",
      },
    ],
  },
  {
    group: "",
    icon: ChartLine,
    id: "monitoring",
    label: "Monitoring",
    pages: [
      {
        id: "monitoring",
        keywords: "metrics charts cpu load memory disk traffic observability dashboards",
        label: "Servers",
        path: "monitoring",
        subpage: "fleet_metrics",
        view: "Observability",
      },
      {
        id: "monitoring.tunnels",
        keywords: "network metrics latency loss throughput",
        label: "Tunnels",
        path: "monitoring/tunnels",
        subpage: "network_metrics",
        view: "Observability",
      },
      {
        id: "monitoring.ping",
        item: {},
        keywords: "icmp tcp probes latency",
        label: "Ping targets",
        path: "monitoring/ping",
        subpage: "ping_targets",
        view: "Observability",
      },
      {
        id: "monitoring.shared",
        item: {},
        keywords: "public status page share link views",
        label: "Shared pages",
        path: "monitoring/shared",
        subpage: "shared_views",
        view: "Observability",
      },
    ],
  },
  {
    group: "Operate",
    icon: Play,
    id: "run",
    label: "Run",
    pages: [
      {
        id: "run",
        keywords: "dispatch execute command shell script saved runbooks templates",
        label: "Command",
        path: "run",
        subpage: "dispatch",
        view: "Jobs",
      },
      {
        id: "run.files",
        keywords: "bulk files copy push fetch compare many servers",
        label: "Files",
        path: "run/files",
        subpage: "bulk_files",
        view: "Remote Operations",
      },
    ],
  },
  {
    group: "Operate",
    icon: ListChecks,
    id: "jobs",
    label: "Jobs",
    pages: [
      {
        id: "jobs",
        item: { key: "history:job:", ownPage: true, path: "job" },
        keywords: "history results output runs approvals scheduled staged rollouts",
        label: "Jobs",
        path: "jobs",
        subpage: "history",
        view: "Jobs",
      },
    ],
  },
  {
    group: "Operate",
    icon: CalendarClock,
    id: "automation",
    label: "Automation",
    pages: [
      {
        id: "automation",
        item: { path: "automation/schedule" },
        keywords: "cron timer recurring schedules events",
        label: "Schedules",
        path: "automation/schedules",
        subpage: "schedules",
        view: "Automation",
      },
      {
        id: "automation.os",
        keywords: "packages apt dnf upgrade security",
        label: "OS updates",
        path: "automation/os-updates",
        subpage: "os_updates",
        view: "Automation",
      },
      {
        id: "automation.agent",
        keywords: "release rollback version upgrade",
        label: "Agent updates",
        path: "automation/agent-updates",
        subpage: "agent_updates",
        view: "Automation",
      },
    ],
  },
  {
    group: "Operate",
    icon: SquareTerminal,
    id: "remote",
    label: "Remote",
    pages: [
      {
        id: "remote",
        item: {},
        keywords: "shell ssh console sessions",
        label: "Terminal",
        path: "remote/terminal",
        subpage: "terminal",
        view: "Remote Operations",
      },
      {
        id: "remote.files",
        item: {},
        keywords: "browser editor upload download",
        label: "Files",
        path: "remote/files",
        subpage: "files",
        view: "Remote Operations",
      },
      {
        id: "remote.processes",
        item: {},
        keywords: "supervisor managed memory cpu ps top",
        label: "Processes",
        path: "remote/processes",
        subpage: "processes",
        view: "Remote Operations",
      },
      {
        id: "remote.services",
        item: {},
        keywords: "systemd restart units logs",
        label: "Services",
        path: "remote/services",
        subpage: "services",
        view: "Remote Operations",
      },
      {
        id: "remote.storage",
        item: {},
        keywords: "disks mounts capacity",
        label: "Storage",
        path: "remote/storage",
        subpage: "storage",
        view: "Remote Operations",
      },
      {
        id: "remote.transfers",
        keywords: "upload download handoff resume",
        label: "Transfers",
        path: "remote/transfers",
        subpage: "transfers",
        view: "Remote Operations",
      },
    ],
  },
  {
    group: "Infrastructure",
    icon: Waypoints,
    id: "network",
    label: "Network",
    pages: [
      {
        id: "network",
        keywords: "topology graph overview health",
        label: "Map",
        path: "network",
        subpage: "graph",
        view: "Network",
      },
      {
        id: "network.tunnels",
        item: { ownPage: true, path: "network/tunnel" },
        keywords: "wireguard gre openvpn plans ospf routing tests results speed",
        label: "Tunnels",
        path: "network/tunnels",
        subpage: "tunnel_plans",
        view: "Network",
      },
      {
        id: "network.forwarding",
        item: { path: "network/port-forward" },
        keywords: "nat dnat nftables ports redirect",
        label: "Port forwarding",
        path: "network/port-forwarding",
        subpage: "port_forwards",
        view: "Network",
      },
      {
        id: "network.adapters",
        item: { path: "network/adapter" },
        keywords: "custom scripts runtime routing cost",
        label: "Adapters",
        path: "network/adapters",
        subpage: "adapters",
        view: "Network",
      },
    ],
  },
  {
    group: "Infrastructure",
    icon: Archive,
    id: "backups",
    label: "Backups",
    pages: [
      {
        id: "backups",
        keywords: "coverage protection recovery overview",
        label: "Servers",
        path: "backups",
        subpage: "overview",
        view: "Backups",
      },
      {
        id: "backups.plans",
        item: { path: "backups/plan" },
        keywords: "policies retention schedule",
        label: "Plans",
        path: "backups/plans",
        subpage: "policies",
        view: "Backups",
      },
      {
        id: "backups.history",
        item: { path: "backups/run" },
        keywords: "requests artifacts archives upload download",
        label: "History",
        path: "backups/history",
        subpage: "requests",
        view: "Backups",
      },
      {
        id: "backups.restore",
        item: {},
        keywords: "recover rollback undo migration move replace server",
        label: "Restore",
        path: "backups/restore",
        subpage: "restore",
        view: "Backups",
      },
    ],
  },
  {
    group: "Infrastructure",
    icon: SlidersHorizontal,
    id: "config",
    label: "Configuration",
    pages: [
      {
        id: "config",
        keywords: "drift apply state sync overview",
        label: "Servers",
        path: "config",
        subpage: "overview",
        view: "Config",
      },
      {
        id: "config.presets",
        item: { path: "config/preset" },
        keywords: "sources overrides defaults",
        label: "Presets",
        path: "config/presets",
        subpage: "sources",
        view: "Config",
      },
      {
        id: "config.traffic",
        item: { key: "rules:id:" },
        keywords: "vps rules quota price renewal reset accounting",
        label: "Traffic & billing",
        path: "config/traffic",
        subpage: "rules",
        view: "Config",
      },
      {
        id: "config.server",
        item: { ownPage: true },
        label: "Server settings",
        linkOnly: true,
        path: "config/server",
        subpage: "per_vps",
        view: "Config",
      },
      {
        id: "config.change",
        keywords: "bulk patch override toml templates",
        label: "Change settings",
        linkOnly: true,
        path: "config/change",
        subpage: "bulk_patch",
        view: "Config",
      },
    ],
  },
  {
    group: "Admin",
    icon: Activity,
    id: "activity",
    label: "Activity",
    pages: [
      {
        id: "activity",
        item: { key: "events:id:", path: "activity/event" },
        keywords: "audit log events history who evidence",
        label: "Activity",
        path: "activity",
        subpage: "events",
        view: "Audit",
      },
    ],
  },
  {
    group: "Admin",
    icon: Settings,
    id: "settings",
    label: "Settings",
    pages: [
      {
        id: "settings",
        keywords: "theme dark light density timezone units appearance display",
        label: "Preferences",
        path: "settings",
        subpage: "preferences",
        view: "System",
      },
      {
        id: "settings.account",
        keywords: "password two-step mfa totp sessions unlock vault sign out",
        label: "My account",
        path: "settings/account",
        subpage: "account",
        view: "Access",
      },
      {
        adminOnly: true,
        id: "settings.team",
        item: { path: "settings/operator" },
        keywords: "operators users roles scopes permissions",
        label: "Team",
        path: "settings/team",
        subpage: "operators",
        view: "Access",
      },
      {
        adminOnly: true,
        id: "settings.keys",
        item: { path: "settings/server-key" },
        keywords: "identities register install agent rotate revoke gateway connections",
        label: "Server keys",
        path: "settings/server-keys",
        subpage: "vps_identities",
        view: "Access",
      },
      {
        id: "settings.health",
        keywords: "capacity queues database gateway workers control plane",
        label: "Health",
        path: "settings/health",
        subpage: "overview",
        view: "System",
      },
      {
        adminOnly: true,
        id: "settings.control",
        keywords: "suite config toml limits timeouts deployment restart version release",
        label: "Control plane",
        path: "settings/control-plane",
        subpage: "suite_config",
        view: "System",
      },
      {
        adminOnly: true,
        id: "settings.maintenance",
        keywords: "cleanup artifacts prune stale selectors",
        label: "Maintenance",
        path: "settings/maintenance",
        subpage: "maintenance",
        tabInKey: true,
        view: "System",
      },
      {
        id: "settings.retention",
        item: {},
        keywords: "history export prune audit",
        label: "Retention",
        path: "settings/retention",
        subpage: "retention_export",
        view: "Audit",
      },
    ],
  },
];

/**
 * Pages that were folded into another one. Old bookmarks and in-app calls
 * that still use the former id land on the page that took over.
 */
const MERGED: Record<
  string,
  { subpage: string; tab?: string; view: ActiveView }
> = {
  "Access/gateway_sessions": {
    subpage: "vps_identities",
    tab: "connections",
    view: "Access",
  },
  "Access/overview": { subpage: "account", view: "Access" },
  "Access/privilege_vault": { subpage: "account", view: "Access" },
  "Audit/job_evidence": { subpage: "events", tab: "jobs", view: "Audit" },
  "Audit/sessions": { subpage: "events", tab: "sessions", view: "Audit" },
  "Automation/rollouts": { subpage: "history", tab: "staged", view: "Jobs" },
  "Automation/runbooks": { subpage: "dispatch", tab: "saved", view: "Jobs" },
  "Backups/artifacts": { subpage: "requests", view: "Backups" },
  "Backups/migration": { subpage: "restore", view: "Backups" },
  "Fleet/group_assignments": { subpage: "groups", view: "Fleet" },
  "Fleet/group_bulk": { subpage: "groups", view: "Fleet" },
  "Fleet/monitor": { subpage: "instances", tab: "cards", view: "Fleet" },
  "Jobs/approvals": { subpage: "history", tab: "approvals", view: "Jobs" },
  "Jobs/artifacts": { subpage: "history", tab: "artifacts", view: "Jobs" },
  "Jobs/scheduled_runs": { subpage: "history", tab: "scheduled", view: "Jobs" },
  "Network/evidence": { subpage: "tunnel_plans", tab: "results", view: "Network" },
  "Network/ospf": { subpage: "tunnel_plans", tab: "routing", view: "Network" },
  "Network/overview": { subpage: "graph", view: "Network" },
  "Network/tests": { subpage: "tunnel_plans", view: "Network" },
  "Observability/dashboards": { subpage: "fleet_metrics", view: "Observability" },
  "System/capacity": { subpage: "overview", view: "System" },
};

/** First URL segment of each area up to v0.5.44. */
const FORMER_VIEW_SLUGS: Record<string, ActiveView> = {
  access: "Access",
  audit: "Audit",
  automation: "Automation",
  backups: "Backups",
  config: "Config",
  fleet: "Fleet",
  home: "Home",
  jobs: "Jobs",
  network: "Network",
  observability: "Observability",
  remote: "Remote Operations",
  system: "System",
};

/** Former subpage URLs that were not simply the id with hyphens. */
const FORMER_SEGMENTS: Record<string, string> = {
  "Fleet/assignments": "group_assignments",
  "Fleet/bulk-groups": "group_bulk",
  "Observability/alert-policy": "alerts",
  "Observability/event-webhooks": "webhooks",
};

export const PAGES: readonly ConsolePage[] = SECTIONS.flatMap(
  (section) => section.pages,
);

const PAGE_BY_ID = new Map(PAGES.map((page) => [page.id, page]));
const PAGE_BY_KEY = new Map(PAGES.map((page) => [keyOf(page), page]));
const PAGE_BY_PATH = new Map(PAGES.map((page) => [page.path, page]));
const SECTION_BY_PAGE_ID = new Map(
  SECTIONS.flatMap((section) =>
    section.pages.map((page) => [page.id, section] as const),
  ),
);
const ITEM_PATHS = new Map(
  PAGES.filter((page) => page.item).map((page) => [
    page.item?.path ?? page.path,
    page,
  ]),
);
const HOME: ConsoleRoute = {
  item: null,
  subpage: "overview",
  tab: null,
  view: "Home",
};

function keyOf(page: { subpage: string; view: ActiveView }): string {
  return `${page.view}/${page.subpage}`;
}

export function pageById(id: string): ConsolePage | null {
  return PAGE_BY_ID.get(id) ?? null;
}

export function pageForRoute(route: ConsoleRoute): ConsolePage {
  return (
    PAGE_BY_KEY.get(`${route.view}/${baseSubpage(route.subpage)}`) ?? PAGES[0]
  );
}

export function sectionForPage(page: ConsolePage): ConsoleSection {
  return SECTION_BY_PAGE_ID.get(page.id) ?? SECTIONS[0];
}

/** The page id without an object id or tab, e.g. "history:job:42" gives "history". */
export function baseSubpage(subpage: string): string {
  return subpage.split(":")[0];
}

/**
 * Turns any internal destination, current or former, into the route to show.
 * Unknown destinations fall back to the first page of their area.
 */
export function resolveRoute(
  view: ActiveView,
  subpage = "",
  extra: { item?: string | null; tab?: string | null } = {},
): ConsoleRoute {
  let item = extra.item?.trim() || null;
  let tab = extra.tab?.trim() || null;
  const base = baseSubpage(subpage);
  if (!item) {
    const owner = PAGES.find(
      (page) =>
        page.view === view &&
        page.item?.key &&
        subpage.startsWith(page.item.key),
    );
    if (owner?.item?.key) item = subpage.slice(owner.item.key.length) || null;
  }
  const merged = MERGED[`${view}/${base}`];
  const page =
    PAGE_BY_KEY.get(merged ? keyOf(merged) : `${view}/${base}`) ??
    PAGES.find((candidate) => candidate.view === view);
  if (!page) return HOME;
  tab ??= merged?.tab ?? null;
  if (page.tabInKey && !tab && subpage.includes(":")) {
    tab = subpage.slice(subpage.indexOf(":") + 1) || null;
  }
  if (!page.item) item = null;
  if (page.linkOnly && page.item && !item) {
    // "One server" without a server is the list of servers.
    return resolveRoute(page.view);
  }
  return {
    item,
    subpage:
      item && page.item?.key
        ? `${page.item.key}${item}`
        : page.tabInKey && tab
          ? `${page.subpage}:${tab}`
          : page.subpage,
    tab,
    view: page.view,
  };
}

export function sameRoute(left: ConsoleRoute, right: ConsoleRoute): boolean {
  return (
    left.view === right.view &&
    left.subpage === right.subpage &&
    left.item === right.item &&
    left.tab === right.tab
  );
}

/** The route shows one object on a page of its own, not a list or a sheet. */
export function showsOwnPage(route: ConsoleRoute): boolean {
  const page = pageForRoute(route);
  return page.linkOnly === true || Boolean(route.item && page.item?.ownPage);
}

export function routeForPage(page: ConsolePage): ConsoleRoute {
  return resolveRoute(page.view, page.subpage);
}

export function routeHash(route: ConsoleRoute): string {
  const page = pageForRoute(route);
  const segments = [
    route.item ? (page.item?.path ?? page.path) : page.path,
    ...(route.item ? [encodeURIComponent(route.item)] : []),
    ...(route.tab ? [encodeURIComponent(route.tab)] : []),
  ];
  return `#/${segments.join("/")}`;
}

export function parseRouteHash(hash: string): ConsoleRoute | null {
  const trimmed = hash.trim();
  if (!trimmed.startsWith("#/")) return null;
  const segments = trimmed.slice(2).split("/").filter(Boolean);
  if (segments.length === 0) return null;
  for (let length = segments.length; length > 0; length -= 1) {
    const path = segments.slice(0, length).join("/");
    const rest = segments.slice(length).map(decodeSegment);
    const itemPage = ITEM_PATHS.get(path);
    if (itemPage && rest.length > 0) {
      return resolveRoute(itemPage.view, itemPage.subpage, {
        item: rest[0],
        tab: rest[1],
      });
    }
    const page = PAGE_BY_PATH.get(path);
    // "jobs/history" is a former URL, not a tab called "history" on "jobs".
    if (page && (rest.length === 0 || length > 1 || !formerRoute(segments))) {
      return resolveRoute(page.view, page.subpage, { tab: rest[0] });
    }
  }
  const section = SECTIONS.find(({ id }) => id === segments.join("/"));
  return section ? routeForPage(section.pages[0]) : formerRoute(segments);
}

function formerRoute(segments: string[]): ConsoleRoute | null {
  const view = FORMER_VIEW_SLUGS[decodeSegment(segments[0])];
  if (!view) return null;
  const segment = decodeSegment(segments[1] ?? "");
  const item = segments[2] ? decodeSegment(segments[2]) : null;
  const subpage =
    FORMER_SEGMENTS[`${view}/${segment}`] ?? segment.replace(/-/g, "_");
  const known =
    MERGED[`${view}/${baseSubpage(subpage)}`] ||
    PAGE_BY_KEY.has(`${view}/${baseSubpage(subpage)}`);
  if (segment && !known) {
    // An unknown page inside a known area opens the area, unless the segment
    // is a tab of a current page with the same first segment.
    return PAGE_BY_PATH.has(segments[0]) ? null : resolveRoute(view);
  }
  return resolveRoute(view, subpage, { item });
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
