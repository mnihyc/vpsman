import {
  Bell,
  House,
  LayoutGrid,
  List,
  ListChecks,
  Menu as MenuIcon,
  Pin,
  PinOff,
  Waypoints,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { onReturn } from "../historyEntryState";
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
  listedPages,
  pageById,
  pageName,
  parseRouteHash,
  routeForPage,
  routeHash,
  sectionForPage,
  SECTIONS,
  shownPage,
  showsOwnPage,
  type ConsolePage,
} from "./routes";
import { useScrollMemory } from "./scrollMemory";
import { SERVER_PIN, Sidebar, type LiveState, type NavCount } from "./Sidebar";

/** One tap away on a phone; everything else is in the menu. */
const PHONE_TABS = [
  { icon: House, id: "home", label: "Home" },
  { icon: List, id: "servers", label: "List" },
  { icon: LayoutGrid, id: "servers.cards", label: "Cards" },
  { icon: Waypoints, id: "network.tunnels", label: "Tunnels" },
  { icon: Bell, id: "alerts", label: "Alerts" },
  { icon: ListChecks, id: "jobs", label: "Jobs" },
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
  const page = shownPage(route);
  const title = header.heading?.title ?? pageName(page);

  const address = routeHash(route);
  useScrollMemory(mainRef, address);
  // What lies over a page goes with it, also when Back changes only a part.
  const closeOverlays = useCallback(() => {
    setMenuOpen(false);
    setPaletteOpen(false);
  }, []);
  useEffect(closeOverlays, [address, closeOverlays]);
  useEffect(() => onReturn(closeOverlays), [closeOverlays]);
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
  const { openPage, route } = useNavigation();
  const section = sectionForPage(page);
  const tabs = listedPages(section, permissions.admin);
  const aboutOneObject = showsOwnPage(route);
  const [first] = section.pages;
  const ofObject = header.heading?.parent;
  // Several areas have a page called "Servers" or "Files".
  const parent =
    ofObject ??
    (section.pages.length > 1
      ? { href: routeHash(routeForPage(first)), label: section.label }
      : undefined);
  return (
    <header className="pageHead">
      <div className="pageHeadTop">
        <div className="pageTitle">
          <h1>
            {header.heading?.icon}
            {parent && (
              <a
                className="pageParent"
                // "Servers" alone would be the list of servers.
                data-needed={
                  SECTIONS.some(({ label }) => label === page.label) ||
                  undefined
                }
                href={parent.href}
                // The area is an entry of the menu here as well.
                onClick={
                  ofObject
                    ? undefined
                    : (event) => followInApp(event, () => openPage(first))
                }
              >
                {parent.label}
              </a>
            )}
            <span>
              {header.heading
                ? title
                : section.pages.length > 1
                  ? page.label
                  : section.label}
            </span>
          </h1>
          <div className="pageSummary" ref={header.setSummary} />
          <PinButton page={page} />
        </div>
        <div className="pageActions" ref={header.setActions} />
      </div>
      {/* The sidebar lists them. A phone has it behind a button. */}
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
            if (next) openPage(next);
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
  const { listHref, openPage, route } = useNavigation();
  const open = shownPage(route);
  // A server belongs to the form of the list it was opened from.
  const page =
    open.id === "server"
      ? shownPage(parseRouteHash(listHref("Fleet", "instances"))!)
      : open;
  // A page without a tab of its own belongs to the first one of its area.
  const active =
    PHONE_TABS.find((tab) => tab.id === page.id) ??
    PHONE_TABS.find((tab) =>
      sectionForPage(page).pages.some(({ id }) => id === tab.id),
    );
  return (
    <nav aria-label="Shortcuts" className="mobileTabs">
      {PHONE_TABS.map((tab) => {
        const Icon = tab.icon;
        const count = counts[tab.id];
        const target = pageById(tab.id)!;
        return (
          <a
            aria-current={tab === active ? "page" : undefined}
            href={routeHash(routeForPage(target))}
            key={tab.id}
            onClick={(event) => followInApp(event, () => openPage(target))}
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
        aria-current={!active ? "page" : undefined}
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
