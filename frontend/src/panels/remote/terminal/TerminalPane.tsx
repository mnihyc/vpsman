import { ArrowDown, ArrowUp, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { retryTransientModuleLoad } from "../../../lazyImport";
import { Button, IconButton, TextInput } from "../../../ui/controls";
import { Empty } from "../../../ui/display";
import { useRemoteBackground } from "../background";
import type { TerminalLook } from "./terminalLook";
import type { TerminalView } from "./terminalView";

/**
 * Where the screen of one terminal is shown. The screen itself belongs to the
 * terminal and moves in and out of here.
 */
export function TerminalPane({
  look,
  onCopied,
  onFind,
  onLeave,
  onView,
  shellKey,
}: {
  look: TerminalLook;
  onCopied: () => void;
  onFind: () => void;
  /** Ctrl+Shift+Up: Tab and Esc belong to the shell. */
  onLeave: () => void;
  onView: (view: TerminalView | null) => void;
  shellKey: string;
}) {
  const { shells } = useRemoteBackground();
  const place = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<TerminalView | null>(null);
  const latest = useRef({ look, onCopied, onFind, onLeave, onView });
  latest.current = { look, onCopied, onFind, onLeave, onView };

  useEffect(() => {
    let left = false;
    let hide: (() => void) | null = null;
    setFailed(false);
    // The terminal is the largest part of the console; load it when needed.
    retryTransientModuleLoad(() => import("./terminalView")).then(
      ({ TerminalView: Screen }) => {
        if (left || !place.current) return;
        const next = shells.view(
          shellKey,
          (source) => new Screen(source, latest.current.look),
        );
        if (!next) return;
        hide = next.show(place.current, {
          onCopied: () => latest.current.onCopied(),
          onFind: () => latest.current.onFind(),
          onLeave: () => latest.current.onLeave(),
          onTitle: (title) => shells.setTitle(shellKey, title),
        });
        setView(next);
        latest.current.onView(next);
      },
      () => {
        if (!left) setFailed(true);
      },
    );
    return () => {
      left = true;
      hide?.();
      setView(null);
      latest.current.onView(null);
    };
  }, [attempt, shellKey, shells]);

  useEffect(() => view?.applyLook(look), [look, view]);

  return (
    <div className="remTerminalPlace" ref={place}>
      {failed && (
        <Empty
          actions={
            <Button onClick={() => setAttempt((count) => count + 1)}>
              Try again
            </Button>
          }
          title="The terminal could not be loaded"
        >
          The shell keeps running on the server.
        </Empty>
      )}
    </div>
  );
}

/** Finds text in the output, the latest match first. */
export function TerminalFind({
  onClose,
  view,
}: {
  onClose: () => void;
  view: TerminalView;
}) {
  const [text, setText] = useState("");
  const [missing, setMissing] = useState(false);
  const find = (wanted: string, backwards: boolean, incremental = false) =>
    setMissing(wanted !== "" && !view.find(wanted, backwards, incremental));
  return (
    <form
      className="remTerminalFind"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        } else if (event.key === "Enter") {
          event.preventDefault();
          find(text, !event.shiftKey);
        }
      }}
      onSubmit={(event) => event.preventDefault()}
      role="search"
    >
      <TextInput
        aria-label="Find in the output"
        autoFocus
        icon={Search}
        onChange={(event) => {
          setText(event.target.value);
          find(event.target.value, true, true);
        }}
        type="search"
        value={text}
      />
      <span aria-live="polite" className="muted">
        {missing && "Not found"}
      </span>
      <IconButton
        icon={ArrowUp}
        label="Find above"
        onClick={() => find(text, true)}
        size="sm"
      />
      <IconButton
        icon={ArrowDown}
        label="Find below"
        onClick={() => find(text, false)}
        size="sm"
      />
      <IconButton icon={X} label="Close" onClick={onClose} size="sm" />
    </form>
  );
}

const KEYS = [
  { key: "Escape", label: "Esc" },
  { key: "Tab", label: "Tab" },
  { key: "ArrowUp", label: "↑", name: "Up" },
  { key: "ArrowDown", label: "↓", name: "Down" },
  { key: "ArrowLeft", label: "←", name: "Left" },
  { key: "ArrowRight", label: "→", name: "Right" },
  { key: "|", label: "|", name: "Pipe" },
  { key: "/", label: "/", name: "Slash" },
  { key: "-", label: "-", name: "Dash" },
  { key: "~", label: "~", name: "Tilde" },
] as const;

/** Keys that the keyboard of a phone does not have. */
export function TerminalKeys({ view }: { view: TerminalView }) {
  const [control, setControl] = useState(false);
  // A button that takes the focus would close the keyboard.
  const keepFocus = (event: { preventDefault: () => void }) =>
    event.preventDefault();
  return (
    <div aria-label="Terminal keys" className="remTerminalKeys" role="toolbar">
      <button
        aria-pressed={control}
        onClick={() => {
          view.holdControl(control ? null : () => setControl(false));
          setControl(!control);
        }}
        onPointerDown={keepFocus}
        type="button"
      >
        Ctrl
      </button>
      {KEYS.map(({ key, label, ...rest }) => (
        <button
          aria-label={"name" in rest ? rest.name : undefined}
          key={key}
          onClick={() => view.press(key)}
          onPointerDown={keepFocus}
          type="button"
        >
          {label}
        </button>
      ))}
    </div>
  );
}
