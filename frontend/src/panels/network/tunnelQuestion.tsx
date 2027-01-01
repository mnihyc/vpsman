import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  type MutableRefObject,
  type ReactNode,
} from "react";
import { useNavigation } from "../../console/navigation";
import { useHistoryEntryState } from "../../historyEntryState";
import { useListMemory } from "../../listMemory";
import type { TunnelFilter } from "./useTunnelRows";

/**
 * What the list and the map of tunnels are narrowed to. Both show the same
 * tunnels, so whoever looks at the problems in one of them finds the problems
 * in the other as well, and the same words in the search.
 */

type TunnelFilterChoice = {
  /** What an empty list says. */
  empty: string;
  id: TunnelFilter;
  label: string;
  /** Its name in the address, so that a link can open it. */
  tab: string | null;
};

export const LIST_FILTERS: readonly TunnelFilterChoice[] = [
  { empty: "No tunnels yet", id: "all", label: "All", tab: null },
  {
    empty: "No tunnel has a problem",
    id: "problems",
    label: "Problems",
    tab: "problems",
  },
  {
    empty: "Every tunnel that is on has been confirmed",
    id: "unconfirmed",
    label: "Not confirmed",
    tab: "unconfirmed",
  },
  {
    empty: "No tunnel is known to be healthy",
    id: "healthy",
    label: "Healthy",
    tab: "healthy",
  },
  {
    empty: "No routing cost waits for you",
    id: "cost",
    label: "New cost",
    tab: "routing",
  },
  { empty: "No tunnel is off", id: "off", label: "Off", tab: "off" },
];

/** The map only has tunnels that are on. */
export const MAP_FILTERS = LIST_FILTERS.filter(({ id }) => id !== "off");

const LastFilter = createContext<MutableRefObject<TunnelFilter>>({
  current: "all",
});

/** Wrap the pages of the area in it. */
export function TunnelQuestion({ children }: { children: ReactNode }) {
  const last = useRef<TunnelFilter>("all");
  return <LastFilter.Provider value={last}>{children}</LastFilter.Provider>;
}

export function useTunnelQuestion(choices: readonly TunnelFilterChoice[]) {
  const { route, setTab } = useNavigation();
  const last = useContext(LastFilter);
  const [search, setSearch] = useListMemory("tunnels:search", "");
  /**
   * Back shows a step as it was; only a new one takes over the filter, unless
   * it shows all.
   */
  const [seen, setSeen] = useHistoryEntryState<boolean>(
    "tunnels:seen",
    (shown = false, fresh = false) => shown || fresh,
  );
  const filter =
    choices.find((candidate) => candidate.tab === route.tab) ?? choices[0];
  const choose = (id: TunnelFilter) =>
    setTab(choices.find((candidate) => candidate.id === id)?.tab ?? null);

  useLayoutEffect(() => {
    if (!seen) {
      setSeen(true);
      if (filter.id === "all" && last.current !== "all") {
        const kept = choices.find(({ id }) => id === last.current);
        // What has no counterpart here waits for the way back.
        if (kept) setTab(kept.tab, { replace: true });
        return;
      }
    }
    last.current = filter.id;
    // Once for every filter that is shown, whatever else changes.
  }, [filter.id]);

  return {
    choose,
    filter,
    search,
    setSearch,
    /** Everything again: no search and no filter. */
    showAll: () => setTab(null, { fresh: true }),
  };
}
