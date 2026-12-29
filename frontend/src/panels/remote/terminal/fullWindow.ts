import { useEffect, type RefObject } from "react";

/**
 * While an element covers the window, nothing behind it can be reached, by
 * mouse, keyboard or screen reader. Dialogs and messages stay usable, because
 * they stand outside of the page.
 */
export function useFullWindow(
  element: RefObject<HTMLElement | null>,
  active: boolean,
): void {
  useEffect(() => {
    if (!active || !element.current) return undefined;
    const covered: HTMLElement[] = [];
    for (
      let node: HTMLElement = element.current;
      node.parentElement && node !== document.body;
      node = node.parentElement
    ) {
      for (const sibling of node.parentElement.children) {
        if (
          sibling instanceof HTMLElement &&
          sibling !== node &&
          !sibling.inert &&
          !sibling.matches(".toaster, [data-overlay-part], script")
        ) {
          sibling.inert = true;
          covered.push(sibling);
        }
      }
    }
    return () => {
      for (const sibling of covered) sibling.inert = false;
    };
  }, [active, element]);
}
