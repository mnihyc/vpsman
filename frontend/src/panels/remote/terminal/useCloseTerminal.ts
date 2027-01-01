import { useConfirm } from "../../../console/confirm";
import { useConsole } from "../../../console/ConsoleContext";
import { useServers } from "../../../console/navigation";
import type { TerminalSessionRecord } from "../../../typesTerminal";
import { toast } from "../../../ui/display";
import { useRemoteBackground } from "../background";

/**
 * Asks once, then ends a shell on its server. False when the person keeps it;
 * a refusal of the server stays in the question.
 */
export function useCloseTerminal() {
  const { dashboard } = useConsole();
  const { name } = useServers();
  const { shells } = useRemoteBackground();
  const confirm = useConfirm();
  return async (
    record: TerminalSessionRecord,
    title: string,
    /** What else to do about it, where that is one click away. */
    instead = "",
  ): Promise<boolean> => {
    let ended = true;
    const closed = await confirm({
      confirmLabel: "Close terminal",
      detail:
        `The shell on ${name(record.client_id)} ends, together with everything that was started in it. ${instead}`.trim(),
      run: async () => {
        ended = await shells.close(record);
      },
      title: `Close ${title}?`,
      tone: "danger",
    });
    if (!closed) return false;
    toast({ title: ended ? "Terminal closed" : "It had already ended" });
    await dashboard.loadTerminalSessions();
    return true;
  };
}
