/**
 * Closing a dialog must put the keyboard back where it was, even when the
 * control that opened it was a menu item that no longer exists. We remember
 * the last few focused controls and return to the first one still usable.
 */

const TRAIL_LENGTH = 12;
const trail: HTMLElement[] = [];

function remember(element: HTMLElement) {
  const known = trail.indexOf(element);
  if (known >= 0) trail.splice(known, 1);
  trail.unshift(element);
  trail.length = Math.min(trail.length, TRAIL_LENGTH);
}

// Hardware keyboards also open forms on touch screens. A tap should keep
// the on-screen keyboard closed until a field is selected. An Enter key on
// the same button should put the cursor straight in the first field.
let lastInput: "touch" | "keyboard" | "mouse" | undefined;

export function focusTextOnOpen(): boolean {
  return lastInput === undefined
    ? !window.matchMedia("(pointer: coarse)").matches
    : lastInput !== "touch";
}

if (typeof document !== "undefined") {
  document.addEventListener(
    "keydown",
    (event) => {
      if (!["Shift", "Alt", "Meta", "Control"].includes(event.key))
        lastInput = "keyboard";
    },
    true,
  );
  document.addEventListener(
    "focusin",
    ({ target }) => {
      if (target instanceof HTMLElement && target !== document.body) {
        remember(target);
      }
    },
    true,
  );
  // A menu button opened with the mouse leaves the focus to its menu, and
  // Safari gives no button the focus on a click.
  document.addEventListener(
    "pointerdown",
    ({ target, pointerType }) => {
      lastInput = pointerType === "mouse" ? "mouse" : "touch";
      const pressed =
        target instanceof Element &&
        target.closest<HTMLElement>("button, a[href]");
      if (pressed) remember(pressed);
    },
    true,
  );
}

export function captureFocusTrail(): HTMLElement[] {
  return [...trail];
}

/** The focus is being put back right now, which nobody did by themselves. */
let returning = false;

export const focusReturns = (): boolean => returning;

function focusAgain(element: HTMLElement | null) {
  returning = true;
  element?.focus({ preventScroll: true });
  returning = false;
}

export function returnFocus(candidates: HTMLElement[]): void {
  for (const element of candidates) {
    if (
      !element.isConnected ||
      element.getClientRects().length === 0 ||
      // Inside a menu or dialog that is closing. A table row says "closed" as
      // well, for its right-click menu, and its buttons are fine.
      element.closest(
        "[role=menu][data-state=closed], [role=dialog][data-state=closed]",
      )
    ) {
      continue;
    }
    focusAgain(element);
    if (document.activeElement === element) return;
  }
  focusAgain(document.getElementById("console-main-content"));
}
