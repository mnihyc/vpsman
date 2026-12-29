import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { clampTerminalSize, type TerminalSize } from "./launchOptions";
import { isOpenTerminal } from "./sessionModel";
import { TERMINAL_FONT, type TerminalLook } from "./terminalLook";
import type { TerminalOutput, TerminalSource } from "./terminalStream";

/**
 * The screen of one shell. It belongs to the shell and not to a page: the
 * element moves into whatever place shows it, and keeps receiving output
 * while no place does.
 */

type ViewCallbacks = {
  onCopied: () => void;
  onFind: () => void;
  onLeave: () => void;
  onTitle: (title: string) => void;
};

const RESIZE_DELAY_MS = 120;
/**
 * A server keeps at most 1 MiB of output, which is 50,000 lines of 20
 * characters. Memory is only used for lines that exist.
 */
const SCROLLBACK_LINES = 50_000;
const ARROWS: Record<string, string> = {
  ArrowDown: "B",
  ArrowLeft: "D",
  ArrowRight: "C",
  ArrowUp: "A",
};
const NAMED_KEYS: Record<string, string> = { Escape: "\u001b", Tab: "\t" };

export class TerminalView {
  readonly element = document.createElement("div");

  private readonly terminal: Terminal;
  private readonly fit = new FitAddon();
  private readonly search = new SearchAddon();
  private readonly cleanups: Array<() => void> = [];
  private readonly observer = new ResizeObserver(() => this.fitToPlace());
  private readonly writes: TerminalOutput[] = [];
  private callbacks: ViewCallbacks | null = null;
  private copyOnSelect = false;
  private disposed = false;
  /** Old output is being drawn; what it asks for must not be answered. */
  private replaying = false;
  private readonly settled: Array<() => void> = [];
  /** The next letter from a touch keyboard is meant with Ctrl. */
  private useControl: (() => void) | null = null;
  private resizeTimer: number | null = null;
  private typing = false;
  private writing = false;

  constructor(
    private readonly source: TerminalSource,
    look: TerminalLook,
  ) {
    this.element.className = "remTerminalScreen";
    this.terminal = new Terminal({
      convertEol: true,
      cursorBlink: false,
      disableStdin: true,
      fontFamily: TERMINAL_FONT,
      fontSize: look.fontSize,
      scrollback: SCROLLBACK_LINES,
    });
    this.terminal.loadAddon(this.fit);
    this.terminal.loadAddon(this.search);
    this.applyLook(look);

    this.terminal.attachCustomKeyEventHandler((event) => this.handleKey(event));
    this.terminal.onData((data) => {
      if (this.typing && !this.replaying) {
        this.source.sendInput(this.withControl(data));
      }
    });
    this.terminal.onTitleChange((title) => this.callbacks?.onTitle(title));
    this.terminal.onSelectionChange(() => {
      if (this.copyOnSelect && this.terminal.hasSelection()) {
        void navigator.clipboard
          ?.writeText(this.terminal.getSelection())
          .catch(() => undefined);
      }
    });
    this.terminal.onResize((size) => this.sendSizeSoon(size));
    this.cleanups.push(
      source.follow((part) => {
        this.writes.push(part);
        this.draw();
      }),
      source.subscribe(() => this.followConnection()),
    );
    this.followConnection();
  }

  /* Place ----------------------------------------------------------------- */

  /** Shows the screen in this element until the returned function is called. */
  show(place: HTMLElement, callbacks: ViewCallbacks): () => void {
    this.callbacks = callbacks;
    place.appendChild(this.element);
    if (!this.terminal.element) this.terminal.open(this.element);
    this.observer.observe(this.element);
    // xterm keeps the keyboard until something else is focused; a click on
    // plain text would leave keys going to a shell nobody is looking at.
    const leave = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !this.element.contains(event.target) &&
        this.element.contains(document.activeElement)
      ) {
        this.terminal.blur();
      }
    };
    document.addEventListener("pointerdown", leave, true);
    this.fitToPlace();
    this.terminal.refresh(0, this.terminal.rows - 1);
    return () => {
      document.removeEventListener("pointerdown", leave, true);
      this.observer.disconnect();
      if (this.element.parentElement === place) this.element.remove();
      this.callbacks = null;
    };
  }

  private fitToPlace(): void {
    // A hidden screen has no size; fitting it would shrink the shell.
    if (this.disposed || !this.element.isConnected) return;
    if (this.element.clientWidth === 0 || this.element.clientHeight === 0) {
      return;
    }
    const proposed = this.fit.proposeDimensions();
    if (!proposed) return;
    const { cols, rows } = clampTerminalSize(proposed);
    if (cols !== this.terminal.cols || rows !== this.terminal.rows) {
      this.terminal.resize(cols, rows);
    }
  }

  private sendSizeSoon(size: TerminalSize): void {
    if (this.resizeTimer !== null) window.clearTimeout(this.resizeTimer);
    this.resizeTimer = window.setTimeout(() => {
      this.resizeTimer = null;
      if (this.typing) this.source.resize(size.cols, size.rows);
    }, RESIZE_DELAY_MS);
  }

  /* Output ------------------------------------------------------------------ */

  /**
   * Draws one part after the other. Drawing is asynchronous, so answers stay
   * off until the last old part is done, and are on again for new output.
   */
  private draw(): void {
    if (this.disposed || this.writing) return;
    const part = this.writes.shift();
    this.replaying = part?.historical ?? false;
    this.applyTyping();
    if (!part) {
      this.settled.splice(0).forEach((resolve) => resolve());
      return;
    }
    this.writing = true;
    this.terminal.write(part.text, () => {
      this.writing = false;
      this.draw();
    });
  }

  private followConnection(): void {
    const { connection, record } = this.source.getSnapshot();
    const typing = connection === "ready" && isOpenTerminal(record);
    if (typing === this.typing) return;
    this.typing = typing;
    this.applyTyping();
    if (typing) {
      this.fitToPlace();
      // The size may have been settled while nobody could be told about it.
      if (this.element.isConnected) {
        this.source.resize(this.terminal.cols, this.terminal.rows);
      }
    }
  }

  private applyTyping(): void {
    const enabled = this.typing && !this.replaying;
    this.terminal.options.disableStdin = !enabled;
    this.terminal.options.cursorBlink = enabled;
  }

  /* Keys ---------------------------------------------------------------------- */

  /**
   * Everything goes to the shell except a few Ctrl+Shift combinations. One of
   * them leaves the terminal, because Tab and Esc belong to the shell too.
   */
  private handleKey(event: KeyboardEvent): boolean {
    if (!event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey) {
      return true;
    }
    const action = {
      ArrowUp: () => this.callbacks?.onLeave(),
      KeyC: () => this.copySelection(),
      KeyF: () => this.callbacks?.onFind(),
    }[event.code];
    // Ctrl+Shift+V pastes by itself, through the browser.
    if (!action) return event.code !== "KeyV";
    event.preventDefault();
    if (event.type === "keydown") action();
    return false;
  }

  private copySelection(): void {
    if (!this.terminal.hasSelection()) return;
    void navigator.clipboard
      ?.writeText(this.terminal.getSelection())
      .then(() => this.callbacks?.onCopied())
      .catch(() => undefined);
  }

  /** Sends one key of the row for phones, named like a keyboard event. */
  press(key: string): void {
    const arrow = ARROWS[key];
    this.terminal.input(
      arrow
        ? `\u001b${this.terminal.modes.applicationCursorKeysMode ? "O" : "["}${arrow}`
        : (NAMED_KEYS[key] ?? key),
    );
    this.terminal.focus();
  }

  /** Sends the next letter together with Ctrl, then calls back. */
  holdControl(onUsed: (() => void) | null): void {
    this.useControl = onUsed;
    if (onUsed) this.terminal.focus();
  }

  private withControl(data: string): string {
    if (!this.useControl) return data;
    const used = this.useControl;
    this.useControl = null;
    used();
    const code = data.toUpperCase().charCodeAt(0);
    return data.length === 1 && code >= 64 && code < 96
      ? String.fromCharCode(code - 64)
      : data;
  }

  focus(): void {
    this.terminal.focus();
  }

  /* Text -------------------------------------------------------------------------- */

  selection(): string {
    return this.terminal.getSelection();
  }

  /** Everything the shell has printed, as plain lines without colors. */
  async text(): Promise<string> {
    if (this.writing || this.writes.length > 0) {
      await new Promise<void>((resolve) => this.settled.push(resolve));
    }
    const buffer = this.terminal.buffer.normal;
    const lines: string[] = [];
    for (let index = 0; index < buffer.length; index += 1) {
      const line = buffer.getLine(index);
      const cut = buffer.getLine(index + 1)?.isWrapped ?? false;
      const text = line?.translateToString(!cut) ?? "";
      if (line?.isWrapped && lines.length > 0) {
        lines[lines.length - 1] += text;
      } else {
        lines.push(text);
      }
    }
    while (lines.length > 0 && !lines[lines.length - 1].trim()) lines.pop();
    return lines.length > 0 ? `${lines.join("\n")}\n` : "";
  }

  /* Find and look --------------------------------------------------------------- */

  find(text: string, backwards: boolean, incremental = false): boolean {
    if (!text) {
      this.terminal.clearSelection();
      return false;
    }
    return backwards
      ? this.search.findPrevious(text)
      : this.search.findNext(text, { incremental });
  }

  applyLook(look: TerminalLook): void {
    this.copyOnSelect = look.copyOnSelect;
    this.terminal.options.theme = {
      background: look.background,
      cursor: look.foreground,
      cursorAccent: look.background,
      foreground: look.foreground,
    };
    if (this.terminal.options.fontSize !== look.fontSize) {
      this.terminal.options.fontSize = look.fontSize;
      this.fitToPlace();
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.resizeTimer !== null) window.clearTimeout(this.resizeTimer);
    this.cleanups.forEach((cleanup) => cleanup());
    this.observer.disconnect();
    this.terminal.dispose();
    this.element.remove();
  }
}
