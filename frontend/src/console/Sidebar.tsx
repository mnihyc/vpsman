import {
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
import type { ReactElement, ReactNode } from "react";
import { setAppearance, useAppearance } from "../ui/appearance";
import { IconButton, Menu, Tooltip, followInApp } from "../ui/controls";
import { Kbd } from "../ui/display";
import { useConfirm } from "./confirm";
import { useConsole } from "./ConsoleContext";
import { useNavigation, useServers } from "./navigation";
import {
  pageById,
  pageForRoute,
  routeForPage,
  routeHash,
  sectionForPage,
  SECTIONS,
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

export const IS_MAC =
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
  const { go, route } = useNavigation();
  const appearance = useAppearance();
  const page = pageForRoute(route);
  const activeSection = sectionForPage(page);
  const groups = groupSections();
  const pins = appearance.pinned;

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
      <nav aria-label="Main" className="sideNav">
        {pins.length > 0 && (
          <div className="navGroup">
            <span className="navGroupLabel">Pinned</span>
            {pins.map((pin) => (
              <PinnedLink
                key={pin}
                onNavigate={onNavigate}
                pin={pin}
                rail={rail}
              />
            ))}
          </div>
        )}
        {groups.map(([group, sections]) => (
          <div className="navGroup" key={group || "main"}>
            {group && <span className="navGroupLabel">{group}</span>}
            {sections.map((section) => (
              <NavLink
                active={section.id === activeSection.id}
                count={counts[section.id]}
                href={routeHash(routeForPage(section.pages[0]))}
                icon={section.icon}
                key={section.id}
                label={section.label}
                onSelect={() => {
                  const first = section.pages[0];
                  go(first.view, first.subpage);
                  onNavigate?.();
                }}
                rail={rail}
              />
            ))}
          </div>
        ))}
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
        <MessagesButton onNavigate={onNavigate} rail={rail} />
        <UnlockRow onNavigate={onNavigate} rail={rail} />
        <AccountRow onNavigate={onNavigate} />
      </div>
    </aside>
  );
}

const LIVE_TEXT: Record<LiveState, string> = {
  connected: "Live",
  connecting: "Reconnecting…",
  offline: "No connection",
};

function groupSections(): Array<[string, ConsoleSection[]]> {
  const groups: Array<[string, ConsoleSection[]]> = [];
  for (const section of SECTIONS) {
    const last = groups[groups.length - 1];
    if (last && last[0] === section.group) last[1].push(section);
    else groups.push([section.group, [section]]);
  }
  return groups;
}

function NavLink({
  active,
  count,
  href,
  icon: Icon,
  label,
  onSelect,
  rail,
}: {
  active: boolean;
  count?: NavCount;
  href: string;
  icon: LucideIcon;
  label: string;
  onSelect: () => void;
  rail: boolean;
}) {
  return (
    <RailTip enabled={rail} text={count ? `${label}: ${count.label}` : label}>
      <a
        aria-current={active ? "page" : undefined}
        className="navLink"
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
  const { go, openServer, route, serverHref } = useNavigation();
  const { byId, name } = useServers();
  if (pin.startsWith(SERVER_PIN)) {
    const id = pin.slice(SERVER_PIN.length);
    if (!byId.has(id)) return null;
    return (
      <NavLink
        active={route.subpage.startsWith("instance_detail") && route.item === id}
        href={serverHref(id)}
        icon={Server}
        label={name(id)}
        onSelect={() => {
          openServer(id);
          onNavigate?.();
        }}
        rail={rail}
      />
    );
  }
  const page = pageById(pin);
  if (!page) return null;
  return (
    <NavLink
      active={pageForRoute(route).id === page.id && !route.item}
      href={routeHash(routeForPage(page))}
      icon={sectionForPage(page).icon}
      label={pageName(page)}
      onSelect={() => {
        go(page.view, page.subpage);
        onNavigate?.();
      }}
      rail={rail}
    />
  );
}

export const SERVER_PIN = "server:";

/** A page's name on its own, e.g. "Network map" outside of its area. */
export function pageName(page: ConsolePage): string {
  const section = sectionForPage(page);
  return section.pages.length === 1 || section.label === page.label
    ? section.label
    : `${section.label}: ${page.label}`;
}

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
          className="sideFootButton"
          type="button"
        >
          <span aria-hidden className="avatar" data-initial={name.slice(0, 1).toUpperCase()} />
          <span>
            <span>{name}</span>
          </span>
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
