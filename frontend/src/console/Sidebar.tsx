import {
  ChevronRight,
  CircleUser,
  LockKeyhole,
  LockKeyholeOpen,
  LogOut,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Server,
  Settings2,
  Sun,
  WifiOff,
  type LucideIcon,
} from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  type ReactElement,
  type ReactNode,
} from "react";
import { setAppearance, useAppearance } from "../ui/appearance";
import { IconButton, Menu, Tooltip, followInApp } from "../ui/controls";
import { Kbd } from "../ui/display";
import { useConfirm } from "./confirm";
import { useConsole } from "./ConsoleContext";
import { useNavigation, useServers } from "./navigation";
import {
  listedPages,
  pageById,
  pageName,
  routeForPage,
  routeHash,
  sectionForPage,
  SECTIONS,
  shownPage,
  type ConsolePage,
  type ConsoleSection,
} from "./routes";
import { MessagesButton } from "./Messages";
import { ScopeControl } from "./ScopeControl";

export type LiveState = "connected" | "connecting" | "offline";

export type NavCount = {
  label: string;
  tone: "bad" | "info" | "warn";
  value: string;
};

const IS_MAC =
  typeof navigator !== "undefined" &&
  /mac|iphone|ipad/i.test(navigator.platform);

export function Sidebar({
  counts,
  live,
  onOpenPalette,
  onNavigate,
  rail,
}: {
  counts: Partial<Record<string, NavCount>>;
  live: LiveState;
  /** Called after a choice, so the phone menu can close itself. */
  onNavigate?: () => void;
  onOpenPalette: () => void;
  rail: boolean;
}) {
  const { permissions } = useConsole();
  const { go, route } = useNavigation();
  const { pinned } = useAppearance();
  const nav = useRef<HTMLElement>(null);
  const place = `${shownPage(route).id} ${route.item ?? ""}`;
  // Admins get more pages listed, as soon as it is known that they are one.
  useEffect(() => {
    if (nav.current) showOpenPage(nav.current);
  }, [permissions.admin, place]);

  return (
    <aside className="sidebar">
      <div className="sidebarHead">
        <a
          className="brand"
          href={routeHash(routeForPage(SECTIONS[0].pages[0]))}
          onClick={(event) =>
            followInApp(event, () => {
              go("Home");
              onNavigate?.();
            })
          }
        >
          <img alt="" src="/favicon.svg" />
          <span>vpsman</span>
        </a>
        {!onNavigate && (
          <IconButton
            icon={rail ? PanelLeftOpen : PanelLeftClose}
            label={rail ? "Widen the sidebar" : "Narrow the sidebar"}
            onClick={() => setAppearance({ sidebar: rail ? "full" : "rail" })}
            size="sm"
          />
        )}
      </div>
      <RailTip enabled={rail} text="Search or jump to…">
        <button className="sideSearch" onClick={onOpenPalette} type="button">
          <Search aria-hidden />
          <span>Search or jump to…</span>
          <Kbd>{IS_MAC ? "⌘K" : "Ctrl K"}</Kbd>
        </button>
      </RailTip>
      <ScopeControl rail={rail} />
      <nav aria-label="Main" className="sideNav" ref={nav}>
        {pinned.length > 0 && (
          <ul aria-label="Pinned" className="navPins">
            {pinned.map((pin) => (
              <PinnedLink
                key={pin}
                onNavigate={onNavigate}
                pin={pin}
                rail={rail}
              />
            ))}
          </ul>
        )}
        <ul className="navTree">
          {SECTIONS.map((section) => (
            <NavSection
              count={counts[section.id]}
              key={section.id}
              onNavigate={onNavigate}
              rail={rail}
              section={section}
            />
          ))}
        </ul>
      </nav>
      <div className="sideFoot">
        {live !== "connected" && (
          <RailTip enabled={rail} text={LIVE_TEXT[live]}>
            <span className="sideFootButton" data-tone="warn" role="status">
              <WifiOff aria-hidden />
              <span>
                <span>{LIVE_TEXT[live]}</span>
              </span>
            </span>
          </RailTip>
        )}
        <div className="sideFootRow">
          <UnlockRow onNavigate={onNavigate} rail={rail} />
          <MessagesButton onNavigate={onNavigate} />
          <AccountRow onNavigate={onNavigate} />
        </div>
      </div>
    </aside>
  );
}

/**
 * Scrolls the menu so that the open page can be seen in it, with the pages
 * beside it. A pin that shows the page already is enough.
 */
function showOpenPage(nav: HTMLElement) {
  const { bottom, top } = nav.getBoundingClientRect();
  const marks = [...nav.querySelectorAll('[aria-current="page"]')];
  const pinInView = marks.some((mark) => {
    const box = mark.getBoundingClientRect();
    return (
      mark.closest(".navPins") !== null &&
      box.top >= top &&
      box.bottom <= Math.min(bottom, window.innerHeight)
    );
  });
  const mark = marks[marks.length - 1];
  if (pinInView || !mark) return;
  mark.closest(".navSection")?.scrollIntoView({ block: "nearest" });
  mark.scrollIntoView({ block: "nearest" });
}

const LIVE_TEXT: Record<LiveState, string> = {
  connected: "Live",
  connecting: "Reconnecting…",
  offline: "No connection",
};

/**
 * An area and its pages. The area opens its first page. Its pages stay listed
 * until somebody folds them; a folded area still shows the page that is open.
 * The narrow sidebar has only room for the areas, and lists the pages beside
 * the one under the pointer.
 */
function NavSection({
  count,
  onNavigate,
  rail,
  section,
}: {
  count?: NavCount;
  onNavigate?: () => void;
  rail: boolean;
  section: ConsoleSection;
}) {
  const { openPage, route } = useNavigation();
  const { permissions } = useConsole();
  const { unfolded } = useAppearance();
  const listId = useId();
  const current = shownPage(route);
  const active = sectionForPage(current) === section;
  const pages = listedPages(section, permissions.admin);
  const [first] = pages;
  const only = pages.length === 1;
  const open = unfolded[section.id] ?? section.open ?? active;
  const listed =
    open || rail ? pages : pages.filter((page) => page === current);
  const item = useRef<HTMLLIElement>(null);
  const wasOpen = useRef(open);
  useEffect(() => {
    // Unfolding an area at the lower edge brings its pages into view.
    if (open && !wasOpen.current) {
      item.current?.scrollIntoView({ block: "nearest" });
    }
    wasOpen.current = open;
  }, [open]);
  const fold = (next: boolean) =>
    setAppearance({ unfolded: { ...unfolded, [section.id]: next } });
  const visit = (page: ConsolePage) => {
    openPage(page);
    onNavigate?.();
  };
  return (
    <li
      className="navSection"
      onFocus={rail ? placeFlyout : undefined}
      onPointerEnter={rail ? placeFlyout : undefined}
      ref={item}
    >
      <div className="navSectionHead">
        <NavLink
          active={active}
          count={count}
          current={only && active}
          href={routeHash(routeForPage(first))}
          icon={section.icon}
          label={section.label}
          onSelect={() => {
            if (!only && !open) fold(true);
            visit(first);
          }}
          rail={rail && only}
        />
        {!only && (
          <button
            aria-controls={listId}
            aria-expanded={open}
            aria-label={`Pages of ${section.label}`}
            className="navFold"
            onClick={() => fold(!open)}
            type="button"
          >
            <ChevronRight aria-hidden />
          </button>
        )}
      </div>
      {!only && listed.length > 0 && (
        <ul aria-label={section.label} className="navPages" id={listId}>
          {listed.map((page) => (
            <li key={page.id}>
              <a
                aria-current={page === current ? "page" : undefined}
                className="navPage"
                href={routeHash(routeForPage(page))}
                onClick={(event) => followInApp(event, () => visit(page))}
              >
                {page.label}
              </a>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** Beside its area, and never beyond the lower edge of the window. */
function placeFlyout(event: { currentTarget: HTMLElement }) {
  const section = event.currentTarget;
  const height = section.querySelector<HTMLElement>(".navPages")?.offsetHeight;
  if (!height) return;
  const top = Math.min(
    section.getBoundingClientRect().top,
    window.innerHeight - height - 8,
  );
  section.style.setProperty("--flyout-top", `${Math.max(8, top)}px`);
}

function NavLink({
  active,
  count,
  current = active,
  href,
  icon: Icon,
  label,
  onSelect,
  rail,
}: {
  /** The open page belongs to it. */
  active: boolean;
  count?: NavCount;
  /** It is the open page itself. */
  current?: boolean;
  href: string;
  icon: LucideIcon;
  label: string;
  onSelect: () => void;
  /** Names the icon in a tooltip. */
  rail: boolean;
}) {
  return (
    <RailTip enabled={rail} text={count ? `${label}: ${count.label}` : label}>
      <a
        aria-current={current ? "page" : undefined}
        className="navLink"
        data-active={active || undefined}
        href={href}
        onClick={(event) => followInApp(event, onSelect)}
      >
        <Icon aria-hidden />
        <span>{label}</span>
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
    </RailTip>
  );
}

function PinnedLink({
  onNavigate,
  pin,
  rail,
}: {
  onNavigate?: () => void;
  pin: string;
  rail: boolean;
}) {
  const { openPage, openServer, route, serverHref } = useNavigation();
  const { byId, name } = useServers();
  if (pin.startsWith(SERVER_PIN)) {
    const id = pin.slice(SERVER_PIN.length);
    if (!byId.has(id)) return null;
    return (
      <li>
        <NavLink
          active={
            route.subpage.startsWith("instance_detail") && route.item === id
          }
          href={serverHref(id)}
          icon={Server}
          label={name(id)}
          onSelect={() => {
            openServer(id);
            onNavigate?.();
          }}
          rail={rail}
        />
      </li>
    );
  }
  const page = pageById(pin);
  if (!page) return null;
  return (
    <li>
      <NavLink
        active={shownPage(route).id === page.id && !route.item}
        href={routeHash(routeForPage(page))}
        icon={sectionForPage(page).icon}
        label={pageName(page)}
        onSelect={() => {
          openPage(page);
          onNavigate?.();
        }}
        rail={rail}
      />
    </li>
  );
}

export const SERVER_PIN = "server:";

function UnlockRow({
  onNavigate,
  rail,
}: {
  onNavigate?: () => void;
  rail: boolean;
}) {
  const { privilege } = useConsole();
  const confirm = useConfirm();
  const unlocked = privilege.material !== null;
  return (
    <RailTip
      enabled={rail}
      text={unlocked ? "Unlocked. Click to lock" : "Locked. Click to unlock"}
    >
      <button
        className="sideFootButton"
        data-tone={unlocked ? "ok" : undefined}
        onClick={() => {
          onNavigate?.();
          if (!unlocked) {
            privilege.openUnlock();
            return;
          }
          void confirm({
            confirmLabel: "Lock",
            detail:
              "To unlock again you need the super password and salt, or your saved passphrase.",
            run: privilege.lock,
            title: "Lock sensitive actions?",
          });
        }}
        type="button"
      >
        {unlocked ? <LockKeyholeOpen aria-hidden /> : <LockKeyhole aria-hidden />}
        <span>
          <span>{unlocked ? "Unlocked" : "Locked"}</span>
        </span>
        <span aria-hidden className="sideFootAction">
          {unlocked ? "Lock" : "Unlock"}
        </span>
      </button>
    </RailTip>
  );
}

function AccountRow({ onNavigate }: { onNavigate?: () => void }) {
  const { dashboard, signOut } = useConsole();
  const { go } = useNavigation();
  const { theme } = useAppearance();
  const operator = dashboard.operator;
  const name = operator?.username ?? "Signed in";
  const open = (view: "Access" | "System", subpage: string) => () => {
    go(view, subpage);
    onNavigate?.();
  };
  return (
    <Menu
      align="start"
      header={operator ? `${name}, ${operator.role}` : name}
      items={[
        {
          icon: CircleUser,
          label: "My account",
          onSelect: open("Access", "account"),
        },
        {
          icon: Settings2,
          label: "Preferences",
          onSelect: open("System", "preferences"),
        },
        {
          checked: theme === "light",
          icon: Sun,
          label: "Light",
          onSelect: () => setAppearance({ theme: "light" }),
          separatorBefore: true,
        },
        {
          checked: theme === "dark",
          icon: Moon,
          label: "Dark",
          onSelect: () => setAppearance({ theme: "dark" }),
        },
        {
          checked: theme === "system",
          icon: Monitor,
          label: "Same as the system",
          onSelect: () => setAppearance({ theme: "system" }),
        },
        {
          icon: LogOut,
          label: "Sign out",
          onSelect: signOut,
          separatorBefore: true,
        },
      ]}
      label="Account"
      trigger={
        <button
          aria-label={`Account: ${name}`}
          className="sideFootIcon"
          title={name}
          type="button"
        >
          <span
            aria-hidden
            className="avatar"
            data-initial={name.slice(0, 1).toUpperCase()}
          />
        </button>
      }
    />
  );
}

/** Tooltips name the icons while the sidebar is narrow. */
export function RailTip({
  children,
  enabled,
  text,
}: {
  children: ReactElement;
  enabled: boolean;
  text: ReactNode;
}) {
  return (
    <Tooltip content={enabled ? text : null} side="right">
      {children}
    </Tooltip>
  );
}
