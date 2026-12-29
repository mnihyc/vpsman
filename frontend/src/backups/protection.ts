import type {
  AgentView,
  BackupArtifactRecord,
  BackupPolicyRecord,
  BackupRequestRecord,
  ScheduleRecord,
} from "../types";
import { scheduleFromPlan, isBackupPlan } from "./planSchedule";
import { nextCronRuns } from "../schedules/cadence";
import type { Tone } from "../ui/display";
import { timestampMillis } from "../utils";

/**
 * Is a server protected, judged by the newest backup that can really be
 * restored. A plan may miss one run; when the second one after that backup has
 * not made a newer one either, the server is late. Without a plan a backup
 * counts as recent for a week.
 */
type ProtectionCode =
  | "last_failed"
  | "late"
  | "no_good_backup"
  | "none"
  | "protected"
  | "unconfirmed"
  /** The loaded list was cut off before any good backup of this server. */
  | "unknown";

export type ServerProtection = {
  clientId: string;
  code: ProtectionCode;
  label: string;
  /** Newest attempt, whatever came of it. */
  lastAttempt: BackupRequestRecord | null;
  /** Newest backup whose file is stored and can be restored. */
  lastGood: BackupRequestRecord | null;
  /** Active backup timers, with or without a retention policy. */
  plans: ScheduleRecord[];
  tone: Tone;
};

const LOOKS: Record<ProtectionCode, { label: string; tone: Tone }> = {
  last_failed: { label: "Protected, last run failed", tone: "warn" },
  late: { label: "Late", tone: "warn" },
  no_good_backup: { label: "No good backup", tone: "bad" },
  none: { label: "No backup", tone: "bad" },
  protected: { label: "Protected", tone: "ok" },
  unconfirmed: { label: "Not confirmed yet", tone: "warn" },
  unknown: { label: "Not known", tone: "off" },
};

/** Worst first, for sorting. */
export const PROTECTION_ORDER: readonly ProtectionCode[] = [
  "none",
  "no_good_backup",
  "late",
  "unconfirmed",
  "unknown",
  "last_failed",
  "protected",
];

const HOUR_MS = 3_600_000;
/** A run may start a little late, and the backup takes its time as well. */
const RUN_GRACE_MS = HOUR_MS;
const RECENT_WITHOUT_PLAN_MS = 7 * 24 * HOUR_MS;

type BackupRecords = {
  artifacts: readonly BackupArtifactRecord[];
  backups: readonly BackupRequestRecord[];
  plans: readonly BackupPolicyRecord[];
  schedules?: readonly ScheduleRecord[];
  /** There are more backups than the ones given here. */
  truncated: boolean;
};

/** The protection state of every given server, in the same order. */
export function serverProtections(
  servers: ReadonlyArray<Pick<AgentView, "id">>,
  { artifacts, backups, plans, schedules = [], truncated }: BackupRecords,
  now = Date.now(),
): ServerProtection[] {
  const files = new Map(artifacts.map((file) => [file.id, file]));
  const backupsByServer = groupBy(backups, (backup) => backup.client_id);
  // A plain timer makes the same backup as a retention plan. Count it
  // once and link each record to the editor that owns it.
  const active = plans.map(scheduleFromPlan);
  const known = new Set(active.map((plan) => plan.id));
  for (const timer of schedules) {
    if (
      timer.operation?.type === "backup" &&
      !isBackupPlan(timer) &&
      !known.has(timer.id)
    ) {
      active.push(timer);
    }
  }
  const byServer = new Map<string, ScheduleRecord[]>();
  for (const timer of active) {
    if (!timer.enabled || timer.cadence_error) continue;
    for (const id of timer.target_client_ids) {
      const current = byServer.get(id);
      if (current) current.push(timer);
      else byServer.set(id, [timer]);
    }
  }
  return servers.map((server) =>
    protectionOf(
      server.id,
      byServer.get(server.id) ?? [],
      backupsByServer.get(server.id) ?? [],
      files,
      truncated,
      now,
    ),
  );
}

function protectionOf(
  clientId: string,
  plans: ScheduleRecord[],
  backups: readonly BackupRequestRecord[],
  files: ReadonlyMap<string, BackupArtifactRecord>,
  truncated: boolean,
  now: number,
): ServerProtection {
  const lastAttempt = newest(backups);
  const lastGood = newest(
    backups.filter((backup) =>
      backupIsRestorable(backup, fileOf(backup, files)),
    ),
    backupTime,
  );
  const code = ((): ProtectionCode => {
    if (lastGood) {
      if (now > expectedBy(timestampMillis(backupTime(lastGood)), plans)) {
        return "late";
      }
      return lastAttempt && backupFailed(lastAttempt)
        ? "last_failed"
        : "protected";
    }
    // An older one may exist, so nothing bad can be claimed either.
    if (truncated) return "unknown";
    if (lastAttempt) {
      return backupFailed(lastAttempt) ? "no_good_backup" : "unconfirmed";
    }
    if (plans.length === 0) return "none";
    return plans.some((plan) => plan.last_run_at)
      ? "no_good_backup"
      : "unconfirmed";
  })();
  return {
    clientId,
    code,
    lastAttempt,
    lastGood,
    plans,
    ...LOOKS[code],
  };
}

/** The moment by which a newer backup than this one should exist. */
function expectedBy(madeAt: number, plans: readonly ScheduleRecord[]): number {
  return plans.length === 0
    ? madeAt + RECENT_WITHOUT_PLAN_MS
    : Math.min(...plans.map((plan) => secondRunAfter(madeAt, plan))) +
        RUN_GRACE_MS;
}

/** The second run of the plan after a backup, or after the plan was made. */
function secondRunAfter(madeAt: number, plan: ScheduleRecord): number {
  // A temporary pause affects the next attempt, never the age of an
  // existing recovery point. Show the pause separately from freshness.
  const since = Math.max(madeAt, timestampMillis(plan.created_at) || 0);
  const runs = nextCronRuns(plan.cron_expr ?? "", 2, new Date(since));
  if (runs) return runs[1]?.getTime() ?? Number.POSITIVE_INFINITY;
  // A time that only the control plane can read: its next runs tell how often.
  const gap = shortestGap(plan.next_runs.map(timestampMillis));
  return gap === null ? Number.POSITIVE_INFINITY : since + 2 * gap;
}

function shortestGap(runs: readonly number[]): number | null {
  const gaps = runs
    .slice(1)
    .map((run, index) => run - runs[index])
    .filter((gap) => gap > 0);
  return gaps.length > 0 ? Math.min(...gaps) : null;
}

export function fileOf(
  backup: Pick<BackupRequestRecord, "artifact_id" | "client_id">,
  files: ReadonlyMap<string, BackupArtifactRecord>,
): BackupArtifactRecord | null {
  const file = backup.artifact_id ? files.get(backup.artifact_id) : null;
  return file?.client_id === backup.client_id ? file : null;
}

/** The file is stored and its content can be read. */
export function fileIsUsable(
  file: Pick<BackupArtifactRecord, "content_available" | "status"> | null,
): boolean {
  return Boolean(file?.content_available && file.status === "active");
}

function backupIsRestorable(
  backup: BackupRequestRecord,
  file: BackupArtifactRecord | null,
): boolean {
  return backup.status === "artifact_metadata_recorded" && fileIsUsable(file);
}

function backupFailed(backup: Pick<BackupRequestRecord, "status">): boolean {
  return (
    backup.status === "execution_failed" ||
    backup.status === "execution_canceled"
  );
}

/** Recovery from another job can supply a different point in time. The
 * request date still determines when the original attempt took place. */
export function backupTime(backup: BackupRequestRecord): string {
  return backup.artifact_output_at ?? backup.created_at;
}

function newest(
  backups: readonly BackupRequestRecord[],
  timeOf = (backup: BackupRequestRecord) => backup.created_at,
): BackupRequestRecord | null {
  return backups.reduce<BackupRequestRecord | null>(
    (latest, backup) =>
      !latest ||
      timestampMillis(timeOf(backup)) > timestampMillis(timeOf(latest))
        ? backup
        : latest,
    null,
  );
}

function groupBy<T>(
  items: readonly T[],
  key: (item: T) => string,
): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}

/* Summary ----------------------------------------------------------------------- */

export type ProtectionSummary = {
  attention: number;
  counts: Record<ProtectionCode, number>;
  protected: number;
  total: number;
};

export function summarizeProtection(
  protections: readonly ServerProtection[],
): ProtectionSummary {
  const counts: ProtectionSummary["counts"] = {
    last_failed: 0,
    late: 0,
    no_good_backup: 0,
    none: 0,
    protected: 0,
    unconfirmed: 0,
    unknown: 0,
  };
  for (const { code } of protections) counts[code] += 1;
  const good = counts.protected + counts.last_failed;
  return {
    attention: protections.length - counts.protected - counts.unknown,
    counts,
    protected: good,
    total: protections.length,
  };
}
