import { knownReason } from "./jobLabels";
import { installText } from "./settingsAnswer";

/** The codes agents and the control plane give for a tunnel, in words. */

export type EndProblem = {
  about: (server: string) => string;
  kind: "interface" | "offline" | "other" | "script";
  sentence: string;
  short: string;
  /** What to do about it, as a full sentence. */
  todo?: string;
};

export function endProblem(reason: string | null | undefined): EndProblem {
  const [code, extra = ""] = splitReason(reason);
  if (
    code === "endpoint_offline" ||
    (code === "endpoint_not_online" && extra === "disconnected")
  ) {
    return {
      about: (server) => `${server} is offline`,
      kind: "offline",
      sentence: "The server is offline.",
      short: "Offline",
    };
  }
  if (code === "endpoint_not_online") {
    const state =
      extra === "revoked"
        ? "blocked, its key was revoked"
        : words(extra).toLowerCase();
    return {
      about: (server) => `${server} is ${state}`,
      kind: "offline",
      sentence: `The server is ${state}.`,
      short: extra === "revoked" ? "Key revoked" : words(extra),
    };
  }
  if (code === "interface_operstate") {
    return {
      about: (server) => `The interface is down on ${server}`,
      kind: "interface",
      sentence:
        extra === "notpresent"
          ? "The interface is gone."
          : "The interface exists but is down.",
      short: "Interface is down",
      todo: AGAIN,
    };
  }
  if (code.endsWith("_not_found")) {
    return {
      about: (server) => `The interface is missing on ${server}`,
      kind: "interface",
      sentence: `There is no interface called ${code.slice(0, -"_not_found".length)} on the server.`,
      short: "Interface is missing",
      todo: AGAIN,
    };
  }
  if (code === "traffic_status") {
    return {
      about: (server) => `No traffic counters on ${server}`,
      kind: "interface",
      sentence: "The server cannot read the traffic counters of the interface.",
      short: "No traffic counters",
    };
  }
  if (
    code.startsWith("adapter_") ||
    code === "runtime_adapter_status" ||
    code === "endpoint_render_failed"
  ) {
    return {
      about: (server) => `The script reports a problem on ${server}`,
      kind: "script",
      sentence: scriptReason(code, extra),
      short: "Script reports a problem",
    };
  }
  if (code === "declared_endpoint_not_observed") {
    return plain("The server has not reported this interface yet.", "No report yet");
  }
  if (code === "endpoint_never_seen") {
    return plain("The server has never connected.", "Never connected");
  }
  if (code === "endpoint_not_registered") {
    return plain("The server is no longer in the inventory.", "Server is gone");
  }
  if (code === "runtime_evidence_incomplete") {
    return plain("The report from the server is incomplete.", "Incomplete report");
  }
  if (code === "endpoint_telemetry_stale") {
    return plain("The server has not reported for a while.", "No recent report");
  }
  if (reason) {
    // Anything else is what the operator's own status command answered.
    return {
      about: (server) => `The script reports a problem on ${server}`,
      kind: "script",
      sentence: reason,
      short: "Script reports a problem",
    };
  }
  return plain("The server has not reported yet.", "No report yet");
}

// Sending unchanged settings again does nothing on a server that has them.
const AGAIN = "Turn the tunnel off and on to set it up again.";

function plain(sentence: string, short: string): EndProblem {
  return {
    about: (server) => `${short} on ${server}`,
    kind: "other",
    sentence,
    short,
  };
}

function scriptReason(code: string, extra: string): string {
  switch (code) {
    case "adapter_status_timeout":
      return "The status command took too long.";
    case "adapter_status_output_limit":
      return "The status command printed too much.";
    case "adapter_status_failed":
      return "The status command failed.";
    case "adapter_snapshot_unconfigured":
      return "The server has no status command for this tunnel.";
    default:
      return extra ? `${words(code)}: ${extra}.` : `${words(code)}.`;
  }
}

export type PingProblem = {
  /** The server has nothing to ping with, so this says nothing of the tunnel. */
  cannotPing: boolean;
  /** "No reply". Null when there is nothing to add to "Ping fails". */
  text: string | null;
};

export function pingProblem(reason: string | null | undefined): PingProblem {
  if (!reason) return { cannotPing: false, text: null };
  const missing = /probe binary not found/i.test(reason);
  return {
    cannotPing: missing,
    text: missing ? "No ping program on the server" : pingFailure(reason),
  };
}

/** For a server that has no ping program: what is wrong and what to do. */
export function cannotPingText(server: string): string {
  return `${server} does not have the program "ping". ${installText("ping")} there.`;
}

/** Why a ping counts as failed. Null when there is nothing to add. */
export function pingReason(reason: string | null | undefined): string | null {
  return pingProblem(reason).text;
}

function pingFailure(reason: string): string {
  const known = knownReason(reason);
  if (known) return known;
  const [code, extra] = splitReason(reason);
  if (code === "latency_probe_timeout") return "No reply";
  if (code === "latency_probe_exit") {
    return extra.startsWith("Some(1)") ? "No reply" : "Ping could not run";
  }
  if (code === "latency_probe_missing_healthy_sample") return "Replies are missing";
  if (code === "latency_probe_failed") return `Ping could not run: ${extra}`;
  if (code.startsWith("latency_probe_canceled")) return "The ping was canceled";
  if (code === "latency_probe_output_limit") return "Ping printed too much";
  if (/^primary_ipv[46]_/.test(code)) return "No reply over IPv4 or IPv6";
  return words(reason);
}

function splitReason(reason: string | null | undefined): [string, string] {
  const text = reason?.trim() ?? "";
  const split = text.indexOf(":");
  return split < 0
    ? [text, ""]
    : [text.slice(0, split), text.slice(split + 1).trim()];
}

/** Last resort for a code this console does not know. */
export function words(code: string): string {
  const text = code.replace(/[_-]+/g, " ").trim();
  return text ? text[0].toUpperCase() + text.slice(1) : "Unknown";
}
