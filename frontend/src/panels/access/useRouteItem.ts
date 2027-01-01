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
  const { go, href, leave, route } = useNavigation();
  return {
    close: () => leave(view, subpage, { tab }),
    href: (id: string) => href(view, subpage, { item: id, tab }),
    id: route.item,
    open: (id: string) => go(view, subpage, { item: id, tab }),
  };
}
