import {
  ChevronDown,
  History,
  Maximize2,
  Minimize2,
  Plus,
  X,
} from "lucide-react";
import { useRef, type KeyboardEvent } from "react";
import { Button, ButtonGroup, IconButton } from "../../../ui/controls";
import { Dot } from "../../../ui/display";
import {
  optionsSummary,
  optionsText,
  type TerminalOptions,
} from "./launchOptions";
import { isOpenTerminal } from "./sessionModel";
import type { TerminalTab } from "./terminalTabs";

export const TERMINAL_PANEL_ID = "terminal-screen";

/** The terminals of this server, and the buttons that open another one. */
export function TerminalTabStrip({
  active,
  blocked,
  fullWindow,
  onChooseOptions,
  onClose,
  onEnter,
  onFullWindow,
  onOpen,
  onPast,
  onSelect,
  options,
  past,
  pastCount,
  readOnlyCount,
  tabs,
}: {
  active: string | null;
  /** Why no terminal can be opened here, or null. */
  blocked: string | null;
  fullWindow: boolean;
  onChooseOptions: () => void;
  onClose: (tab: TerminalTab) => void;
  /** Moves the keyboard into the terminal itself. */
  onEnter: () => void;
  onFullWindow: () => void;
  /** Null while the page itself asks how to open one. */
  onOpen: (() => void) | null;
  onPast: () => void;
  onSelect: (key: string, enter: boolean) => void;
  options: TerminalOptions;
  past: boolean;
  /** How many there are to read, or null while that is not known. */
  pastCount: number | null;
  readOnlyCount: number;
  tabs: readonly TerminalTab[];
}) {
  const strip = useRef<HTMLDivElement>(null);

  function handleKey(event: KeyboardEvent, tab: TerminalTab, index: number) {
    const to = {
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      End: tabs.length - 1,
      Home: 0,
    }[event.key];
    if (to !== undefined) {
      const next = tabs[(to + tabs.length) % tabs.length];
      event.preventDefault();
      onSelect(next.key, false);
      strip.current
        ?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(next.key)}"]`)
        ?.focus();
    } else if (event.key === "Enter" || event.key === "ArrowDown") {
      event.preventDefault();
      if (tab.key === active && !past) onEnter();
      else onSelect(tab.key, true);
    } else if (event.key === "Delete") {
      event.preventDefault();
      onClose(tab);
    }
  }

  return (
    <div className="remTerminalStrip">
      {tabs.length > 0 && (
        <div className="remTerminalTabs" ref={strip}>
          <div aria-label="Terminals" role="tablist">
            {tabs.map((tab, index) => {
              const selected = tab.key === active && !past;
              const look = tabLook(tab);
              return (
                <div
                  className="remTerminalTab"
                  style={{ gridColumn: 2 * index + 1 }}
                  data-selected={selected || undefined}
                  key={tab.key}
                  role="presentation"
                >
                  <button
                    aria-controls={TERMINAL_PANEL_ID}
                    aria-keyshortcuts="Delete"
                    aria-selected={selected}
                    data-tab={tab.key}
                    onAuxClick={(event) => {
                      if (event.button === 1) onClose(tab);
                    }}
                    onClick={() => onSelect(tab.key, true)}
                    onKeyDown={(event) => handleKey(event, tab, index)}
                    role="tab"
                    tabIndex={
                      selected || (index === 0 && (past || active === null))
                        ? 0
                        : -1
                    }
                    title={tab.title}
                    type="button"
                  >
                    <Dot pulse={look.active} tone={look.tone} />
                    <span>{tab.title}</span>
                    <span className="srOnly">, {look.label}</span>
                  </button>
                </div>
              );
            })}
          </div>
          {/* Visually pair each close action with its tab while keeping
            independent actions outside the tab list. */}
          {tabs.map((tab, index) => (
            <IconButton
              key={tab.key}
              style={{ gridColumn: 2 * index + 2 }}
              icon={X}
              label={`Close ${tab.title}`}
              onClick={() => onClose(tab)}
              size="sm"
              // The tab itself closes with Delete.
              tabIndex={-1}
            />
          ))}
        </div>
      )}
      {onOpen && (
        <ButtonGroup label="New terminal">
          <Button
            disabledReason={blocked}
            icon={Plus}
            onClick={onOpen}
            size="sm"
            tooltip={optionsSummary(options)}
          >
            New terminal
          </Button>
          <Button
            aria-label={`New terminal with other options: ${optionsText(options)}`}
            className="remLaunchOptions"
            disabledReason={blocked}
            iconOnPhone
            iconRight={ChevronDown}
            onClick={onChooseOptions}
            size="sm"
          >
            {optionsText(options)}
          </Button>
        </ButtonGroup>
      )}
      <span className="remSpace" />
      <Button
        icon={History}
        onClick={onPast}
        pressed={past}
        size="sm"
        variant="quiet"
      >
        {readOnlyCount ? "Open and past terminals" : "Past terminals"}{" "}
        {pastCount !== null && (
          <span className="muted num">{pastCount.toLocaleString("en-US")}</span>
        )}
      </Button>
      <IconButton
        icon={fullWindow ? Minimize2 : Maximize2}
        label={fullWindow ? "Leave full window" : "Full window"}
        onClick={onFullWindow}
        size="sm"
      />
    </div>
  );
}

function tabLook({ record, shell }: TerminalTab) {
  if (shell?.failure) return { label: "not opened", tone: "bad" as const };
  if (!record) return { active: true, label: "opening", tone: "info" as const };
  if (shell?.recording) return { label: "read-only", tone: "off" as const };
  if (!isOpenTerminal(record)) return { label: "ended", tone: "off" as const };
  return shell
    ? { label: "connected", tone: "ok" as const }
    : { label: "not connected", tone: "off" as const };
}
