import { clampTerminalSize, type TerminalSize } from "./launchOptions";

/** Everything about how a terminal looks that is known before xterm loads. */
export type TerminalLook = {
  background: string;
  copyOnSelect: boolean;
  foreground: string;
  fontSize: number;
};

/**
 * Box-drawing characters come from the font, so programs like htop need one
 * that has them. The console's own font does not.
 */
export const TERMINAL_FONT =
  'ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, "Liberation Mono", monospace';

/** xterm keeps this much of its width free for the scrollbar. */
const SCROLLBAR_WIDTH = 14;
const PROBE_LENGTH = 32;

/**
 * How many characters fit into an element, so that a shell starts in the size
 * it is shown in and its first screen is not drawn twice.
 */
export function sizeThatFits(
  place: HTMLElement,
  fontSize: number,
): TerminalSize {
  const probe = document.createElement("span");
  probe.className = "remTerminalProbe";
  probe.style.fontFamily = TERMINAL_FONT;
  probe.style.fontSize = `${fontSize}px`;
  probe.textContent = "W".repeat(PROBE_LENGTH);
  place.appendChild(probe);
  const letter = probe.getBoundingClientRect();
  probe.remove();
  const { paddingBottom, paddingLeft, paddingRight, paddingTop } =
    getComputedStyle(place);
  const width =
    place.clientWidth -
    Number.parseFloat(paddingLeft) -
    Number.parseFloat(paddingRight) -
    SCROLLBAR_WIDTH;
  const height =
    place.clientHeight -
    Number.parseFloat(paddingTop) -
    Number.parseFloat(paddingBottom);
  return clampTerminalSize({
    cols: Math.floor(width / (letter.width / PROBE_LENGTH)),
    // Rows are whole pixels of the screen high.
    rows: Math.floor(
      height /
        (Math.ceil(letter.height * window.devicePixelRatio) /
          window.devicePixelRatio),
    ),
  });
}
