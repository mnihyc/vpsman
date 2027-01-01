import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
} from "react";
import { useHistoryEntryState } from "../historyEntryState";
import { useQueryParams, type QueryPatch } from "./queryState";

/**
 * What a page shows is in its address, and another page starts with a bare
 * one. So the pages of an area remember here what they showed last: whoever
 * comes back goes on where they were, and pages that share a name, such as
 * "range", show the same period. Back shows every step as it was.
 */

const CarriedQueries = createContext<MutableRefObject<
  Map<string, QueryPatch>
> | null>(null);

/** Wrap the pages of the area in it. Leaving the area starts afresh. */
export function CarriedQueryArea({ children }: { children: ReactNode }) {
  const last = useRef(new Map<string, QueryPatch>());
  return (
    <CarriedQueries.Provider value={last}>{children}</CarriedQueries.Provider>
  );
}

/**
 * For a page that keeps the same thing somewhere else than in its address:
 * hands it on to the pages that own these parameters.
 */
export function useCarry(name: string) {
  const last = useContext(CarriedQueries);
  return useMemo(
    () => ({
      carry: (patch: QueryPatch) => {
        last?.current.set(name, patch);
      },
      carried: () => last?.current.has(name) ?? false,
    }),
    [last, name],
  );
}

/** The parameters of a time range, the same on every page. */
export const RANGE_PARAMS = ["window", "start_at", "end_at"] as const;

/**
 * One page with the parameters it owns. Give each page a `key`. It is drawn
 * once the address is complete, so nothing is asked for twice.
 */
export function CarriedQuery({
  children,
  owned,
}: {
  children: ReactNode;
  /** Parameters by the name they are remembered under. A constant. */
  owned: Readonly<Record<string, readonly string[]>>;
}) {
  const last = useContext(CarriedQueries);
  const [params, change] = useQueryParams();
  const [ready, setReady] = useState(false);
  /** Only a new step takes over what was shown last, unless it shows all. */
  const [seen, setSeen] = useHistoryEntryState<boolean>(
    "carried:seen",
    (shown = false, fresh = false) => shown || fresh,
  );
  useLayoutEffect(() => {
    if (!seen) {
      setSeen(true);
      const patch: QueryPatch = {};
      for (const [name, own] of Object.entries(owned)) {
        if (own.every((param) => !params.has(param))) {
          Object.assign(patch, last?.current.get(name));
        }
      }
      change(patch, { replace: true });
    }
    setReady(true);
    // Once for each visit.
  }, []);
  useEffect(() => {
    if (!ready || !last) return;
    for (const [name, own] of Object.entries(owned)) {
      last.current.set(
        name,
        Object.fromEntries(own.map((param) => [param, params.get(param)])),
      );
    }
  }, [last, owned, params, ready]);
  return ready ? children : null;
}
