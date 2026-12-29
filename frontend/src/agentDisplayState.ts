import type { AgentView } from "./types";
import type { Tone } from "./ui/display";
import { formatTime } from "./utils";

/**
 * The state of a server in one word, one color and one sentence. Compare
 * `key`, never the label.
 */
export type ServerStateKey =
  | "deleted"
  | "never"
  | "no_heartbeat"
  | "offline"
  | "online"
  | "revoked"
  | "stale"
  | "suspended"
  | "unknown";

export type ServerStateLook = {
  key: ServerStateKey;
  label: string;
  tone: Tone;
};

export type ServerState = ServerStateLook & {
  /** What it means, or what to do about it. */
  detail: string;
};

export const ACCESS_REVOKED_RECOVERY_DETAIL =
  "Its key was revoked, so it cannot connect. Assign a new key to bring it back.";

const LOOKS: Record<ServerStateKey, ServerStateLook> = {
  deleted: { key: "deleted", label: "Deleted", tone: "off" },
  never: { key: "never", label: "Never connected", tone: "warn" },
  no_heartbeat: { key: "no_heartbeat", label: "No heartbeat", tone: "warn" },
  offline: { key: "offline", label: "Offline", tone: "bad" },
  online: { key: "online", label: "Online", tone: "ok" },
  revoked: { key: "revoked", label: "Access revoked", tone: "bad" },
  stale: { key: "stale", label: "Not responding", tone: "warn" },
  // Expected to be offline, so it must not look like a problem.
  suspended: { key: "suspended", label: "Suspended", tone: "off" },
  unknown: { key: "unknown", label: "Unknown", tone: "warn" },
};

const LOOK_BY_STATUS = new Map<string, ServerStateLook>([
  ["deleted", LOOKS.deleted],
  ["disconnected", LOOKS.offline],
  ["never", LOOKS.never],
  ["offline", LOOKS.offline],
  ["online", LOOKS.online],
  ["revoked", LOOKS.revoked],
  ["stale", LOOKS.stale],
  ["suspended", LOOKS.suspended],
]);

/** For places that only have the raw status, such as the public page. */
export function agentStatusPresentation(
  rawStatus: string | null | undefined,
): ServerStateLook {
  return (
    LOOK_BY_STATUS.get(rawStatus?.trim().toLowerCase() ?? "") ?? LOOKS.unknown
  );
}

export function agentDisplayState(
  server: Pick<AgentView, "last_seen_at" | "stale_reason" | "status">,
): ServerState {
  const look = agentStatusPresentation(server.status);
  const contact = lastContactAt(server);
  if (look.key === "online" && !contact) {
    return {
      ...LOOKS.no_heartbeat,
      detail: "Connected, but it has not reported anything yet.",
    };
  }
  return { ...look, detail: stateDetail(look.key, contact, server) };
}

/** Last time the server was heard from, as an ISO time. */
export function lastContactAt(
  server: Pick<AgentView, "last_seen_at">,
): string | null {
  const value = server.last_seen_at?.trim();
  if (!value) return null;
  if (/^\d{10}$/.test(value)) return new Date(Number(value) * 1000).toISOString();
  if (/^\d{13}$/.test(value)) return new Date(Number(value)).toISOString();
  return value;
}

function stateDetail(
  key: ServerStateKey,
  contact: string | null,
  server: Pick<AgentView, "stale_reason">,
): string {
  switch (key) {
    case "never":
      return "Install the agent to bring it online.";
    case "suspended":
      return "Expected to be offline. Alerts and new jobs are paused until it reconnects or you lift the suspension.";
    case "revoked":
      return ACCESS_REVOKED_RECOVERY_DETAIL;
    case "stale":
      return server.stale_reason ?? "Its last report is too old.";
    case "deleted":
      return "It is no longer in the inventory.";
    default:
      return contact
        ? `Last contact ${formatTime(contact)}`
        : "No contact is recorded.";
  }
}
