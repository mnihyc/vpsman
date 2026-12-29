import { JOB_TARGET_TERMINAL_STATUSES } from "../../generated/protocolContracts";
import { targetReason } from "../../jobLabels";
import type {
  ConfigurationSourceView,
  RuntimeConfigApplyStateRecord,
  RuntimeConfigDispatchRecord,
  RuntimeRetryTarget,
} from "../../types";
import type { Tone } from "../../ui/display";

/**
 * Whether a server really runs what is saved for it. Saving and applying are
 * separate: a change is saved at once and reaches the server a moment later.
 */
export type SyncState =
  | "checking"
  | "failed"
  | "offline"
  | "outdated"
  | "paused"
  | "sending"
  | "synced"
  | "unconfirmed";

export type SyncLook = {
  /** Something for the operator to look into. */
  attention: boolean;
  /** Why it is so and what happens next. Null when there is nothing to add. */
  detail: string | null;
  label: string;
  state: SyncState;
  tone: Tone;
};

/** Problems first, in the order they need attention. */
const ORDER: readonly SyncState[] = [
  "failed",
  "outdated",
  "unconfirmed",
  "sending",
  "offline",
  "checking",
  "paused",
  "synced",
];

export function syncRank(state: SyncState): number {
  return ORDER.indexOf(state);
}

const SYNCED: SyncLook = {
  attention: false,
  detail: null,
  label: "In sync",
  state: "synced",
  tone: "ok",
};

const WAITS_FOR_SERVER: SyncLook = {
  attention: false,
  detail: "The server is offline. Its settings are sent when it reconnects.",
  label: "Waits for the server",
  state: "offline",
  tone: "off",
};

/** Servers in these states are not sent anything, whatever is saved. */
const PAUSED: Record<string, { detail: string; label: string }> = {
  never: {
    detail:
      "The settings are sent when the server connects for the first time.",
    label: "Never connected",
  },
  revoked: {
    detail: "Nothing is sent, because the access of this server was revoked.",
    label: "Access revoked",
  },
  suspended: {
    detail: "Nothing is sent while the server is suspended.",
    label: "Suspended",
  },
};

export function serverIsConnected(status: string | undefined): boolean {
  return status === "online";
}

/**
 * `sync` is the control plane's own comparison; pass null while it is not
 * loaded. `applied` alone cannot tell whether an older configuration is current.
 */
export function serverSync({
  applied,
  serverStatus,
  sync,
  unreadable = false,
}: {
  applied: RuntimeConfigApplyStateRecord | null | undefined;
  serverStatus: string | undefined;
  sync: ConfigurationSourceView["runtime_sync"] | null | undefined;
  /** Nothing will arrive by itself, so "Checking" would never end. */
  unreadable?: boolean;
}): SyncLook {
  // The pending job may still be from the previous revision. A source
  // change can precede both reconciliation and the next comparison.
  const newer = Boolean(
    applied?.source_revision &&
    applied.source_revision !== applied.reconciled_revision,
  );
  if (!newer && sync?.state === "applied") return SYNCED;
  const paused = PAUSED[serverStatus ?? ""];
  if (paused) {
    return { ...paused, attention: false, state: "paused", tone: "off" };
  }
  const connected = serverIsConnected(serverStatus);
  const state = newer
    ? "queued"
    : (sync?.state ??
      (applied?.pending_status === "failed" ||
      applied?.pending_status === "queued"
        ? applied.pending_status
        : null));
  if (state === null) {
    return {
      attention: false,
      detail: null,
      label: unreadable ? "Not known" : "Checking",
      state: "checking",
      tone: "off",
    };
  }
  // An offline server's job times out and is marked as failed, although the
  // settings are sent again as soon as it connects.
  if (!connected) return WAITS_FOR_SERVER;
  switch (state) {
    case "failed":
      return {
        attention: true,
        detail: applyFailure(applied?.pending_error ?? sync?.reason),
        label: "Could not be applied",
        state: "failed",
        tone: "bad",
      };
    case "queued":
      return {
        attention: false,
        detail: "The settings are on their way to the server.",
        label: "Being applied",
        state: "sending",
        tone: "info",
      };
    case "stale":
      return {
        attention: true,
        detail:
          "It runs older settings. New ones normally follow within a minute.",
        label: "Out of date",
        state: "outdated",
        tone: "warn",
      };
    default:
      return {
        attention: false,
        detail: "The server has not confirmed any settings yet.",
        label: "Not confirmed yet",
        state: "unconfirmed",
        tone: "off",
      };
  }
}

/** Why the server did not take the settings, as a sentence. */
export function applyFailure(error: string | null | undefined): string {
  const text = error?.trim() ?? "";
  if (!text) return "The server refused the settings without giving a reason.";
  const isStatus = (JOB_TARGET_TERMINAL_STATUSES as readonly string[]).includes(
    text,
  );
  const reason = targetReason({
    message: isStatus ? null : text,
    status: isStatus ? text : "failed",
  });
  // The agent keeps settings that it could read. Its message then only repeats
  // why they were sent; what did not work is in the result of the job.
  if (!reason) {
    return "The settings arrived, but a tunnel or port forwarding could not be set up.";
  }
  return /[.!?]$/.test(reason) ? reason : `${reason}.`;
}

/* After saving -------------------------------------------------------------------- */

/** Servers whose settings were saved but could not be handed over for sending. */
export function unsentServers(
  outcomes: readonly RuntimeConfigDispatchRecord[],
  expected: readonly string[],
): Array<{ clientId: string; reason: string }> {
  const byServer = new Map(outcomes.map((entry) => [entry.client_id, entry]));
  return expected.flatMap((clientId) => {
    const outcome = byServer.get(clientId);
    if (outcome?.status === "queued") return [];
    return [
      {
        clientId,
        reason:
          outcome?.error?.trim() ||
          (outcome?.status === "not_queued"
            ? "The server is no longer in the inventory."
            : "The control plane did not say why."),
      },
    ];
  });
}

export type ApplyBaseline = ReadonlyMap<string, RuntimeConfigApplyStateRecord>;

export function applyBaseline(
  states: readonly RuntimeConfigApplyStateRecord[],
): ApplyBaseline {
  return new Map(states.map((state) => [state.client_id, state]));
}

/** A job belongs to a save only once the reconciler consumed its revision.
 * A queued job may still fail, or reuse previously confirmed identical content. */
export function applyProgress({
  revision,
  current,
  serverStatus,
}: {
  revision: string | undefined;
  current: RuntimeConfigApplyStateRecord | undefined;
  serverStatus: string | undefined;
}): SyncLook {
  if (
    !revision ||
    !/^\d+$/.test(revision) ||
    (current?.source_revision && !/^\d+$/.test(current.source_revision))
  ) {
    return {
      attention: true,
      state: "outdated",
      tone: "warn",
      label: "Not verified",
      detail: "Open the server settings to check the latest configuration.",
    };
  }
  if (
    current?.source_revision &&
    BigInt(current.source_revision) > BigInt(revision)
  ) {
    return {
      attention: true,
      state: "outdated",
      tone: "warn",
      label: "Newer settings saved",
      detail:
        "A later change replaced this revision. Check the current server settings.",
    };
  }
  const exact =
    current?.source_revision === revision &&
    current.reconciled_revision === revision;
  const state = !exact
    ? "queued"
    : current.pending_status === "failed"
      ? "failed"
      : current.pending_status || !current.applied_at
        ? "queued"
        : "applied";
  return serverSync({
    applied: exact ? current : undefined,
    serverStatus,
    sync: { reason: exact ? (current.pending_error ?? "") : "", state },
  });
}

/** True while a server may still report back. */
export function isSettling(look: SyncLook): boolean {
  return look.state === "sending";
}

/** A later configuration's job is unrelated, even on the same host. */
export function confirmationJob(
  saved: RuntimeConfigDispatchRecord | undefined,
  current: RuntimeConfigApplyStateRecord | undefined,
): string | null {
  if (saved?.job_id) return saved.job_id;
  if (
    !saved?.desired_revision ||
    !/^\d+$/.test(saved.desired_revision) ||
    current?.client_id !== saved.client_id ||
    current.source_revision !== saved.desired_revision ||
    current.reconciled_revision !== saved.desired_revision
  )
    return null;
  if (current.pending_status) return current.pending_job_id ?? null;
  return current.applied_at ? (current.applied_job_id ?? null) : null;
}

/** A failed job is retryable only until another attempt or a new save. */
export function retryTarget(
  record: RuntimeConfigApplyStateRecord | null | undefined,
): RuntimeRetryTarget | null {
  if (
    !record?.retry_scope ||
    record.pending_status !== "failed" ||
    !record.pending_job_id ||
    !record.source_revision ||
    record.source_revision !== record.reconciled_revision
  )
    return null;
  // Preserve this order in the signed request. RuntimeRetryTarget in the API
  // reconstructs these same fields before verifying the privilege intent.
  return {
    client_id: record.client_id,
    revision: record.source_revision,
    failed_job_id: record.pending_job_id,
    scope: record.retry_scope,
  };
}
