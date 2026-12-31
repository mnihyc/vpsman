import {
  auditServers,
  jobSentence,
  recordedName,
  requestedJobType,
  serverList,
  type AuditNames,
} from "../../auditSentence";
import { auditNumber, auditText } from "../../auditMetadata";
import {
  auditClientIds,
  personName,
  presentAudit,
  SCHEDULE_ACTOR,
  SYSTEM_ACTOR,
  type AuditOutcome,
} from "../../auditPresentation";
import {
  jobIsFinal,
  jobStatusLook,
  targetIsFinal,
  targetStatusLook,
} from "../../jobLabels";
import type { AuditLogRecord, JobHistoryRecord } from "../../types";
import type { TerminalSessionRecord } from "../../typesTerminal";
import { timestampMillis } from "../../utils";
import {
  terminalKey,
  terminalStateLook,
} from "../remote/terminal/sessionModel";
import { isBackgroundStep } from "../jobs/jobQuery";

/* Kinds of activity --------------------------------------------------------- */

export type ActivityType =
  | "all"
  | "jobs"
  | "servers"
  | "settings"
  | "sign-ins"
  | "team"
  | "terminal";

type TypeRule = {
  /** Which entries belong here, by the start of their action. */
  actions: readonly string[];
  label: string;
  /**
   * What to search the control plane for, so that old entries are found even
   * though only the newest are loaded. One request each.
   */
  searches: readonly string[];
};

const TYPE_RULES: Record<Exclude<ActivityType, "all">, TypeRule> = {
  jobs: {
    actions: ["job.", "schedule.due", "schedule.event"],
    label: "Jobs",
    // One entry per job; its results are read when somebody opens it.
    searches: [
      "job.dispatch_requested",
      "schedule.due",
      "job.approval",
      "job.cancel",
      "job.rollout",
    ],
  },
  servers: {
    actions: [
      "agent",
      "backup.",
      "client_key.",
      "fleet.alert_state",
      "fleet_alert.",
      "migration.",
      "restore.",
    ],
    label: "Servers",
    searches: ["agent.", "agent_identity", "agent_update", "client_key"],
  },
  settings: {
    actions: [
      "backup_policy.",
      "command_template.",
      "configuration_",
      "fleet",
      "history_retention.",
      "monitoring_share.",
      "network",
      "ping_target.",
      "runtime_config",
      "schedule.",
      "suite_config.",
      "webhook",
    ],
    label: "Settings",
    searches: [],
  },
  "sign-ins": {
    actions: ["operator_auth.", "operator_session.", "privilege."],
    label: "Sign-ins",
    searches: ["operator_auth", "operator_session", "privilege.unlock"],
  },
  team: {
    actions: ["operator.", "operator_totp."],
    label: "Team",
    searches: ["operator.", "operator_totp"],
  },
  terminal: {
    actions: ["terminal."],
    label: "Terminal",
    searches: ["terminal."],
  },
};

export const ACTIVITY_TYPES: ReadonlyArray<{
  label: string;
  value: ActivityType;
}> = [
  { label: "All", value: "all" },
  ...(
    ["jobs", "terminal", "servers", "sign-ins", "team", "settings"] as const
  ).map((value) => ({ label: TYPE_RULES[value].label, value })),
];

export function isActivityType(value: string | null): value is ActivityType {
  return ACTIVITY_TYPES.some((type) => type.value === value);
}

export function matchesType(entry: ActivityEntry, type: ActivityType): boolean {
  if (type === "all") return true;
  if (entry.kind === "terminal") return type === "terminal";
  const { action } = entry.lead;
  // "Schedule started its job" belongs to the jobs, not to the settings.
  const owner = (
    Object.keys(TYPE_RULES) as Array<keyof typeof TYPE_RULES>
  ).find((candidate) =>
    TYPE_RULES[candidate].actions.some((start) => action.startsWith(start)),
  );
  return owner === type;
}

/* Filters ------------------------------------------------------------------- */

export type ActivityFilters = {
  /** Calendar days in the operator's time zone, "2026-12-29", or empty. */
  from: string;
  ip: string;
  /** A person's id, a fixed actor such as "System", or PEOPLE_ONLY. */
  person: string;
  result: "" | "problem";
  server: string;
  session: string;
  to: string;
};

export const NO_FILTERS: ActivityFilters = {
  from: "",
  ip: "",
  person: "",
  result: "",
  server: "",
  session: "",
  to: "",
};

/** Leaves out what happened without anybody: servers, schedules, cleanups. */
export const PEOPLE_ONLY = "people";
const BY_ITSELF = new Set([SCHEDULE_ACTOR, SYSTEM_ACTOR]);

/** Links open the log for one person, server or session: "person:<id>". */
export function filtersFromTab(tab: string | null): ActivityFilters | null {
  const [kind, ...rest] = (tab ?? "").split(":");
  if (kind === "terminal") {
    const [session, ...client] = rest;
    const server = client.join(":");
    return server && session ? { ...NO_FILTERS, server, session } : null;
  }
  const value = rest.join(":");
  return value && ["person", "server", "session"].includes(kind)
    ? { ...NO_FILTERS, [kind]: value }
    : null;
}

/** What the control plane is asked for besides the newest entries. */
export function searchesFor(
  type: ActivityType,
  filters: ActivityFilters,
): readonly string[] {
  // One person or server is the narrower question; the type then filters it.
  if (filters.session && UUID.test(filters.session)) return [filters.session];
  if (filters.person && UUID.test(filters.person)) return [filters.person];
  if (filters.server) {
    // Terminals are recorded under an address of their own. Requests of jobs
    // name their servers only inside; the results of each server are found.
    return [`client:${filters.server}`, `terminal:${filters.server}:`];
  }
  return type === "all" ? [] : TYPE_RULES[type].searches;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function matchesFilters(
  entry: ActivityEntry,
  filters: ActivityFilters,
  timeZone: string | null,
): boolean {
  if (
    filters.person === PEOPLE_ONLY
      ? BY_ITSELF.has(entry.personKey)
      : filters.person && entry.personKey !== filters.person
  ) {
    return false;
  }
  if (filters.server && !entry.clientIds.includes(filters.server)) return false;
  if (filters.result === "problem" && !isProblem(entry)) return false;
  if (
    filters.ip &&
    !entry.audits.some((audit) =>
      presentAudit(audit).sourceIp?.includes(filters.ip.trim()),
    )
  ) {
    return false;
  }
  if (
    filters.session &&
    !entry.audits.some((audit) =>
      presentAudit(audit).references.some(
        (reference) =>
          reference.kind !== "job" &&
          reference.kind !== "schedule" &&
          reference.id.startsWith(filters.session.trim()),
      ),
    )
  ) {
    return false;
  }
  if (filters.from || filters.to) {
    const day = calendarDay(entry.at, timeZone);
    if (filters.from && day < filters.from) return false;
    if (filters.to && day > filters.to) return false;
  }
  return true;
}

/** Every word has to occur somewhere in the entry, names included. */
export function matchesText(
  entry: ActivityEntry,
  text: string,
  names: AuditNames,
): boolean {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = [
    entry.person,
    entry.what,
    entry.outcome?.label,
    ...entry.clientIds.flatMap((id) => [id, names.server(id)]),
    ...entry.audits.flatMap((audit) => [
      audit.id,
      audit.action,
      audit.target,
      audit.actor_id,
      audit.command_hash,
      JSON.stringify(audit.metadata),
    ]),
  ]
    .filter(Boolean)
    .join("\n")
    .toLowerCase();
  return words.every((word) => haystack.includes(word));
}

/** Everybody in these entries, by name. */
export function peopleIn(
  entries: readonly ActivityEntry[],
): Array<[key: string, person: string]> {
  return [
    ...new Map(entries.map((entry) => [entry.personKey, entry.person])),
  ].sort(([, left], [, right]) => left.localeCompare(right));
}

function isProblem(entry: ActivityEntry): boolean {
  return entry.outcome?.tone === "bad" || entry.outcome?.tone === "warn";
}

/* Entries: one line for everything that belongs together -------------------- */

export type ActivityEntry = {
  /** When it began, except for repeated failures: the last attempt. */
  at: string;
  /** The log entries behind this line, newest first. */
  audits: AuditLogRecord[];
  /** A step on the way to something else, such as a part of an upload. */
  background: boolean;
  clientIds: string[];
  /** A quiet second fact, such as how long a terminal was used. */
  detail: string | null;
  /** Of the entry that stands for the line; also its address. */
  id: string;
  kind: "event" | "failed-sign-ins" | "job" | "terminal";
  lead: AuditLogRecord;
  outcome: AuditOutcome | null;
  person: string;
  personKey: string;
  what: string;
};

const HOUR_MS = 3_600_000;

/**
 * Turns the raw log into lines, newest first: a job with the results of all
 * its servers, a terminal with everything typed in it, and a series of equal
 * failed sign-ins are one line each.
 */
export function activityEntries(
  log: readonly AuditLogRecord[],
  jobs: ReadonlyMap<string, JobHistoryRecord>,
  terminals: ReadonlyMap<string, TerminalSessionRecord>,
  names: AuditNames,
  /** The log of one server gives the result there, not that of the job. */
  clientId: string | null,
): ActivityEntry[] {
  // The rows come from several requests, each with its own order.
  const audits = newestFirst(log, (audit) => audit.created_at);
  const terminalOfJob = new Map<string, string>();
  for (const terminal of terminals.values())
    terminalOfJob.set(terminal.job_id, terminalKey(terminal));
  for (const audit of audits) {
    const terminal = auditTerminalKey(audit);
    const job = auditText(audit, "job_id");
    if (terminal && job) terminalOfJob.set(job, terminal);
  }
  const groups = new Map<string, AuditLogRecord[]>();
  const openFailures = new Map<string, { at: number; key: string }>();
  for (const audit of audits) {
    let key = groupKey(audit, terminalOfJob) ?? `event:${audit.id}`;
    if (key.startsWith("failed:")) {
      // Equal attempts count as one series while they follow within an hour.
      const at = timestampMillis(audit.created_at);
      const series = openFailures.get(key);
      const next =
        series && series.at - at <= HOUR_MS ? series.key : `${key}:${audit.id}`;
      openFailures.set(key, { at, key: next });
      key = next;
    }
    const group = groups.get(key);
    if (group) group.push(audit);
    else groups.set(key, [audit]);
  }
  const entries = [...groups].map(([key, group]) => {
    if (key.startsWith("job:")) {
      const job = jobs.get(key.slice("job:".length));
      return jobEntry(group, job, names, clientId);
    }
    if (key.startsWith("terminal:"))
      return terminalEntry(
        group,
        names,
        terminals.get(key.slice("terminal:".length)),
      );
    if (key.startsWith("failed:") && group.length > 1) {
      return failedSignIns(group, names);
    }
    return eventEntry(group[0], names);
  });
  return newestFirst(entries, (entry) => entry.at);
}

function newestFirst<T>(rows: readonly T[], timeOf: (row: T) => string): T[] {
  return rows
    .map((row) => ({ row, time: timestampMillis(timeOf(row)) }))
    .sort((left, right) => right.time - left.time)
    .map(({ row }) => row);
}

/** What a schedule writes when it has started a job. */
const SCHEDULED_RUNS = new Set([
  "schedule.due_materialized",
  "schedule.event_dispatched",
]);

function auditTerminalKey(audit: AuditLogRecord): string | null {
  const session_id = auditText(audit, "terminal_session_id");
  if (!session_id) return null;
  const client_id =
    auditText(audit, "client_id") ??
    (audit.target.startsWith("terminal:") &&
    audit.target.endsWith(":" + session_id)
      ? audit.target.slice("terminal:".length, -1 - session_id.length)
      : auditClientIds(audit)[0]);
  return client_id ? terminalKey({ client_id, session_id }) : null;
}

function groupKey(
  audit: AuditLogRecord,
  terminalOfJob: ReadonlyMap<string, string>,
): string | null {
  if (audit.action.startsWith("terminal.")) {
    const job = auditText(audit, "job_id");
    const terminal = auditTerminalKey(audit) ?? (job && terminalOfJob.get(job));
    return terminal ? `terminal:${terminal}` : null;
  }
  if (audit.action.startsWith("job.") || SCHEDULED_RUNS.has(audit.action)) {
    const job = auditText(audit, "job_id");
    if (!job) return null;
    // A terminal is opened by a job; both are the same thing to a person.
    const terminal = terminalOfJob.get(job);
    return terminal ? `terminal:${terminal}` : `job:${job}`;
  }
  if (
    audit.action === "operator_auth.login_failure" ||
    audit.action === "operator_auth.login_throttled"
  ) {
    return `failed:${JSON.stringify([
      auditText(audit, "attempted_username"),
      auditText(audit, "remote_ip"),
      audit.action,
      auditText(audit, "reason"),
    ])}`;
  }
  return null;
}

function eventEntry(audit: AuditLogRecord, names: AuditNames): ActivityEntry {
  return entryOf(audit, [audit], names, "event");
}

function entryOf(
  lead: AuditLogRecord,
  audits: AuditLogRecord[],
  names: AuditNames,
  kind: ActivityEntry["kind"],
): ActivityEntry {
  const presentation = presentAudit(lead, names);
  return {
    at: lead.created_at,
    audits,
    background: false,
    // As the request names them, then any that only appear in results.
    clientIds: [...new Set([lead, ...audits].flatMap(auditClientIds))],
    detail: null,
    id: lead.id,
    kind,
    lead,
    outcome: presentation.outcome,
    person: presentation.actor,
    personKey: presentation.actorId ?? presentation.actor,
    what: presentation.what,
  };
}

const isResult = (audit: AuditLogRecord) =>
  audit.action === "job.target_result";

/** When the oldest result of a job on this server was written. */
export function oldestResult(
  log: readonly AuditLogRecord[],
  clientId: string,
): string | null {
  const results = log.filter(
    (audit) => isResult(audit) && auditClientIds(audit).includes(clientId),
  );
  const [oldest] = newestFirst(results, (audit) => audit.created_at).slice(-1);
  return oldest?.created_at ?? null;
}

/** Read the target outcome itself. An accepted dispatch is not a successful
 * execution, and canceling a target is different from an execution failure. */
export function recordedResult(audit: AuditLogRecord): AuditOutcome | null {
  if (isResult(audit)) {
    const status = auditText(audit, "status") ?? auditText(audit, "result");
    if (status && targetIsFinal(status)) return targetStatusLook(status);
  }
  return presentAudit(audit).outcome;
}

/** One latest result per target. The original audit events remain in Details. */
function targetResults(
  audits: readonly AuditLogRecord[],
  clientId: string | null,
) {
  const byServer = new Map<string, AuditLogRecord>();
  for (const audit of audits) {
    if (!isResult(audit)) continue;
    const id = auditText(audit, "client_id") ?? auditClientIds(audit)[0];
    if (clientId && id !== clientId) continue;
    const key = id ?? audit.id;
    if (!byServer.has(key)) byServer.set(key, audit);
  }
  return [...byServer.values()];
}

/** A missing result in a filtered or paged log says nothing about whether
 * one particular server succeeded. Show known partial counts as such. */
function jobOutcome(
  results: AuditLogRecord[],
  total: number | null,
  job: JobHistoryRecord | undefined,
  singleServer: boolean,
  request: AuditOutcome | null,
): AuditOutcome | null {
  if (results.length === 1 && (singleServer || total === 1))
    return recordedResult(results[0]);
  if (singleServer && total !== 1)
    return job && !jobIsFinal(job.status)
      ? jobStatusLook(job.status)
      : { label: "No result recorded", tone: "off" };
  let failed = 0,
    stopped = 0,
    skipped = 0,
    succeeded = 0;
  for (const result of results) {
    const status = auditText(result, "status") ?? auditText(result, "result");
    if (
      status === "canceled" ||
      status === "cancelled" ||
      status === "execution_canceled"
    )
      stopped++;
    else if (status === "skipped") skipped++;
    else if (status === "completed") succeeded++;
    else {
      const outcome = recordedResult(result);
      if (outcome?.tone === "bad" || outcome?.tone === "warn") failed++;
    }
  }
  const parts = [
    failed && [failed, "failed"],
    stopped && [stopped, "stopped"],
    skipped && [skipped, "skipped"],
  ].filter((part): part is [number, string] => !!part);
  if (parts.length) {
    return {
      label: parts
        .map(
          ([count, action]) =>
            `${count}${parts.length === 1 && total !== null && total > count ? ` of ${total}` : ""} ${action}`,
        )
        .join(", "),
      tone: failed ? (failed === total ? "bad" : "warn") : "off",
    };
  }
  if (job) return jobStatusLook(job.status);
  if (succeeded && succeeded === total) return targetStatusLook("completed");
  if (succeeded)
    return {
      label:
        total && total > succeeded
          ? `${succeeded} of ${total} succeeded`
          : `${succeeded} succeeded`,
      tone: "off",
    };
  return request;
}

/** Entries that say what the job is; the last three were never started. */
const REQUESTS = new Set([
  "job.dispatch_requested",
  "schedule.due_materialized",
  "job.failed",
  "job.rejected",
  "job.skipped",
]);

function jobEntry(
  audits: AuditLogRecord[],
  job: JobHistoryRecord | undefined,
  names: AuditNames,
  clientId: string | null,
): ActivityEntry {
  const request = audits.find((audit) => REQUESTS.has(audit.action));
  const lead = request ?? audits[audits.length - 1];
  const entry = entryOf(lead, audits, names, "job");
  const results = targetResults(audits, clientId);
  const total =
    job?.target_count ??
    (request
      ? auditNumber(request, "target_count") ||
        auditClientIds(request).length ||
        null
      : null);
  if (!request && job) {
    // Only results are loaded; the job itself still says what it was.
    entry.what = jobSentence(
      job.command_type,
      serverList(entry.clientIds, job.target_count, names),
    );
    entry.at = job.created_at;
    const scheduleId = job.source_schedule_id;
    const starter = scheduleId ? null : job.actor_id;
    entry.personKey = starter ?? (scheduleId ? SCHEDULE_ACTOR : SYSTEM_ACTOR);
    entry.person = starter ? personName(starter, names) : entry.personKey;
    entry.detail = scheduleDetail(
      scheduleId && names.object(`schedule:${scheduleId}`),
    );
  } else if (!request && lead.action === "job.target_result") {
    // A result is written by the control plane, which did not start the job.
    entry.what = `Job on ${serverList(entry.clientIds, null, names) ?? "a server"}`;
    entry.person = "Unknown";
    entry.personKey = "Unknown";
  }
  if (request?.action === "schedule.due_materialized") {
    entry.detail = scheduleDetail(recordedName(request));
  }
  entry.outcome = jobOutcome(
    results,
    total,
    job,
    clientId !== null,
    entry.outcome,
  );
  const status =
    clientId && results[0] ? auditText(results[0], "status") : job?.status;
  const type = (request && requestedJobType(request)) ?? job?.command_type;
  entry.background =
    type !== undefined &&
    isBackgroundStep({
      command_type: type,
      // The answers of the servers may be newer than what is known of the job.
      status: isProblem(entry) ? "failed" : (status ?? "completed"),
    });
  return entry;
}

function scheduleDetail(name: string | null): string | null {
  return name && `schedule ${name}`;
}

function terminalEntry(
  audits: AuditLogRecord[],
  names: AuditNames,
  session: TerminalSessionRecord | undefined,
): ActivityEntry {
  const first = audits[audits.length - 1];
  // The person who typed, not the job that opened it, if both are known.
  const lead =
    audits.find((audit) => audit.action.startsWith("terminal.")) ?? first;
  const entry = entryOf(lead, audits, names, "terminal");
  const minutes = Math.round(
    (timestampMillis(audits[0].created_at) -
      timestampMillis(first.created_at)) /
      60_000,
  );
  return {
    ...entry,
    at: first.created_at,
    detail: minutes > 0 ? `${minutes} min` : null,
    outcome: entry.outcome ?? (session ? terminalStateLook(session) : null),
    what: `Terminal on ${auditServers(lead, names) ?? "a server"}`,
  };
}

function failedSignIns(
  audits: AuditLogRecord[],
  names: AuditNames,
): ActivityEntry {
  const entry = entryOf(audits[0], audits, names, "failed-sign-ins");
  return { ...entry, detail: `${audits.length} times` };
}

/* Days ---------------------------------------------------------------------- */

/** "2026-12-29" as seen in the operator's time zone, so it sorts as text. */
export function calendarDay(value: string, timeZone: string | null): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    ...(timeZone ? { timeZone } : {}),
  }).formatToParts(new Date(timestampMillis(value)));
  const part = (type: string) =>
    parts.find((candidate) => candidate.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** "Today", "Yesterday", or the date with its weekday. */
export function dayLabel(
  day: string,
  timeZone: string | null,
  now = new Date(),
): string {
  const today = calendarDay(now.toISOString(), timeZone);
  if (day === today) return "Today";
  const noon = new Date(`${today}T12:00:00Z`);
  noon.setUTCDate(noon.getUTCDate() - 1);
  if (day === noon.toISOString().slice(0, 10)) return "Yesterday";
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
    weekday: "long",
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
  });
}

/** "May 31", with the year when it is not this one. */
export function shortDay(day: string, now = new Date()): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
    ...(day.slice(0, 4) === String(now.getFullYear())
      ? {}
      : { year: "numeric" }),
  });
}
