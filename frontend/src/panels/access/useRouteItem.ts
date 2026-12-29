import { useRef } from "react";
import { useNavigation } from "../../console/navigation";
import type { ActiveView } from "../../types";

/**
 * Opens one object of a list through the address, so that it can be linked
 * to and Back closes it again. The list behind it stays on its `tab`.
 */
export function useRouteItem(
  view: ActiveView,
  subpage: string,
  tab: string | null,
) {
  const { go, href, route } = useNavigation();
  const openedHereRef = useRef(false);
  return {
    close() {
      if (openedHereRef.current) {
        openedHereRef.current = false;
        window.history.back();
      } else {
        go(view, subpage, { force: true, replace: true, tab });
      }
    },
    href: (id: string) => href(view, subpage, { item: id, tab }),
    id: route.item,
    open(id: string) {
      openedHereRef.current = true;
      go(view, subpage, { item: id, tab });
    },
  };
}
