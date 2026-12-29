import {
  Bell,
  House,
  ListChecks,
  Menu as MenuIcon,
  Pin,
  PinOff,
  Server,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { setAppearance, useAppearance } from "../ui/appearance";
import { Button, IconButton, Tabs, followInApp } from "../ui/controls";
import { Notice } from "../ui/display";
import { Sheet } from "../ui/overlays";
import { PageHeaderProvider, usePageHeaderState } from "../ui/page";
import { ConsoleMessages } from "./Messages";
import { CommandPalette } from "./CommandPalette";
import { useConsole } from "./ConsoleContext";
import { useNavigation } from "./navigation";
import { rememberVisit } from "./recent";
import {
  pageForRoute,
  routeForPage,
  routeHash,
  sectionForPage,
  showsOwnPage,
  type ConsolePage,
} from "./routes";
import { useScrollMemory } from "./scrollMemory";
import {
  pageName,
  SERVER_PIN,
  Sidebar,
  type LiveState,
  type NavCount,
} from "./Sidebar";

const PHONE_TABS = [
  { icon: House, id: "home", label: "Home", subpage: "overview", view: "Home" },
  {
    icon: Server,
    id: "servers",
    label: "Servers",
    subpage: "instances",
    view: "Fleet",
  },
  {
    icon: Bell,
    id: "alerts",
    label: "Alerts",
    subpage: "alerts",
    view: "Fleet",
  },
  {
    icon: ListChecks,
    id: "jobs",
    label: "Jobs",
    subpage: "history",
    view: "Jobs",
  },
] as const;

/** Sidebar, page header and problem notices around every signed-in page. */
export function Shell({
  children,
  counts,
}: {
  children: ReactNode;
  counts: Partial<Record<string, NavCount>>;
}) {
  const { dashboard } = useConsole();
  const { route } = useNavigation();
  const { sidebar } = useAppearance();
  const header = usePageHeaderState();
  const mainRef = useRef<HTMLElement>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const live = useLiveState(dashboard.wsState);
  const page = pageForRoute(route);
  const title = header.heading?.title ?? pageName(page);

  const address = routeHash(route);
  useScrollMemory(mainRef, address);
  // Back and palette links can change pages while the phone menu is open.
  useEffect(() => setMenuOpen(false), [address]);
  useShortcuts(mainRef, () => setPaletteOpen(true));

  useEffect(() => {
    document.title = `${title} · vpsman`;
    // An object's page is remembered once its real name is known.
    if (!showsOwnPage(route) || header.heading) {
      rememberVisit({ hash: routeHash(route), label: title });
    }
  }, [header.heading, route, title]);

  return (
    <ConsoleMessages>
      <PageHeaderProvider value={header.slots}>
        <div className="app" data-sidebar={sidebar}>
          <a
            className="skipLink"
            href="#console-main-content"
            onClick={(event) => {
              event.preventDefault();
              mainRef.current?.focus();
            }}
          >
            Skip to content
          </a>
          <Sidebar
            counts={counts}
            live={live}
            onOpenPalette={() => setPaletteOpen(true)}
            rail={sidebar === "rail"}
          />
          <main
            className="main"
            id="console-main-content"
            ref={mainRef}
            tabIndex={-1}
          >
            <PageHead header={header} page={page} title={title} />
            <Notices live={live} />
            <div className="pageBody">{children}</div>
          </main>
          <PhoneBar
            counts={counts}
            menuOpen={menuOpen}
            onOpenMenu={() => setMenuOpen(true)}
          />
          <Sheet
            className="mobileMenu"
            onClose={() => setMenuOpen(false)}
            open={menuOpen}
            title={<span className="srOnly">Menu</span>}
          >
            <Sidebar
              counts={counts}
              live={live}
              onNavigate={() => setMenuOpen(false)}
              onOpenPalette={() => {
                setMenuOpen(false);
                setPaletteOpen(true);
              }}
              rail={false}
            />
          </Sheet>
        </div>
        <CommandPalette
          onClose={() => setPaletteOpen(false)}
          open={paletteOpen}
        />
      </PageHeaderProvider>
    </ConsoleMessages>
  );
}

function PageHead({
  header,
  page,
  title,
}: {
  header: ReturnType<typeof usePageHeaderState>;
  page: ConsolePage;
  title: string;
}) {
  const { permissions } = useConsole();
  const { go, route } = useNavigation();
  const section = sectionForPage(page);
  const tabs = section.pages.filter(
    (candidate) =>
      !candidate.linkOnly && (!candidate.adminOnly || permissions.admin),
  );
  const aboutOneObject = showsOwnPage(route);
  const parent =
    header.heading?.parent ??
    (aboutOneObject
      ? {
          href: routeHash(routeForPage(section.pages[0])),
          label: section.label,
        }
      : undefined);
  return (
    <header className="pageHead">
      <div className="pageHeadTop">
        <div className="pageTitle">
          <h1>
            {header.heading?.icon}
            {parent && (
              <a className="pageParent" href={parent.href}>
                {parent.label}
              </a>
            )}
            <span>
              {header.heading
                ? title
                : aboutOneObject
                  ? page.label
                  : section.label}
            </span>
          </h1>
          <div className="pageSummary" ref={header.setSummary} />
          <PinButton page={page} />
        </div>
        <div className="pageActions" ref={header.setActions} />
      </div>
      {!aboutOneObject && tabs.length > 1 && (
        <Tabs
          items={tabs.map((tab) => ({
            href: routeHash(routeForPage(tab)),
            id: tab.id,
            label: tab.label,
          }))}
          label={section.label}
          onChange={(id) => {
            const next = tabs.find((tab) => tab.id === id);
            if (next) go(next.view, next.subpage);
          }}
          value={page.id}
        />
      )}
      <div className="pageObjectTabs" ref={header.setTabs} />
    </header>
  );
}

/** Keeps a page or a server at hand in the sidebar. */
function PinButton({ page }: { page: ConsolePage }) {
  const { route } = useNavigation();
  const { pinned } = useAppearance();
  const isServer = page.id === "server" && route.item;
  if ((route.item || page.linkOnly) && !isServer) return null;
  // "New tunnel" is something being made, not a place to come back to.
  if (route.tab === "new") return null;
  const id = isServer ? `${SERVER_PIN}${route.item}` : page.id;
  const active = pinned.includes(id);
  return (
    <span className="pinButton" data-active={active || undefined}>
      <IconButton
        icon={active ? PinOff : Pin}
        label={active ? "Remove from the sidebar" : "Pin to the sidebar"}
        onClick={() =>
          setAppearance({
            pinned: active
              ? pinned.filter((entry) => entry !== id)
              : [...pinned, id],
          })
        }
        size="sm"
      />
    </span>
  );
}

/** Only problems are announced; a working connection is not news. */
function Notices({ live }: { live: LiveState }) {
  const { dashboard } = useConsole();
  if (dashboard.authRefreshError) {
    return (
      <div className="pageNotice">
        <Notice
          action={
            <Button onClick={() => void dashboard.retryAuthRefresh()} size="sm">
              Try again
            </Button>
          }
          title="Your session could not be renewed"
          tone="bad"
        >
          {dashboard.authRefreshError}
        </Notice>
      </div>
    );
  }
  if (live === "connected") return null;
  return (
    <div className="pageNotice">
      <Notice
        title={live === "offline" ? "You are offline" : "Reconnecting"}
        tone="warn"
      >
        {live === "offline"
          ? "You see the last known data. Actions will not work until the connection is back."
          : "Live updates are paused. You see the last known data until the connection is back."}
      </Notice>
    </div>
  );
}

const LIVE_GRACE_MS = 4_000;

/** Reports a lost connection only once it lasts, so a blip stays invisible. */
function useLiveState(wsState: string): LiveState {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  const actual: LiveState = !online
    ? "offline"
    : wsState === "connected"
      ? "connected"
      : "connecting";
  const [shown, setShown] = useState<LiveState>("connected");
  useEffect(() => {
    if (actual !== "connecting") {
      setShown(actual);
      return undefined;
    }
    const timer = window.setTimeout(() => setShown(actual), LIVE_GRACE_MS);
    return () => window.clearTimeout(timer);
  }, [actual]);
  return shown;
}

function useShortcuts(
  mainRef: RefObject<HTMLElement | null>,
  openPalette: () => void,
) {
  const openRef = useRef(openPalette);
  openRef.current = openPalette;
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        openRef.current();
        return;
      }
      const target = event.target as HTMLElement | null;
      const typing =
        target?.isContentEditable ||
        target?.closest(
          "input, textarea, select, .xterm, .cm-editor, [role=dialog]",
        );
      if (event.key === "/" && !typing && !event.ctrlKey && !event.metaKey) {
        const search = mainRef.current?.querySelector<HTMLElement>(
          ".gridSearch [role=combobox], [data-page-search] input",
        );
        if (!search) return;
        event.preventDefault();
        search.focus();
      }
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [mainRef]);
}

function PhoneBar({
  counts,
  menuOpen,
  onOpenMenu,
}: {
  counts: Partial<Record<string, NavCount>>;
  menuOpen: boolean;
  onOpenMenu: () => void;
}) {
  const { go, href, route } = useNavigation();
  const active = sectionForPage(pageForRoute(route)).id;
  const inBar = PHONE_TABS.some((tab) => tab.id === active);
  return (
    <nav aria-label="Shortcuts" className="mobileTabs">
      {PHONE_TABS.map((tab) => {
        const Icon = tab.icon;
        const count = counts[tab.id];
        return (
          <a
            aria-current={tab.id === active ? "page" : undefined}
            href={href(tab.view, tab.subpage)}
            key={tab.id}
            onClick={(event) =>
              followInApp(event, () => go(tab.view, tab.subpage))
            }
          >
            <Icon aria-hidden />
            {tab.label}
            {count && (
              <span
                aria-label={count.label}
                className="navCount"
                data-tone={count.tone}
                role="img"
              >
                {count.value}
              </span>
            )}
          </a>
        );
      })}
      <button
        aria-current={!inBar ? "page" : undefined}
        aria-expanded={menuOpen}
        onClick={onOpenMenu}
        type="button"
      >
        <MenuIcon aria-hidden />
        More
      </button>
    </nav>
  );
}
