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
 * One table drives the sidebar, URLs, page titles, the command palette and
 * pinned pages. Whatever has a job of its own is one click away in the
 * sidebar, also when it is part of a page that loads the same data; what only
 * narrows a list stays a filter on that page.
 * `view` and `subpage` are the keys the data layer loads by; people only ever
 * see `label` and `path`.
 */

export type ConsolePage = {
  /** Hidden from people who are not admins. */
  adminOnly?: boolean;
  /**
   * What an address asks the list for, such as the alerts of one rule. The page
   * takes it over into filters of its own.
   */
  asks?: RegExp;
  /**
   * Pages with the same name here show the same things in another form. Going
   * from one to the other keeps search, filters and selection.
   */
  filters?: string;
  /** Stable id, stored with pinned pages and the start page. */
  id: string;
  /** Pages about one object, such as one server or one job. */
  item?: {
    /** It says what the whole page is about, such as the server of a tool. */
    chosen?: boolean;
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
  /** Reachable by link only; not listed in the sidebar. */
  linkOnly?: boolean;
  path: string;
  subpage: string;
  /**
   * A part of the page with the same view and subpage: it opens with this tab
   * and is listed on its own.
   */
  tab?: string;
  /** The data layer needs the open tab too, as "<subpage>:<tab>". */
  tabInKey?: boolean;
  /** Other tabs of this part, such as those of its sheets. */
  tabs?: RegExp;
  view: ActiveView;
  /**
   * What only narrows the list of this page, as it stands in the address. A
   * list is found as it was left while somebody moves within its area.
   */
  views?: RegExp;
};

export type ConsoleSection = {
  icon: LucideIcon;
  id: string;
  label: string;
  /** Its pages are listed in the sidebar until somebody folds them. */
  open?: boolean;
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

/** What people look at first, then what they do with it, then upkeep. */
export const SECTIONS: readonly ConsoleSection[] = [
  {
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
    icon: Server,
    id: "servers",
    label: "Servers",
    open: true,
    pages: [
      {
        filters: "servers",
        id: "servers",
        keywords: "vps fleet instances table inventory agents all",
        label: "List",
        path: "servers",
        subpage: "instances",
        view: "Fleet",
      },
      {
        filters: "servers",
        id: "servers.cards",
        keywords: "vps fleet monitor status board tiles",
        label: "Cards",
        path: "servers/cards",
        subpage: "cards",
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
    icon: Waypoints,
    id: "network",
    label: "Network",
    open: true,
    pages: [
      {
        asks: /^(?:problems|unconfirmed|healthy|routing|off)$/,
        id: "network.tunnels",
        item: { ownPage: true, path: "network/tunnel" },
        keywords: "wireguard gre openvpn plans ospf routing tests speed",
        label: "Tunnels",
        path: "network/tunnels",
        subpage: "tunnel_plans",
        view: "Network",
      },
      {
        id: "network.results",
        keywords: "tunnel ping speed iperf observations evidence history",
        label: "Test results",
        path: "network/tunnels/results",
        subpage: "tunnel_plans",
        tab: "results",
        view: "Network",
      },
      {
        asks: /^(?:problems|unconfirmed|healthy|routing)$/,
        id: "network",
        keywords: "topology graph overview health",
        label: "Map",
        path: "network/map",
        subpage: "graph",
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
        views: /^(?:problems|waiting|off)$/,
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
    icon: ChartLine,
    id: "monitoring",
    label: "Monitoring",
    open: true,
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
    icon: Bell,
    id: "alerts",
    label: "Alerts",
    pages: [
      {
        asks: /^(?:rule|server)-/,
        id: "alerts",
        item: { path: "alert" },
        keywords: "inbox incidents acknowledge mute resolve",
        label: "Current",
        path: "alerts",
        subpage: "alerts",
        view: "Fleet",
        views: /^(?:acknowledged|muted|no_data|all)$/,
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
        keywords: "notifications channels telegram discord integrations",
        label: "Webhooks",
        path: "alerts/notifications",
        subpage: "webhooks",
        view: "Observability",
      },
      {
        id: "alerts.manual",
        keywords: "notifications channels destinations send message",
        label: "Manual sends",
        path: "alerts/notifications/manual",
        subpage: "webhooks",
        tab: "manual",
        tabs: /^(?:destination-|new-destination$|send$)/,
        view: "Observability",
      },
      {
        id: "alerts.log",
        keywords: "notifications deliveries failed retry sent messages",
        label: "Message log",
        path: "alerts/notifications/log",
        subpage: "webhooks",
        tab: "log",
        tabs: /^message-/,
        view: "Observability",
      },
    ],
  },
  {
    icon: SquareTerminal,
    id: "remote",
    label: "Remote",
    open: true,
    pages: [
      {
        id: "remote",
        item: { chosen: true },
        keywords: "shell ssh console sessions",
        label: "Terminal",
        path: "remote/terminal",
        subpage: "terminal",
        view: "Remote Operations",
      },
      {
        id: "remote.files",
        item: { chosen: true },
        keywords: "browser editor upload download",
        label: "Files",
        path: "remote/files",
        subpage: "files",
        view: "Remote Operations",
      },
      {
        id: "remote.processes",
        item: { chosen: true },
        keywords: "supervisor managed memory cpu ps top",
        label: "Processes",
        path: "remote/processes",
        subpage: "processes",
        view: "Remote Operations",
      },
      {
        id: "remote.services",
        item: { chosen: true },
        keywords: "systemd restart units logs",
        label: "Services",
        path: "remote/services",
        subpage: "services",
        view: "Remote Operations",
      },
      {
        id: "remote.storage",
        item: { chosen: true },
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
        views: /^(?:moving|broken|ready|history)$/,
      },
    ],
  },
  {
    icon: Play,
    id: "run",
    label: "Run",
    pages: [
      {
        id: "run",
        keywords: "dispatch execute command shell script",
        label: "Command",
        path: "run",
        subpage: "dispatch",
        view: "Jobs",
      },
      {
        id: "run.saved",
        keywords: "runbooks templates library snippets",
        label: "Saved commands",
        path: "run/saved",
        subpage: "dispatch",
        tab: "saved",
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
    icon: ListChecks,
    id: "jobs",
    label: "Jobs",
    pages: [
      {
        id: "jobs",
        item: { key: "history:job:", ownPage: true, path: "job" },
        keywords: "history results output runs scheduled staged rollouts",
        label: "All jobs",
        path: "jobs",
        subpage: "history",
        view: "Jobs",
        views: /^(?:running|failed|mine|scheduled|staged)$/,
      },
      {
        id: "jobs.approvals",
        keywords: "waiting confirm review second person",
        label: "Approvals",
        path: "jobs/approvals",
        subpage: "history",
        tab: "approvals",
        view: "Jobs",
      },
      {
        id: "jobs.artifacts",
        keywords: "files output stored downloads backups builds",
        label: "Artifacts",
        path: "jobs/artifacts",
        subpage: "history",
        tab: "artifacts",
        view: "Jobs",
      },
    ],
  },
  {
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
        views: /^(?:on|paused|attention)$/,
      },
      {
        id: "automation.os",
        keywords: "packages apt dnf upgrade security",
        label: "OS updates",
        path: "automation/os-updates",
        subpage: "os_updates",
        view: "Automation",
        views: /^(?:updates|restart|unchecked|attention)$/,
      },
      {
        id: "automation.agent",
        keywords: "release rollback version upgrade",
        label: "Agent updates",
        path: "automation/agent-updates",
        subpage: "agent_updates",
        view: "Automation",
      },
      {
        id: "automation.builds",
        keywords: "release registered download activate rollback hash",
        label: "Agent builds",
        path: "automation/agent-updates/releases",
        subpage: "agent_updates",
        tab: "releases",
        // A build opens over its list, under its own id.
        tabs: /^(?!jobs$)/,
        view: "Automation",
      },
    ],
  },
  {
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
        views: /^attention$/,
      },
      {
        id: "backups.plans",
        item: { path: "backups/plan" },
        keywords: "policies retention schedule",
        label: "Plans",
        path: "backups/plans",
        subpage: "policies",
        view: "Backups",
        views: /^(?:on|paused|attention)$/,
      },
      {
        id: "backups.history",
        item: { path: "backups/run" },
        keywords: "requests artifacts archives upload download",
        label: "History",
        path: "backups/history",
        subpage: "requests",
        view: "Backups",
        views: /^(?:all|ready|failed|no_file|stopped)$/,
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
      {
        id: "backups.restores",
        item: {},
        keywords: "results tests undo report past",
        label: "Recent restores",
        path: "backups/restore/recent",
        subpage: "restore_history",
        view: "Backups",
      },
      {
        id: "backups.prepared",
        item: {},
        keywords: "drafts later migration links replaced servers",
        label: "Prepared restores",
        path: "backups/restore/prepared",
        subpage: "restore_drafts",
        view: "Backups",
      },
    ],
  },
  {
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
        views: /^(?:attention|sending|waiting)$/,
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
        views: /^(?:empty|fix)$/,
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
        path: "config/change",
        subpage: "bulk_patch",
        view: "Config",
      },
    ],
  },
  {
    icon: Activity,
    id: "activity",
    label: "Activity",
    pages: [
      {
        asks: /^(?:person|server|session|terminal):/,
        id: "activity",
        item: { key: "events:id:", path: "activity/event" },
        keywords: "audit events history who evidence",
        label: "Log",
        path: "activity",
        subpage: "events",
        view: "Audit",
        views: /^(?:jobs|terminal|servers|sign-ins|team|settings)$/,
      },
      {
        id: "activity.sessions",
        keywords: "terminal shell recorded output login evidence",
        label: "Terminal sessions",
        path: "activity/sessions",
        subpage: "events",
        tab: "sessions",
        view: "Audit",
      },
    ],
  },
  {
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
        id: "settings.sessions",
        keywords: "operators signed in browsers devices revoke",
        label: "Sign-in sessions",
        path: "settings/team/sessions",
        subpage: "operators",
        tab: "sessions",
        tabs: /^sessions-/,
        view: "Access",
        views: /^sessions-/,
      },
      {
        adminOnly: true,
        id: "settings.keys",
        item: { path: "settings/server-key" },
        keywords: "identities register install agent rotate revoke",
        label: "Server keys",
        path: "settings/server-keys",
        subpage: "vps_identities",
        view: "Access",
        views: /^retired$/,
      },
      {
        id: "settings.connections",
        keywords: "gateway sessions agents connected address",
        label: "Connections",
        path: "settings/server-keys/connections",
        subpage: "vps_identities",
        tab: "connections",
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
        keywords: "maintenance stale selectors targets schedules plans",
        label: "Saved server lists",
        path: "settings/maintenance",
        subpage: "maintenance",
        tabInKey: true,
        view: "System",
      },
      {
        adminOnly: true,
        id: "settings.files",
        keywords: "maintenance cleanup artifacts prune storage",
        label: "Stored files",
        path: "settings/maintenance/files",
        subpage: "maintenance",
        tab: "files",
        tabInKey: true,
        // Their names in earlier versions.
        tabs: /^(?:artifacts|jobs)$/,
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
  "Fleet/monitor": { subpage: "cards", view: "Fleet" },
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
/** Parts share the address and the data of their page, so it stands for them. */
const WHOLE_PAGES = PAGES.filter((page) => page.tab === undefined);
const PAGE_BY_KEY = new Map(WHOLE_PAGES.map((page) => [keyOf(page), page]));
const PAGE_BY_PATH = new Map(WHOLE_PAGES.map((page) => [page.path, page]));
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

/** What the sidebar and other lists of pages offer this person. */
export function listedPages(
  section: ConsoleSection,
  admin: boolean,
): ConsolePage[] {
  return section.pages.filter(
    (page) => !page.linkOnly && (!page.adminOnly || admin),
  );
}

/** A page's name on its own, e.g. "Network: Map" outside of its area. */
export function pageName(page: ConsolePage): string {
  const section = sectionForPage(page);
  return section.pages.length === 1 || section.label === page.label
    ? section.label
    : `${section.label}: ${page.label}`;
}

/** Both pages show the same things, so filters mean the same on either. */
export function sharesFilters(left: ConsolePage, right: ConsolePage): boolean {
  return (
    left === right ||
    (left.filters !== undefined && left.filters === right.filters)
  );
}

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

/** What the sidebar and the title name: the part that is open, or the page. */
export function shownPage(route: ConsoleRoute): ConsolePage {
  const page = pageForRoute(route);
  const { item, tab } = route;
  if (item !== null || tab === null) return page;
  const parts = PAGES.filter(
    (part) => part.tab !== undefined && keyOf(part) === keyOf(page),
  );
  return (
    parts.find((part) => part.tab === tab) ??
    parts.find((part) => part.tabs?.test(tab)) ??
    page
  );
}

/** The page whose list this address shows, or null for anything else on it. */
export function listShown(route: ConsoleRoute): ConsolePage | null {
  const page = shownPage(route);
  const asked = route.item ?? route.tab;
  return asked === null || asked === page.tab || page.views?.test(asked)
    ? page
    : null;
}

/** Whether an address opens a list, all of it or the part that it asks for. */
export function opensList(route: ConsoleRoute): boolean {
  const { asks, item } = shownPage(route);
  return (
    listShown(route) !== null ||
    item?.chosen === true ||
    (route.item === null && asks?.test(route.tab ?? "") === true)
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
  return resolveRoute(page.view, page.subpage, { tab: page.tab });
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
