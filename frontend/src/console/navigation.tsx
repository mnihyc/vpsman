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
import { forgetWithAccount } from "../accountMemory";
import {
  ensureHistoryEntryId,
  isPlainStep,
  keepInStep,
  keptInStep,
  onReturn,
  pushHistoryEntry,
  replaceHistoryEntry,
  stayOnStep,
} from "../historyEntryState";
import { pageNarrowed } from "../listMemory";
import { parsePublicShareRouteHash } from "../publicShareRoute";
import type { ActiveView, AgentView } from "../types";
import { followInApp, LinkButton } from "../ui/controls";
import { formatVpsName } from "../utils";
import { usePanelDisplaySettings } from "../panelDisplay";
import {
  baseSubpage,
  listShown,
  opensList,
  pageForRoute,
  parseRouteHash,
  resolveRoute,
  routeForPage,
  routeHash,
  sameRoute,
  sectionForPage,
  sharesFilters,
  shownPage,
  type ConsolePage,
  type ConsoleRoute,
} from "./routes";

type RouteExtra = { item?: string | null; tab?: string | null };

type GoOptions = {
  /** Leaves without asking, e.g. right after the draft was saved. */
  force?: boolean;
  /** Shows everything in the list that opens. Back narrows it again. */
  fresh?: boolean;
  replace?: boolean;
};

export type ConsoleNavigation = {
  /** Opens a page exactly as named. Accepts current and former page ids. */
  go: (
    view: ActiveView,
    subpage?: string,
    extra?: RouteExtra & GoOptions,
  ) => void;
  /** The link to a page, for href attributes. */
  href: (view: ActiveView, subpage?: string, extra?: RouteExtra) => string;
  jobHref: (jobId: string) => string;
  /**
   * Closes an object or a form, back to where it was opened and as that was
   * left. Where nobody knows that, e.g. after a reload, it shows what is named.
   * It does not ask about unsaved work; the form has done that.
   */
  leave: (view: ActiveView, subpage?: string, extra?: RouteExtra) => void;
  /**
   * The way back from one object to its list: in the form, and narrowed as,
   * somebody last saw it.
   */
  listHref: (view: ActiveView, subpage?: string) => string;
  openJob: (jobId: string) => void;
  /**
   * Opens a page by its entry in a menu, which says nothing about filters. A
   * list of the area that is open comes as it was left. On that list itself the
   * same entry shows everything.
   */
  openPage: (page: ConsolePage) => void;
  openServer: (clientId: string, tab?: string | null) => void;
  route: ConsoleRoute;
  serverHref: (clientId: string, tab?: string | null) => string;
  /** Switches the tab inside the current page and keeps everything else. */
  setTab: (
    tab: string | null,
    options?: Pick<GoOptions, "fresh" | "replace">,
  ) => void;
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
 * with `stays`. Call the result once somebody has given the work up, so that
 * they are not asked twice.
 */
export function useUnsavedGuard(
  unsaved: boolean,
  message: string,
  stays?: (next: ConsoleRoute) => boolean,
): () => void {
  const staysRef = useRef(stays);
  staysRef.current = stays;
  const held = useRef<UnsavedWork | null>(null);
  useEffect(() => {
    if (!unsaved) return undefined;
    const work: UnsavedWork = {
      message,
      stays: (next) => staysRef.current?.(next) ?? false,
    };
    held.current = work;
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
  return useCallback(() => {
    if (held.current) unsavedWork.delete(held.current);
  }, []);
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
 * Only pages that show the same things in another form hand them on.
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
  /** The step back that follows was asked for by a form that closes. */
  const leaving = useRef(false);
  const { asLeft, lastForm } = useListsAsLeft(route);

  /** Asks about what would be lost. Once that is given up, it leaves. */
  const ask = useCallback(
    (next: ConsoleRoute, lost: string[], leave: () => void) =>
      setPendingLeave({
        cancel: () => setPendingLeave(null),
        confirm: () => {
          setPendingLeave(null);
          unsavedWork.clear();
          leave();
        },
        message: lost.join(" "),
        next,
      }),
    [],
  );
  const show = useCallback(
    (next: ConsoleRoute, options: GoOptions = {}) => {
      const keeps = sharesParameters(routeRef.current, next);
      const same = sameRoute(routeRef.current, next);
      const lost = same || options.force ? [] : lostWork(next);
      if (lost.length > 0) {
        ask(next, lost, () => show(next, { ...options, force: true }));
        return;
      }
      const hash = routeHash(next);
      const moves = window.location.hash !== hash;
      const fresh =
        options.fresh === true &&
        opensList(next) &&
        // A list that shows everything already needs no step more.
        (moves || window.location.search !== "" || pageNarrowed());
      if (moves || fresh) {
        const url = currentUrl(hash, keeps && !fresh);
        if (options.replace) replaceHistoryEntry(url, { fresh });
        else {
          pushHistoryEntry(url, { fresh });
          keepInStep(OPENED, true);
        }
      }
      if (!same) setRoute(next);
    },
    [ask],
  );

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
      const closes = leaving.current;
      leaving.current = false;
      if (parsePublicShareRouteHash(window.location.hash)) return;
      const next =
        parseRouteHash(window.location.hash) ?? resolveRoute("Home");
      const same = sameRoute(routeRef.current, next);
      const lost = same || closes ? [] : lostWork(next);
      if (lost.length > 0) {
        // Back was pressed: stay here until the person has decided.
        stayOnStep();
        const here = ensureHistoryEntryId();
        ask(next, lost, () => {
          // A form that was saved meanwhile may have moved on by itself.
          if (ensureHistoryEntryId() === here) window.history.back();
          else show(next, { force: true });
        });
        return;
      }
      const hash = routeHash(next);
      // The browser leaves the parameters as they are when a plain link names
      // another page.
      const keeps =
        !isPlainStep() || sharesParameters(routeRef.current, next);
      if (window.location.hash !== hash || !keeps) {
        replaceHistoryEntry(currentUrl(hash, keeps));
      }
      if (!same) setRoute(next);
    };
    window.addEventListener("hashchange", follow);
    const stopFollowing = onReturn(follow);
    return () => {
      window.removeEventListener("hashchange", follow);
      stopFollowing();
    };
  }, [ask, show]);

  const navigation = useMemo<ConsoleNavigation>(() => {
    const href: ConsoleNavigation["href"] = (view, subpage, extra) =>
      routeHash(resolveRoute(view, subpage, extra));
    const go: ConsoleNavigation["go"] = (view, subpage, extra) =>
      show(resolveRoute(view, subpage, extra), extra);
    return {
      go,
      href,
      jobHref: (jobId) => href("Jobs", "history", { item: jobId }),
      leave: (view, subpage, extra) => {
        // The browser takes the step a moment later. A double click is one.
        if (leaving.current) return;
        if (keptInStep(OPENED)) {
          leaving.current = true;
          window.history.back();
        } else {
          const next = resolveRoute(view, subpage, extra);
          show(next, { force: true, replace: true });
        }
      },
      listHref: (view, subpage) =>
        routeHash(lastForm(resolveRoute(view, subpage))),
      openJob: (jobId) => go("Jobs", "history", { item: jobId }),
      openPage: (page) => {
        const { fresh, next } = asLeft(page);
        show(next, { fresh });
      },
      openServer: (clientId, tab) =>
        go("Fleet", "instance_detail", { item: clientId, tab }),
      route,
      serverHref: (clientId, tab) =>
        href("Fleet", "instance_detail", { item: clientId, tab }),
      setTab: (tab, options) => {
        const { item, subpage, view } = routeRef.current;
        // The subpage may name the open tab too; no tab means the first one.
        show(resolveRoute(view, baseSubpage(subpage), { item, tab }), options);
      },
    };
  }, [asLeft, lastForm, route, show]);

  return { navigation, pendingLeave };
}

/**
 * Remembers how the lists of an area were narrowed. Whoever comes back to one
 * through a menu finds it as they left it. On the list itself the same entry
 * shows everything.
 */
function useListsAsLeft(route: ConsoleRoute) {
  const lists = useRef(new Map<string, ConsoleRoute>());
  const last = useRef<ConsoleRoute | null>(null);
  useEffect(() => forgetWithAccount(() => lists.current.clear()), []);
  if (last.current !== route) {
    const page = pageForRoute(route);
    const before = last.current && pageForRoute(last.current);
    if (before && sectionForPage(before) !== sectionForPage(page)) {
      lists.current.clear();
    }
    last.current = route;
    const list = listShown(route);
    if (list) {
      lists.current.set(list.id, route);
      lists.current.set(formsOf(list), route);
    }
  }
  const asLeft = useCallback((page: ConsolePage) => {
    const open = last.current;
    const fresh = open !== null && opensList(open) && shownPage(open) === page;
    const left = fresh ? undefined : lists.current.get(page.id);
    return { fresh, next: left ?? routeForPage(page) };
  }, []);
  const lastForm = useCallback((next: ConsoleRoute): ConsoleRoute => {
    const list = listShown(next);
    return (list && lists.current.get(formsOf(list))) || next;
  }, []);
  return { asLeft, lastForm };
}

/** Marks a step that a button or link led to, from the step before it. */
const OPENED = "opened";

/** Pages that show the same things in another form, such as List and Cards. */
function formsOf(page: ConsolePage): string {
  return `forms of ${page.filters ?? page.id}`;
}

/** Whether both show the same page, which reads the same parameters. */
function sharesParameters(from: ConsoleRoute, to: ConsoleRoute): boolean {
  const page = pageForRoute(to);
  return (
    sharesFilters(page, pageForRoute(from)) &&
    to.item === from.item &&
    // Each tab of a server is a page of its own, with its own parameters.
    (page.id !== "server" || to.tab === from.tab)
  );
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

/**
 * An in-app link. Middle click, Ctrl and "open in new tab" all work. It shows
 * exactly what it names, so a list comes with everything in it.
 */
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
          followInApp(event, () =>
            go(view, subpage, { fresh: true, item, tab }),
          );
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
    | "children"
    | "icon"
    | "iconOnPhone"
    | "iconRight"
    | "size"
    | "variant"
    | "wide"
  > & { subpage?: string; view: ActiveView }) {
  const { go, href } = useNavigation();
  return (
    <LinkButton
      {...look}
      href={href(view, subpage, { item, tab })}
      onClick={(event) =>
        followInApp(event, () => go(view, subpage, { fresh: true, item, tab }))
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
