import type { AgentView, JobOperation } from "./types";

/**
 * What happens to each chosen server when a job starts, following the rules
 * the API applies (crates/api routes_jobs.rs, crates/server-core lib.rs).
 */

/** What the agent must be allowed to do. Most jobs need nothing special. */
export type RunNeed =
  | "any"
  | "network"
  | "process-limits"
  | "restore"
  | "update-agent";

export function needOf(operation: JobOperation): RunNeed {
  switch (operation.type) {
    case "agent_update":
    case "agent_update_activate":
    case "agent_update_check":
    case "agent_update_rollback":
      return "update-agent";
    case "process_start":
      return operation.limits && Object.keys(operation.limits).length > 0
        ? "process-limits"
        : "any";
    case "restore":
    case "restore_rollback":
      return "restore";
    default:
      return "any";
  }
}

/** A picker expression also matches case variants and globs. A retry already
 * has literal identities, so use the expression only to refresh their state. */
export function fixedTargets(servers: AgentView[], ids?: readonly string[]): AgentView[] {
  if (!ids) return servers;
  const selected = new Set(ids);
  return servers.filter(({ id }) => selected.has(id));
}

export type RunPlan = {
  /** Connected servers: the job starts there at once. */
  now: AgentView[];
  /** Offline servers: the job waits for them until its time limit. */
  waiting: AgentView[];
  /** The agent there may not do this, so the API skips the server. */
  incapable: AgentView[];
  /** Offline servers the operator chose to leave out. */
  offlineLeftOut: AgentView[];
  /** Nothing can run there, so they are not part of the job. */
  neverConnected: AgentView[];
  revoked: AgentView[];
  suspended: AgentView[];
  /** The servers the job is submitted for, in the order they were resolved. */
  submitted: AgentView[];
};

export type ServerReach =
  | "never"
  | "offline"
  | "ready"
  | "revoked"
  | "suspended";

export function serverReach(
  server: Pick<AgentView, "process_incarnation_id" | "status">,
): ServerReach {
  switch (server.status.trim().toLowerCase()) {
    case "revoked":
    case "deleted":
      return "revoked";
    case "suspended":
      return "suspended";
    case "never":
      return "never";
    default:
      break;
  }
  if (server.process_incarnation_id === null) return "never";
  return ["offline", "disconnected"].includes(
    server.status.trim().toLowerCase(),
  )
    ? "offline"
    : "ready";
}

/** The state of a server that cannot start a job now, or null when it can. */
export function reachText(
  server: Pick<AgentView, "process_incarnation_id" | "status">,
): string | null {
  switch (serverReach(server)) {
    case "never":
      return "Never connected";
    case "offline":
      return "Offline";
    case "revoked":
      return "Access revoked";
    case "suspended":
      return "Suspended";
    default:
      return null;
  }
}

export function agentMay(
  server: Pick<AgentView, "capabilities">,
  need: RunNeed,
): boolean {
  if (need === "any") return true;
  const capabilities = server.capabilities;
  if (capabilities.privilege_mode === "unknown") return true;
  if (need === "network") return capabilities.can_manage_runtime_tunnels;
  return (
    capabilities.privilege_mode === "root" &&
    (need === "process-limits"
      ? capabilities.can_apply_process_limits
      : capabilities.can_attempt_privileged_ops)
  );
}

export function planRun(
  servers: readonly AgentView[],
  {
    force = false,
    leaveOutOffline = false,
    need = "any",
  }: { force?: boolean; leaveOutOffline?: boolean; need?: RunNeed } = {},
): RunPlan {
  const plan: RunPlan = {
    incapable: [],
    neverConnected: [],
    now: [],
    offlineLeftOut: [],
    revoked: [],
    submitted: [],
    suspended: [],
    waiting: [],
  };
  for (const server of servers) {
    const reach = serverReach(server);
    if (reach === "revoked") {
      // One such server would make the API refuse the whole job.
      plan.revoked.push(server);
      continue;
    }
    if (reach === "suspended") {
      plan.suspended.push(server);
      continue;
    }
    if (reach === "never") {
      plan.neverConnected.push(server);
      continue;
    }
    if (reach === "offline" && leaveOutOffline) {
      plan.offlineLeftOut.push(server);
      continue;
    }
    if (!force && !agentMay(server, need)) plan.incapable.push(server);
    else if (reach === "offline") plan.waiting.push(server);
    else plan.now.push(server);
    plan.submitted.push(server);
  }
  return plan;
}

/** Servers on which something can actually run, now or once they reconnect. */
export function runnableCount(plan: RunPlan): number {
  return plan.now.length + plan.waiting.length;
}

/** Why a job would have no server at all, or null when it has one. */
export function nothingToRunText(plan: RunPlan): string | null {
  if (plan.submitted.length > 0) return null;
  const reasons = [
    plan.offlineLeftOut.length > 0 &&
      `${plan.offlineLeftOut.length} offline and left out`,
    plan.suspended.length > 0 && `${plan.suspended.length} suspended`,
    plan.neverConnected.length > 0 &&
      `${plan.neverConnected.length} never connected`,
    plan.revoked.length > 0 && `${plan.revoked.length} with access revoked`,
  ].filter(Boolean);
  return reasons.length === 0
    ? "No server matches this choice"
    : `None of these servers can run it: ${reasons.join(", ")}`;
}

export function serverCount(count: number): string {
  return `${count} ${count === 1 ? "server" : "servers"}`;
}
