import {
  AArrowDown,
  AArrowUp,
  Check,
  Copy,
  Download,
  Ellipsis,
  RefreshCw,
  Search,
} from "lucide-react";
import { durationText } from "../../../jobLabels";
import {
  Button,
  HelpTip,
  IconButton,
  Menu,
  type MenuItem,
} from "../../../ui/controls";
import { Kbd, Status, type Tone } from "../../../ui/display";
import { FONT_SIZES } from "./launchOptions";
import {
  isOpenTerminal,
  terminalCommandText,
  terminalEndText,
} from "./sessionModel";
import type { Shell } from "./shellHost";
import type { TerminalSnapshot } from "./terminalStream";

/** One line below a terminal: how it is doing, and what can be done with it. */
export function TerminalStatusLine({
  copied,
  fontSize,
  hasScreen,
  menu,
  onCopy,
  onFind,
  onFontSize,
  onOpenAgain,
  onReadAgain,
  onSave,
  shell,
  snapshot,
}: {
  copied: boolean;
  fontSize: number;
  hasScreen: boolean;
  menu: MenuItem[];
  onCopy: () => void;
  onFind: () => void;
  onFontSize: (size: number) => void;
  /** For one that has ended; null when none can be opened here. */
  onOpenAgain: (() => void) | null;
  /** For one that another operator is still using. */
  onReadAgain: () => void;
  onSave: () => void;
  shell: Shell;
  snapshot: TerminalSnapshot | null;
}) {
  const line = terminalLine(shell, snapshot);
  const record = snapshot?.record ?? shell.record;
  const open = record !== null && isOpenTerminal(record);
  return (
    <div className="remTerminalStatus">
      <span aria-live="polite" className="remTerminalState">
        <Status pulse={line.active} tone={line.tone}>
          {line.text}
        </Status>
        {line.detail && <span className="muted">{line.detail}</span>}
      </span>
      {record && !line.detail && (
        <span className="remTerminalFacts muted">
          <span>{terminalCommandText(record)}</span>
          {record.cwd && <span>{record.cwd}</span>}
          {snapshot?.connection === "ready" && record.cols && record.rows && (
            <span className="num">
              {record.cols} × {record.rows}
            </span>
          )}
          {open && record.idle_timeout_secs && !shell.recording && (
            <span>
              closes after {durationText(record.idle_timeout_secs)} without
              typing
            </span>
          )}
          {snapshot?.olderOutputDropped && <span>older output is gone</span>}
        </span>
      )}
      <span className="remSpace" />
      {record && !open && onOpenAgain && (
        <Button onClick={onOpenAgain} size="sm">
          Open again
        </Button>
      )}
      {open && shell.recording && (
        <IconButton
          busy={snapshot?.connection === "connecting"}
          icon={RefreshCw}
          label="Read the latest output"
          onClick={onReadAgain}
          size="sm"
        />
      )}
      {hasScreen && (
        <>
          <IconButton
            icon={Search}
            label="Find in the output"
            onClick={onFind}
            size="sm"
          />
          <IconButton
            icon={copied ? Check : Copy}
            label={copied ? "Copied" : "Copy the selection, or everything"}
            onClick={onCopy}
            size="sm"
          />
          <IconButton
            icon={Download}
            label="Save the output"
            onClick={onSave}
            size="sm"
          />
          <IconButton
            disabled={fontSize <= FONT_SIZES.min}
            icon={AArrowDown}
            label="Smaller text"
            onClick={() => onFontSize(fontSize - 1)}
            size="sm"
          />
          <IconButton
            disabled={fontSize >= FONT_SIZES.max}
            icon={AArrowUp}
            label="Larger text"
            onClick={() => onFontSize(fontSize + 1)}
            size="sm"
          />
          <HelpTip label="keys in the terminal">
            <TerminalKeyHelp />
          </HelpTip>
        </>
      )}
      {menu.length > 0 && (
        <Menu
          items={menu}
          label="More for this terminal"
          trigger={
            <IconButton
              icon={Ellipsis}
              label="More for this terminal"
              size="sm"
            />
          }
        />
      )}
    </div>
  );
}

function TerminalKeyHelp() {
  return (
    <span className="remKeyHelp">
      <Kbd>Ctrl Shift C</Kbd> copies
      <Kbd>Ctrl Shift V</Kbd> pastes
      <Kbd>Ctrl Shift F</Kbd> finds
      <Kbd>Ctrl Shift ↑</Kbd> leaves the terminal. All other keys go to the
      shell.
    </span>
  );
}

type Line = {
  active?: boolean;
  /** Replaces the facts while there is something to say. */
  detail?: string | null;
  text: string;
  tone: Tone;
};

export function terminalLine(
  shell: Shell,
  snapshot: TerminalSnapshot | null,
): Line {
  if (!snapshot) return { active: true, text: "Opening", tone: "info" };
  const { connection, feedback, record } = snapshot;
  switch (connection) {
    case "idle":
    case "connecting":
      return shell.recording
        ? { active: true, text: "Reading the output", tone: "info" }
        : { active: true, detail: feedback, text: "Connecting", tone: "info" };
    case "ready":
      return { detail: feedback, text: "Live", tone: "ok" };
    case "reconnecting":
      return {
        active: true,
        detail: feedback,
        text: "Reconnecting, typing is paused",
        tone: "warn",
      };
    case "closed":
      if (feedback && (shell.recording || isOpenTerminal(record))) {
        return { text: feedback, tone: "bad" };
      }
      return isOpenTerminal(record)
        ? {
            text: "Another operator is using this terminal. You can read along.",
            tone: "off",
          }
        : { text: terminalEndText(record) ?? "Ended.", tone: "off" };
  }
}
