import type { CurrentPingView } from "../types";
import type { Tone } from "../ui/display";

/** The result of a server's primary ping target. */
export type ServerPing = {
  checkedAt: string | null;
  label: string;
  latencyMs: number | null;
  /** 0 to 1. */
  lossRatio: number | null;
  /** What the probe reported when it failed. */
  reason: string | null;
  state: "degraded" | "down" | "error" | "ok" | "paused" | "waiting";
  targetName: string;
  tone: Tone;
};

const LOOKS: Record<ServerPing["state"], { label: string; tone: Tone }> = {
  degraded: { label: "Packet loss", tone: "warn" },
  down: { label: "No answer", tone: "bad" },
  error: { label: "Probe error", tone: "bad" },
  ok: { label: "Reachable", tone: "ok" },
  paused: { label: "Paused", tone: "off" },
  waiting: { label: "Waiting for first result", tone: "off" },
};

export function serverPing(
  ping: CurrentPingView | null | undefined,
): ServerPing | null {
  if (!ping) return null;
  const state = pingState(ping);
  return {
    checkedAt: ping.checked_at,
    ...LOOKS[state],
    latencyMs: ping.latency_avg_ms,
    lossRatio: ping.loss_ratio,
    reason: ping.reason,
    state,
    targetName: ping.target_name,
  };
}

function pingState(ping: CurrentPingView): ServerPing["state"] {
  if (!ping.enabled || ping.state === "disabled") return "paused";
  if (ping.checked_at === null) return "waiting";
  switch (ping.state) {
    case "ok":
    case "up":
      return "ok";
    case "degraded":
    case "partial":
      return "degraded";
    case "down":
    case "failed":
    case "timeout":
      return "down";
    case "error":
      return "error";
    default:
      return "waiting";
  }
}
