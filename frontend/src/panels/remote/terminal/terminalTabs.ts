import type { TerminalSessionRecord } from "../../../typesTerminal";
import { optionsCommandText } from "./launchOptions";
import {
  openTerminals,
  terminalCommandText,
  terminalKey,
  terminalStart,
} from "./sessionModel";
import type { Shell } from "./shellHost";

export type TerminalTab = {
  key: string;
  /** Null until the server has opened it. */
  record: TerminalSessionRecord | null;
  /** Null while this browser is not connected to it. */
  shell: Shell | null;
  title: string;
};

/**
 * The tabs of one server: what this browser holds, and the operator's other
 * open terminals. They stand by age and keep their place; past terminals that
 * are only being read come last.
 */
export function terminalTabs(
  clientId: string,
  shells: readonly Shell[],
  sessions: readonly TerminalSessionRecord[],
  isMine: (session: TerminalSessionRecord) => boolean,
): TerminalTab[] {
  const held = shells.filter((shell) => shell.clientId === clientId);
  const heldKeys = new Set(held.map((shell) => shell.key));
  const tabs = [
    ...held.map((shell) => ({ key: shell.key, record: shell.record, shell })),
    ...openTerminals(sessions)
      .filter(
        (session) =>
          session.client_id === clientId &&
          !heldKeys.has(terminalKey(session)) &&
          isMine(session),
      )
      .map((record) => ({ key: terminalKey(record), record, shell: null })),
  ].sort(
    (left, right) =>
      Number(left.shell?.recording != null) -
        Number(right.shell?.recording != null) ||
      // One that is still opening is the newest.
      Number(left.record === null) - Number(right.record === null) ||
      (left.record && right.record
        ? terminalStart(left.record).localeCompare(terminalStart(right.record))
        : 0),
  );
  const seen = new Map<string, number>();
  return tabs.map((tab) => {
    const title = titleOf(tab);
    const number = (seen.get(title) ?? 0) + 1;
    seen.set(title, number);
    return { ...tab, title: number === 1 ? title : `${title} (${number})` };
  });
}

/** What the shell calls itself, or the command it runs. */
function titleOf({ record, shell }: Omit<TerminalTab, "title">): string {
  return (
    shell?.title?.trim() ||
    (record
      ? terminalCommandText(record)
      : shell?.options && optionsCommandText(shell.options)) ||
    "Terminal"
  );
}
