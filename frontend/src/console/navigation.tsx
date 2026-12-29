import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type AnchorHTMLAttributes,
  type ReactNode,
} from "react";
import { pushHistoryEntry, replaceHistoryEntry } from "../historyEntryState";
import { parsePublicShareRouteHash } from "../publicShareRoute";
import type { ActiveView, AgentView } from "../types";
import { followInApp, LinkButton } from "../ui/controls";
import { formatVpsName } from "../utils";
import { usePanelDisplaySettings } from "../panelDisplay";
import {
  pageForRoute,
  parseRouteHash,
  resolveRoute,
  routeHash,
  sameRoute,
  type ConsoleRoute,
} from "./routes";

type RouteExtra = { item?: string | null; tab?: string | null };

type GoOptions = {
  /** Leaves without asking, e.g. right after the draft was saved. */
  force?: boolean;
  replace?: boolean;
};

export type ConsoleNavigation = {
  /** Opens a page. Accepts current and former page ids. */
  go: (
    view: ActiveView,
    subpage?: string,
    extra?: RouteExtra & GoOptions,
  ) => void;
  /** The link to a page, for href attributes. */
  href: (view: ActiveView, subpage?: string, extra?: RouteExtra) => string;
  jobHref: (jobId: string) => string;
  openJob: (jobId: string) => void;
  openServer: (clientId: string, tab?: string | null) => void;
  route: ConsoleRoute;
  serverHref: (clientId: string, tab?: string | null) => string;
  /** Switches the tab inside the current page and keeps everything else. */
  setTab: (tab: string | null, options?: { replace?: boolean }) => void;
};

type UnsavedWork = {
  message: string;
  stays: (next: ConsoleRoute) => boolean;
};

/** What leaving the current address would lose, while something is unsaved. */
const unsavedWork = new Set<UnsavedWork>();
/** Called when some of it is saved or given up. */
const settledListeners = new Set<() => void>();

function lostWork(next: ConsoleRoute): string[] {
  return [...unsavedWork]
    .filter((work) => !work.stays(next))
    .map((work) => work.message);
}

/**
 * Asks before unsaved work is lost: when another address opens, by a click or
 * with Back, on reload and when the browser tab is closed. Say what would be
 * lost. A page that keeps its draft while its own tabs or items change says so
 * with `stays`.
 */
export function useUnsavedGuard(
  unsaved: boolean,
  message = "Your changes on this page have not been saved.",
  stays?: (next: ConsoleRoute) => boolean,
): void {
  const staysRef = useRef(stays);
  staysRef.current = stays;
  useEffect(() => {
    if (!unsaved) return undefined;
    const work: UnsavedWork = {
      message,
      stays: (next) => staysRef.current?.(next) ?? false,
    };
    unsavedWork.add(work);
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      unsavedWork.delete(work);
      window.removeEventListener("beforeunload", warn);
      for (const settled of settledListeners) settled();
    };
  }, [message, unsaved]);
}

/** A navigation that waits for the person to give up unsaved work. */
export type PendingLeave = {
  cancel: () => void;
  confirm: () => void;
  message: string;
  next: ConsoleRoute;
};

const NavigationContext = createContext<ConsoleNavigation | null>(null);

export const NavigationProvider = NavigationContext.Provider;

export function useNavigation(): ConsoleNavigation {
  const value = useContext(NavigationContext);
  if (!value) throw new Error("useNavigation needs a NavigationProvider");
  return value;
}

/**
 * Keeps the route in step with the address bar. Page-scoped query parameters
 * are dropped when another page opens, so they never leak between pages.
 */
export function useConsoleRouter(startRoute: ConsoleRoute): {
  navigation: ConsoleNavigation;
  pendingLeave: PendingLeave | null;
} {
  const [route, setRoute] = useState<ConsoleRoute>(
    () => parseRouteHash(window.location.hash) ?? startRoute,
  );
  const [pendingLeave, setPendingLeave] = useState<PendingLeave | null>(null);
  const routeRef = useRef(route);
  routeRef.current = route;

  const show = useCallback((next: ConsoleRoute, options: GoOptions = {}) => {
    const page = pageForRoute(next);
    const samePage =
      page === pageForRoute(routeRef.current) &&
      next.item === routeRef.current.item &&
      // Each tab of a server is a page of its own, with its own parameters.
      (page.id !== "server" || next.tab === routeRef.current.tab);
    const moves = !sameRoute(routeRef.current, next);
    const lost = moves && !options.force ? lostWork(next) : [];
    if (lost.length > 0) {
      setPendingLeave({
        cancel: () => setPendingLeave(null),
        confirm: () => {
          setPendingLeave(null);
          unsavedWork.clear();
          show(next, { ...options, force: true });
        },
        message: lost.join(" "),
        next,
      });
      return;
    }
    const hash = routeHash(next);
    if (window.location.hash !== hash) {
      const url = currentUrl(hash, samePage);
      if (options.replace) replaceHistoryEntry(url);
      else pushHistoryEntry(url);
    }
    if (!sameRoute(routeRef.current, next)) setRoute(next);
  }, []);

  // A form that was being saved may be through while the question is open.
  // Then nothing is in the way any more.
  useEffect(() => {
    if (!pendingLeave) return undefined;
    const settled = () =>
      queueMicrotask(() => {
        // A new message replaces the old one: gone and there again at once.
        if (lostWork(pendingLeave.next).length === 0) pendingLeave.confirm();
      });
    settledListeners.add(settled);
    return () => {
      settledListeners.delete(settled);
    };
  }, [pendingLeave]);

  useEffect(() => {
    const canonical = routeHash(routeRef.current);
    if (window.location.hash !== canonical) {
      replaceHistoryEntry(currentUrl(canonical, true));
    }
    const follow = () => {
      if (parsePublicShareRouteHash(window.location.hash)) return;
      const next =
        parseRouteHash(window.location.hash) ?? resolveRoute("Home");
      const same = sameRoute(routeRef.current, next);
      if (!same && lostWork(next).length > 0) {
        // Back was pressed: stay here until the person has decided.
        pushHistoryEntry(currentUrl(routeHash(routeRef.current), true));
        show(next);
        return;
      }
      const hash = routeHash(next);
      if (window.location.hash !== hash) {
        replaceHistoryEntry(currentUrl(hash, true));
      }
      if (!same) setRoute(next);
    };
    window.addEventListener("hashchange", follow);
    window.addEventListener("popstate", follow);
    return () => {
      window.removeEventListener("hashchange", follow);
      window.removeEventListener("popstate", follow);
    };
  }, [show]);

  const navigation = useMemo<ConsoleNavigation>(() => {
    const href: ConsoleNavigation["href"] = (view, subpage, extra) =>
      routeHash(resolveRoute(view, subpage, extra));
    const go: ConsoleNavigation["go"] = (view, subpage, extra) =>
      show(resolveRoute(view, subpage, extra), extra);
    return {
      go,
      href,
      jobHref: (jobId) => href("Jobs", "history", { item: jobId }),
      openJob: (jobId) => go("Jobs", "history", { item: jobId }),
      openServer: (clientId, tab) =>
        go("Fleet", "instance_detail", { item: clientId, tab }),
      route,
      serverHref: (clientId, tab) =>
        href("Fleet", "instance_detail", { item: clientId, tab }),
      setTab: (tab, options) =>
        show(
          resolveRoute(routeRef.current.view, routeRef.current.subpage, {
            item: routeRef.current.item,
            tab,
          }),
          options,
        ),
    };
  }, [route, show]);

  return { navigation, pendingLeave };
}

function currentUrl(hash: string, keepSearch: boolean): string {
  return `${window.location.pathname}${keepSearch ? window.location.search : ""}${hash}`;
}

/* Links ---------------------------------------------------------------------- */

type RouteLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> &
  RouteExtra & {
    children: ReactNode;
    subpage?: string;
    view: ActiveView;
  };

/** An in-app link. Middle click, Ctrl and "open in new tab" all work. */
export const RouteLink = forwardRef<HTMLAnchorElement, RouteLinkProps>(
  function RouteLink(
    { children, item, onClick, subpage, tab, view, ...rest },
    ref,
  ) {
    const { go, href } = useNavigation();
    return (
      <a
        {...rest}
        href={href(view, subpage, { item, tab })}
        onClick={(event) => {
          onClick?.(event);
          event.stopPropagation();
          followInApp(event, () => go(view, subpage, { item, tab }));
        }}
        ref={ref}
      >
        {children}
      </a>
    );
  },
);

/** A link that looks like a button, for steps that lead to another page. */
export function RouteButton({
  children,
  item,
  subpage,
  tab,
  view,
  ...look
}: RouteExtra &
  Pick<
    React.ComponentProps<typeof LinkButton>,
    "children" | "icon" | "iconRight" | "size" | "variant" | "wide"
  > & { subpage?: string; view: ActiveView }) {
  const { go, href } = useNavigation();
  return (
    <LinkButton
      {...look}
      href={href(view, subpage, { item, tab })}
      onClick={(event) =>
        followInApp(event, () => go(view, subpage, { item, tab }))
      }
    >
      {children}
    </LinkButton>
  );
}

const ServersContext = createContext<ReadonlyMap<string, AgentView>>(new Map());

export const ServersProvider = ServersContext.Provider;

/** Names and lookups for every server the operator may see. */
export function useServers() {
  const byId = useContext(ServersContext);
  const mode = usePanelDisplaySettings().vpsNameDisplayMode;
  return useMemo(
    () => ({
      byId,
      /** Display name, or the id of a server that is gone. */
      name: (clientId: string) => {
        const server = byId.get(clientId);
        return server ? formatVpsName(server, mode) : clientId;
      },
    }),
    [byId, mode],
  );
}

/** A server's name, linked to its page. A deleted server stays plain text. */
export function ServerLink({
  children,
  id,
  tab,
}: {
  children?: ReactNode;
  id: string;
  tab?: string;
}) {
  const { byId, name } = useServers();
  const label = children ?? name(id);
  if (!byId.has(id)) {
    return (
      <span className="muted" title="This server is no longer in the inventory">
        {label}
      </span>
    );
  }
  return (
    <RouteLink item={id} subpage="instance_detail" tab={tab} view="Fleet">
      {label}
    </RouteLink>
  );
}

/** A job, linked to its page. Shows the start of the id unless given text. */
export function JobLink({ children, id }: { children?: ReactNode; id: string }) {
  return (
    <RouteLink item={id} subpage="history" view="Jobs">
      {children ?? <span className="code">{id.slice(0, 8)}</span>}
    </RouteLink>
  );
}
