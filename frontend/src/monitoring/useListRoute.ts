import { useNavigation } from "../console/navigation";

/**
 * The address of a list whose objects open in a sheet: the list, one object,
 * its form, or the form for a new one. Objects live right under the address of
 * their list, so ".../new" reads as an object called "new".
 */
export function useListRoute(subpage: "ping_targets" | "shared_views") {
  const { go, href, route } = useNavigation();
  const creating =
    route.tab === "new" || (route.item === "new" && route.tab === null);
  const openId = creating || route.item === "new" ? null : route.item;
  return {
    /** Shows the list again. `force` when nothing unsaved can be lost. */
    close: (force = false) => go("Observability", subpage, { force }),
    create: () => go("Observability", subpage, { tab: "new" }),
    creating,
    edit: (id: string) =>
      go("Observability", subpage, { item: id, tab: "edit" }),
    editing: openId !== null && route.tab === "edit",
    href: (id: string) => href("Observability", subpage, { item: id }),
    open: (id: string, force = false) =>
      go("Observability", subpage, { force, item: id }),
    openId,
  };
}
