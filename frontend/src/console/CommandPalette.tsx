import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  Activity,
  Bookmark,
  CalendarClock,
  ChartLine,
  Clock,
  Files,
  HardDrive,
  History,
  ListChecks,
  Settings2,
  SlidersHorizontal,
  LockKeyhole,
  LockKeyholeOpen,
  LogOut,
  Moon,
  Play,
  Plus,
  Search,
  Server,
  SquareTerminal,
  Sun,
  Tag,
  Waypoints,
  type LucideIcon,
} from "lucide-react";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { agentDisplayState } from "../agentDisplayState";
import { jobStatusLook, jobTypeLabel } from "../jobLabels";
import { isBackgroundStep } from "../panels/jobs/jobQuery";
import { serverCount } from "../runTargets";
import { setAppearance, useResolvedTheme } from "../ui/appearance";
import { formatMoment } from "../utils";
import { useOpenMessages } from "./Messages";
import { useConsole } from "./ConsoleContext";
import { useNavigation, useServers } from "./navigation";
import { readRecent } from "./recent";
import { PAGES, routeForPage, routeHash, sectionForPage } from "./routes";
import { pageName } from "./Sidebar";

type PaletteItem = {
  detail?: string;
  group: string;
  icon: LucideIcon;
  id: string;
  /** Lets Ctrl/⌘ Enter open the item in a new tab. */
  href?: string;
  keywords?: string;
  label: string;
  run: () => void;
};

/** "terminal hk" means the terminal of a server matching "hk". */
const SERVER_VERBS: ReadonlyArray<{
  icon: LucideIcon;
  label: string;
  tab: string;
  words: readonly string[];
}> = [
  { icon: SquareTerminal, label: "Terminal", tab: "terminal", words: ["terminal", "ssh", "shell"] },
  { icon: Files, label: "Files", tab: "files", words: ["files"] },
  { icon: ChartLine, label: "Metrics", tab: "metrics", words: ["metrics", "charts"] },
  { icon: Activity, label: "Processes", tab: "processes", words: ["processes", "supervisor"] },
  { icon: Settings2, label: "Services", tab: "services", words: ["services", "systemd"] },
  { icon: HardDrive, label: "Storage", tab: "storage", words: ["storage","mounts","disks"] },
  { icon: SlidersHorizontal, label: "Configuration", tab: "config", words: ["config","settings"] },
  { icon: History, label: "Backups", tab: "backups", words: ["backups","restore"] },
  { icon: ListChecks, label: "Activity", tab: "activity", words: ["activity","audit"] },
  { icon: Waypoints, label: "Network", tab: "network", words: ["network","interfaces"] },
];
const RUN_WORDS = ["run", "command", "exec"];

const GROUP_LIMIT: Record<string, number> = { Servers: 12 };
const DEFAULT_GROUP_LIMIT = 6;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function CommandPalette({
  onClose,
  open,
}: {
  onClose: () => void;
  open: boolean;
}) {
  return (
    <DialogPrimitive.Root
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      open={open}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="scrim" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="palette"
          data-overlay-part=""
        >
          <DialogPrimitive.Title className="srOnly">
            Search and commands
          </DialogPrimitive.Title>
          <PaletteBody onClose={onClose} />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function PaletteBody({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const { dashboard } = useConsole();
  const items = usePaletteItems();
  const groups = useMemo(() => rank(items, query), [items, query]);
  const flat = groups.flatMap((group) => group.items);
  const current = flat[Math.min(active, flat.length - 1)];

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current
      ?.querySelector("[aria-selected=true]")
      ?.scrollIntoView({ block: "nearest" });
  }, [active, groups]);

  function choose(item: PaletteItem, newTab: boolean) {
    onClose();
    if (newTab && item.href) window.open(item.href, "_blank", "noopener");
    else item.run();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (flat.length === 0) return;
    const last = flat.length - 1;
    const next: Partial<Record<string, number>> = {
      ArrowDown: active >= last ? 0 : active + 1,
      ArrowUp: active <= 0 ? last : active - 1,
      PageDown: Math.min(last, active + 8),
      PageUp: Math.max(0, active - 8),
    };
    const target = next[event.key];
    if (target !== undefined) {
      event.preventDefault();
      setActive(target);
    } else if (event.key === "Enter" && current) {
      event.preventDefault();
      choose(current, event.metaKey || event.ctrlKey);
    }
  }

  return (
    <>
      <div className="paletteSearch">
        <Search aria-hidden />
        <input
          aria-activedescendant={
            current ? `${listId}-${flat.indexOf(current)}` : undefined
          }
          aria-autocomplete="list"
          aria-controls={listId}
          aria-expanded
          aria-label="Search servers, pages and actions"
          autoComplete="off"
          autoFocus
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Search servers, pages, jobs… or “terminal hk-01”"
          role="combobox"
          spellCheck={false}
          type="text"
          value={query}
        />
      </div>
      <div
        aria-label="Results"
        className="paletteList"
        id={listId}
        ref={listRef}
        role="listbox"
      >
        {groups.map((group) => (
          <div aria-label={group.name} key={group.name} role="group">
            <span aria-hidden className="menuLabel">
              {group.name}
            </span>
            {group.items.map((item) => {
              const index = flat.indexOf(item);
              const Icon = item.icon;
              return (
                <div
                  aria-selected={item === current}
                  className="menuItem"
                  data-highlighted={item === current ? "" : undefined}
                  id={`${listId}-${index}`}
                  key={item.id}
                  onClick={(event) =>
                    choose(item, event.metaKey || event.ctrlKey)
                  }
                  onMouseMove={() => setActive(index)}
                  role="option"
                >
                  <Icon aria-hidden />
                  <span className="menuItemText">
                    <span>{item.label}</span>
                  </span>
                  {item.detail && <small className="muted">{item.detail}</small>}
                </div>
              );
            })}
          </div>
        ))}
        {flat.length === 0 && (
          <p className="paletteEmpty" role="status">
            {dashboard.fleetCoreEvidenceAvailable
              ? `Nothing matches “${query}”`
              : "Your servers are still loading…"}
          </p>
        )}
      </div>
      <span aria-live="polite" className="srOnly">
        {query && `${flat.length} ${flat.length === 1 ? "result" : "results"}`}
      </span>
    </>
  );
}

function usePaletteItems(): PaletteItem[] {
  const app = useConsole();
  const openMessages = useOpenMessages();
  const navigation = useNavigation();
  const servers = useServers();
  const theme = useResolvedTheme();
  const { dashboard } = app;

  return useMemo(() => {
    const { go, href, openJob, jobHref, openServer, serverHref } = navigation;
    const items: PaletteItem[] = [];

    for (const entry of readRecent()) {
      items.push({
        group: "Recent",
        href: entry.hash,
        icon: Clock,
        id: `recent:${entry.hash}`,
        label: entry.label,
        run: () => {
          window.location.hash = entry.hash;
        },
      });
    }

    const act = (
      id: string,
      icon: LucideIcon,
      label: string,
      run: () => void,
      keywords = "",
    ) => items.push({ group: "Actions", icon, id: `do:${id}`, keywords, label, run });
    // A keyboard shortcut can be used before the account read returns.
    // These actions open editors. The editors check write access themselves.
    const loadingAccount = !dashboard.operator;
    if (loadingAccount || app.permissions.runJobs)
      act("run", Play, "Run a command", () => app.openRun(), "execute shell script job");
    if (openMessages)
      act("messages", History, "Recent messages", openMessages, "notification errors problems retry history");
    if (app.permissions.admin) {
      act("add", Plus, "Add server", app.addServer, "register install agent vps new");
    }
    if (loadingAccount || app.permissions.manageSchedules) act("schedule", CalendarClock, "New schedule", () =>
      go("Automation", "schedules", { tab: "new" }), "create cron automation");
    if (loadingAccount || app.permissions.manageNetwork) {
      act("tunnel", Waypoints, "New tunnel", () =>
        go("Network", "tunnel_plans", { tab: "new" }), "create wireguard gre connect");
      act("forward", Waypoints, "New port forward", () =>
        go("Network", "port_forwards", { tab: "new" }), "create nat");
    }
    if (loadingAccount || app.permissions.manageBackupPlans) act("plan", CalendarClock, "New backup plan", () =>
      go("Backups", "policies", { tab: "new" }), "create backup policy");
    if (loadingAccount || app.permissions.manageAlerts) act("rule", Plus, "New alert rule", () =>
      go("Observability", "alerts", { tab: "new" }), "create alert policy");
    act("artifacts", Files, "Job artifacts", () => go("Jobs", "history", { tab: "artifacts" }), "saved files backups agent builds");
    act("sessions", SquareTerminal, "Terminal sessions", () => go("Audit", "events", { tab: "sessions" }), "sign-ins history replay");
    act(
      "theme",
      theme === "dark" ? Sun : Moon,
      theme === "dark" ? "Use light theme" : "Use dark theme",
      () => setAppearance({ theme: theme === "dark" ? "light" : "dark" }),
      "appearance color color mode",
    );
    if (app.privilege.material) {
      act("lock", LockKeyhole, "Lock sensitive actions", app.privilege.lock, "privilege");
    } else {
      act("unlock", LockKeyholeOpen, "Unlock sensitive actions", app.privilege.openUnlock, "privilege super password");
    }
    act("signout", LogOut, "Sign out", app.signOut, "log out logout");

    for (const page of PAGES) {
      if (page.linkOnly || (page.adminOnly && !app.permissions.admin)) continue;
      const section = sectionForPage(page);
      items.push({
        group: "Pages",
        href: routeHash(routeForPage(page)),
        icon: section.icon,
        id: `page:${page.id}`,
        keywords: `${page.keywords ?? ""} ${section.label}`,
        label: pageName(page),
        run: () => go(page.view, page.subpage),
      });
    }

    for (const agent of app.agents) {
      const name = servers.name(agent.id);
      const state = agentDisplayState(agent);
      const keywords = `${agent.id} ${agent.status} ${agent.tags.join(" ")} ${agent.last_ip ?? ""} ${agent.registration_ip ?? ""}`;
      items.push({
        detail: state.label === "Online" ? undefined : state.label,
        group: "Servers",
        href: serverHref(agent.id),
        icon: Server,
        id: `server:${agent.id}`,
        keywords,
        label: name,
        run: () => openServer(agent.id),
      });
      for (const verb of SERVER_VERBS) {
        items.push({
          group: verb.label,
          href: serverHref(agent.id, verb.tab),
          icon: verb.icon,
          id: `${verb.tab}:${agent.id}`,
          keywords,
          label: `${verb.label} on ${name}`,
          run: () => openServer(agent.id, verb.tab),
        });
      }
      if (app.permissions.runJobs) items.push({
        group: "Run a command",
        icon: Play,
        id: `run:${agent.id}`,
        keywords,
        label: `Run a command on ${name}`,
        run: () =>
          app.openRun({ mode: "shell", selectorExpression: `id:${agent.id}`, fixedClientIds: [agent.id] }),
      });
    }

    for (const tag of dashboard.tags) {
      items.push({
        group: "Tags",
        icon: Tag,
        id: `tag:${tag.name}`,
        label: tag.name,
        run: () => {
          app.scope.setFleetQuery(`tag:${JSON.stringify(tag.name)}`);
          go("Fleet", "instances");
        },
      });
    }
    for (const view of app.scope.savedViews) {
      items.push({
        detail: view.query,
        group: "Saved filters",
        icon: Bookmark,
        id: `view:${view.id}`,
        label: view.name,
        run: () => {
          app.scope.applySavedFleetView(view.id);
          go("Fleet", "instances");
        },
      });
    }
    for (const job of dashboard.jobs) {
      if (isBackgroundStep(job)) continue;
      items.push({
        detail: `${jobStatusLook(job.status).label}, ${formatMoment(job.created_at)}`,
        group: "Jobs",
        href: jobHref(job.id),
        icon: ListChecks,
        id: `job:${job.id}`,
        keywords: `job ${job.id}`,
        label: `${jobTypeLabel(job.command_type)} on ${serverCount(job.target_count)}`,
        run: () => openJob(job.id),
      });
    }
    for (const schedule of dashboard.schedules) {
      items.push({
        group: "Schedules",
        href: href("Automation", "schedules", { item: schedule.id }),
        icon: CalendarClock,
        id: `schedule:${schedule.id}`,
        label: schedule.name,
        run: () => go("Automation", "schedules", { item: schedule.id }),
      });
    }
    for (const plan of dashboard.tunnelPlans) {
      items.push({
        group: "Tunnels",
        href: href("Network", "tunnel_plans", { item: plan.id }),
        icon: Waypoints,
        id: `tunnel:${plan.id}`,
        label: plan.name,
        run: () => go("Network", "tunnel_plans", { item: plan.id }),
      });
    }
    return items;
  }, [
    app,
    dashboard.jobs,
    dashboard.schedules,
    dashboard.tags,
    dashboard.tunnelPlans,
    navigation,
    openMessages,
    servers,
    theme,
  ]);
}

type RankedGroup = { items: PaletteItem[]; name: string };

const VERB_GROUPS = new Set([
  ...SERVER_VERBS.map((verb) => verb.label),
  "Run a command",
]);

function rank(items: PaletteItem[], query: string): RankedGroup[] {
  const text = query.trim().toLowerCase();
  if (!text) {
    return ["Recent", "Actions", "Pages"].map((name) => ({
      items: items.filter((item) => item.group === name),
      name,
    }));
  }
  if (UUID.test(text)) {
    const known = items.filter((item) => item.id.endsWith(text));
    if (known.length > 0) return [{ items: known, name: "Found" }];
  }
  const terms = text.split(/\s+/);
  const wanted = verbGroups(terms);
  const groups = new Map<string, Array<{ item: PaletteItem; score: number }>>();
  for (const item of items) {
    if (item.group === "Recent") continue;
    if (VERB_GROUPS.has(item.group) && !wanted.has(item.group)) continue;
    const score = scoreItem(item, terms);
    if (score === null) continue;
    const group = groups.get(item.group) ?? [];
    group.push({ item, score });
    groups.set(item.group, group);
  }
  return [...groups]
    .map(([name, entries]) => {
      entries.sort(
        (left, right) =>
          right.score - left.score ||
          left.item.label.localeCompare(right.item.label, undefined, {
            numeric: true,
          }),
      );
      return {
        best: entries[0].score,
        items: entries
          .slice(0, GROUP_LIMIT[name] ?? DEFAULT_GROUP_LIMIT)
          .map((entry) => entry.item),
        name,
      };
    })
    .sort((left, right) => right.best - left.best);
}

/** Server shortcuts appear only when the query names one of them. */
function verbGroups(terms: string[]): Set<string> {
  const groups = new Set<string>();
  if (terms.length < 2) return groups;
  const names = (words: readonly string[]) =>
    terms.some(
      (term) => term.length > 1 && words.some((word) => word.startsWith(term)),
    );
  for (const verb of SERVER_VERBS) {
    if (names(verb.words)) groups.add(verb.label);
  }
  if (names(RUN_WORDS)) groups.add("Run a command");
  return groups;
}

function scoreItem(item: PaletteItem, terms: string[]): number | null {
  const label = item.label.toLowerCase();
  const rest = `${item.keywords ?? ""} ${item.detail ?? ""}`.toLowerCase();
  const verbWords =
    SERVER_VERBS.find((verb) => verb.label === item.group)?.words ??
    (item.group === "Run a command" ? RUN_WORDS : []);
  let score = VERB_GROUPS.has(item.group) ? 2 : 0;
  for (const term of terms) {
    const at = label.indexOf(term);
    if (at === 0) score += 4;
    else if (at > 0) score += /[^a-z0-9]/.test(label[at - 1]) ? 3 : 1.5;
    else if (rest.includes(term)) score += 1;
    else if (verbWords.some((word) => word.startsWith(term))) score += 1;
    else return null;
  }
  return score;
}
