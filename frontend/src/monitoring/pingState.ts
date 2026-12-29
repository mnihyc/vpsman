import type { Tone } from "../ui/display";

export type PingStateLook = { label: string; tone: Tone };

/** The last result of a ping target in a word. Null when there is no state. */
export function pingStateLook(state: string): PingStateLook | null {
  switch (state.trim().toLowerCase()) {
    case "":
      return null;
    case "ok":
    case "up":
    case "success":
    case "reachable":
      return { label: "Reachable", tone: "ok" };
    case "degraded":
    case "partial":
    case "loss":
      return { label: "Packet loss", tone: "warn" };
    case "down":
    case "failed":
    case "failure":
    case "timeout":
    case "unreachable":
      return { label: "No answer", tone: "bad" };
    case "error":
      return { label: "Probe error", tone: "bad" };
    case "disabled":
      return { label: "Paused", tone: "off" };
    default:
      return { label: "Waiting for first result", tone: "off" };
  }
}
