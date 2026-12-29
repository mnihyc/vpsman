import type { ActionProblem, ServerAction } from "./serverActions";

type ActionWords = {
  confirmLabel: string;
  detail: string;
  /** After it has worked, for the toast or the line that follows the job. */
  done: string;
  title: string;
  tone: "danger" | "normal";
  /** Completes "Needed ..." in the unlock dialog. Null: no unlock needed. */
  unlockReason: string | null;
};

/** `one` is the name when a single server is concerned. */
export function actionWords(
  action: ServerAction,
  total: number,
  one: string | null,
): ActionWords {
  const servers = one ?? `${total} servers`;
  const agents = one ? "agent" : `${total} agents`;
  switch (action) {
    case "delete":
      return {
        confirmLabel: one ? "Delete server" : `Delete ${servers}`,
        detail: one
          ? "It leaves the list, tags, the map and future jobs at once. Its tunnels are removed, on the other servers too. Past jobs and the activity log stay."
          : "They leave the list, tags, the map and future jobs at once. Their tunnels are removed, on the other servers too. Past jobs and the activity log stay. Each server is deleted on its own, so some can fail.",
        done: `${servers} deleted`,
        title: `Delete ${servers}?`,
        tone: "danger",
        unlockReason: `to delete ${servers}`,
      };
    case "lift":
      return {
        confirmLabel: "Lift suspension",
        detail: one
          ? "It returns to the state it had before. Jobs that were skipped are not run again."
          : "They return to the state they had before. Jobs that were skipped are not run again.",
        done: `Suspension lifted for ${servers}`,
        title: `Lift the suspension of ${servers}?`,
        tone: "normal",
        unlockReason: null,
      };
    case "restart":
      return {
        confirmLabel: `Restart ${agents}`,
        detail: one
          ? "The job is done as soon as the agent has accepted the restart. The server shows Online again when the agent is back."
          : "The job is done as soon as the agents have accepted the restart. A server shows Online again when its agent is back.",
        done: `Restart ${one ? `the agent on ${one}` : agents}`,
        title: `Restart the agent on ${servers}?`,
        tone: "normal",
        unlockReason: `to restart ${agents}`,
      };
    case "stop":
      return {
        confirmLabel: `Stop ${agents}`,
        detail: one
          ? "The console loses contact with it. The agent can only be started again on the server itself (service vpsman-agent)."
          : "The console loses contact with them. An agent can only be started again on its own server (service vpsman-agent).",
        done: `Stop ${one ? `the agent on ${one}` : agents}`,
        title: `Stop the agent on ${servers}?`,
        tone: "danger",
        unlockReason: `to stop ${agents}`,
      };
    default:
      return {
        confirmLabel: one ? "Suspend server" : `Suspend ${servers}`,
        detail: one
          ? "For a server that is meant to be offline. Its alerts are closed and stay quiet, waiting jobs are skipped, and it leaves monitoring and shared pages. This ends when it connects again or you lift it."
          : "For servers that are meant to be offline. Their alerts are closed and stay quiet, waiting jobs are skipped, and they leave monitoring and shared pages. This ends when a server connects again or you lift it.",
        done: `${servers} suspended`,
        title: `Suspend ${servers}?`,
        tone: "normal",
        unlockReason: null,
      };
  }
}

/** What is left to do after some servers of several could not be changed. */
export function partialTitle(
  action: "delete" | "lift" | "suspend",
  done: number,
  failed: number,
): string {
  const verb = {
    delete: "deleted",
    lift: "back to normal",
    suspend: "suspended",
  }[action];
  return `${done} ${verb}, ${failed} not`;
}

export type ProblemGroup = {
  clientIds: string[];
  detail: string | null;
  text: string;
};

/** Servers with the same problem share one line. */
export function groupProblems(
  problems: readonly ActionProblem[],
): ProblemGroup[] {
  const groups = new Map<string, ProblemGroup>();
  for (const { clientId, detail, text } of problems) {
    const key = `${text}\u001f${detail ?? ""}`;
    const group = groups.get(key) ?? { clientIds: [], detail, text };
    if (clientId) group.clientIds.push(clientId);
    groups.set(key, group);
  }
  return [...groups.values()];
}
