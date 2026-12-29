import { operationTitle } from "../../operationText";
import { serverCount } from "../../runTargets";
import type { JobOperation } from "../../types";

export type RunWords = {
  confirmLabel: string;
  /** What it does there, when the name alone does not say it. */
  effect: string | null;
  title: string;
};

/** The question, the button and the consequences for one operation. */
export function runWords(operation: JobOperation, servers: number): RunWords {
  const on = `on ${serverCount(servers)}`;
  switch (operation.type) {
    case "shell":
    case "shell_script":
      return ask(`Run ${on}`, null);
    case "backup":
      return ask(
        `Back up ${serverCount(servers)}`,
        `${operation.missing_path_policy === "skip" ? "Paths that do not exist are skipped." : "A server where one of the paths does not exist fails."} Files on the servers are not changed.`,
      );
    case "process_start":
      return ask(`Start ${operation.name} ${on}`, null);
    case "process_stop":
      return ask(
        `Stop ${operation.name} ${on}`,
        "It stays stopped until somebody starts it again.",
      );
    case "process_restart":
      return ask(`Restart ${operation.name} ${on}`, null);
    case "agent_update_check":
      return operation.activate
        ? ask(
            `Update the agent ${on}`,
            `Each server downloads the newest build for its own hardware, checks it and switches to it. ${
              operation.restart_agent
                ? "The agent restarts at once, which interrupts jobs and terminals there."
                : "The new build is used from the next restart of the agent."
            } Servers that are busy or already up to date are left alone.`,
          )
        : ask(
            `Download the agent update ${on}`,
            "Each server downloads and checks the newest build for its own hardware. The running agent is not changed.",
          );
    case "agent_update":
      return ask(
        `Install this agent build ${on}`,
        "The file is downloaded, checked against the SHA-256 and kept beside the running agent, which is not changed.",
      );
    case "agent_update_activate":
      return ask(
        `Switch the agent ${on}`,
        `The downloaded build replaces the current one, which is kept for a roll-back. ${
          operation.restart_agent
            ? "The agent restarts at once, which interrupts jobs and terminals there."
            : "It is used from the next restart of the agent."
        }`,
      );
    case "agent_update_rollback":
      return ask(
        `Roll back the agent ${on}`,
        "The previous build is put back. It is used from the next restart of the agent.",
      );
    case "network_traffic_import_vnstat":
      return ask(
        `Import vnStat traffic ${on}`,
        "Traffic since the start date is filled in from vnStat. Live measurements and older history stay as they are.",
      );
    default:
      return ask(`${operationTitle(operation)} ${on}`, null);
  }
}

function ask(action: string, effect: string | null): RunWords {
  return { confirmLabel: action, effect, title: `${action}?` };
}
