import { useNavigation } from "../console/navigation";

/**
 * The address of a list whose objects open in a sheet: the list, one object,
 * its form, or the form for a new one. Objects live right under the address of
 * their list, so ".../new" reads as an object called "new".
 */
export function useListRoute(subpage: "ping_targets" | "shared_views") {
  const { go, href, leave, route } = useNavigation();
  const creating =
    route.tab === "new" || (route.item === "new" && route.tab === null);
  const openId = creating || route.item === "new" ? null : route.item;
  return {
    /** Closes the object, back to where it was opened, else to the list. */
    close: () => leave("Observability", subpage),
    /** Closes the form in the same way, else to the object it changes. */
    closeForm: () => leave("Observability", subpage, { item: openId }),
    create: () => go("Observability", subpage, { tab: "new" }),
    creating,
    edit: (id: string) =>
      go("Observability", subpage, { item: id, tab: "edit" }),
    editing: openId !== null && route.tab === "edit",
    href: (id: string) => href("Observability", subpage, { item: id }),
    open: (id: string) => go("Observability", subpage, { item: id }),
    openId,
    /** The list in place of what is gone, or of the form that added to it. */
    showList: () =>
      go("Observability", subpage, { force: true, replace: true }),
  };
}
