import { scheduleEventExpressionValidationMessage } from "../eventExpression";
import {
  alertEventArgvTemplateHashHex,
  buildPrivilegeAssertion,
  canonicalSchedulePrivilegeIntent,
  operationPayloadHashHex,
  type PrivilegeAssertion,
  type PrivilegeMaterial,
  type SchedulePrivilegeIntentInput,
} from "../privilege";
import { jobTimeoutProblem, reviewedJobTimeout } from "../jobMaxTimeout";
import {
  carryText,
  isCarried,
  scriptProblem,
  type CarriedText,
} from "../shellScript";
import { commandLine } from "../operationText";
import { commandTypeOf } from "../runRequest";
import type {
  BulkResolveResponse,
  CommandTemplateRecord,
  CreateScheduleRequest,
  EventScheduleTemplatePreviewRequest,
  EventScheduleTemplatePreviewResponse,
  JobOperation,
  JobTargetSelection,
  ScheduleRecord,
  ScheduleRunOn,
  ScheduleTriggerKind,
  UpdateScheduleRequest,
} from "../types";
import {
  alertCommandProblem,
  alertPreviewProblem,
  NOTHING_ARGV,
} from "./alertCommand";
import { hasCronShape } from "./cadence";
import { parseCommand, scheduleProgram } from "./whatRuns";

/** What the schedule form holds, exactly as typed. */
export type ScheduleDraft = {
  /** What was taken along between the command and the script. */
  carried: CarriedText | null;
  command: string;
  script: string;
  terminal: boolean;
  cron: string;
  enabled: boolean;
  eventExpression: string;
  maxFailures: number;
  missedRuns: "run_all_limited" | "run_once" | "skip_missed";
  missedRunsLimit: number;
  name: string;
  /** Edits only: save the servers that match now although the choice is the same. */
  refreshServers: boolean;
  retryDelaySecs: number;
  /** For alerts: only the server that raised it, or every chosen server. */
  runOn: ScheduleRunOn;
  /** The expression the server picker writes. */
  servers: string;
  templateId: string;
  /** A schedule uses a copy of the exact template chosen, including one
   * outside the recent page. Background refreshes must not change it. */
  template?: CommandTemplateRecord;
  /** Null: the default of the control plane. */
  timeLimitSecs: number | null;
  trigger: ScheduleTriggerKind;
  /** "keep" leaves a saved operation that is not a plain command as it is. */
  what: "command" | "script" | "keep" | "nothing" | "template";
  /** What was chosen for the other trigger, which has other choices. */
  whatFor: Partial<Record<ScheduleTriggerKind, ScheduleDraft["what"]>>;
};

/** `max_failures` of a schedule that keeps running however often it fails. */
export const NEVER_PAUSE = -1;

export const NEW_SCHEDULE: ScheduleDraft = {
  carried: null,
  command: "",
  script: "",
  terminal: false,
  cron: "0 * * * *",
  // The review says when the first run is, before anything is saved.
  enabled: true,
  eventExpression: "alert.triggered",
  maxFailures: NEVER_PAUSE,
  missedRuns: "skip_missed",
  missedRunsLimit: 1,
  name: "",
  refreshServers: false,
  retryDelaySecs: 300,
  runOn: "triggered_only",
  servers: "",
  templateId: "",
  timeLimitSecs: null,
  trigger: "cron",
  what: "command",
  whatFor: {},
};

/* Switching ------------------------------------------------------------------- */

const CHOICES: Record<
  ScheduleTriggerKind,
  ReadonlySet<ScheduleDraft["what"]>
> = {
  cron: new Set(["command", "keep", "script", "template"] as const),
  event: new Set(["command", "nothing", "template"] as const),
};

/**
 * Another way to say what runs. The text is taken along: that of the command
 * into the script and back, and that of the chosen saved command into either.
 */
export function withWhat(
  draft: ScheduleDraft,
  what: ScheduleDraft["what"],
  saved?: CommandTemplateRecord,
): Partial<ScheduleDraft> {
  if (what !== "command" && what !== "script") return { what };
  const operation = draft.what === "template" ? saved?.operation : undefined;
  const { carried, command, script } = carryText(
    draft,
    what,
    operation ? (scheduleProgram(operation) ?? undefined) : undefined,
  );
  return {
    carried,
    command,
    script,
    what,
    ...(operation?.type === "shell" &&
      isCarried({ carried, command, script }, "command") && {
        terminal: operation.pty,
      }),
  };
}

/** Another trigger. What only one of them can run is there again with it. */
export function withTrigger(
  draft: ScheduleDraft,
  trigger: ScheduleTriggerKind,
): Partial<ScheduleDraft> {
  if (draft.trigger === trigger) return {};
  const what =
    draft.whatFor[trigger] ??
    (CHOICES[trigger].has(draft.what) ? draft.what : "command");
  return {
    ...(what === draft.what ? {} : withWhat(draft, what)),
    trigger,
    whatFor: { ...draft.whatFor, [draft.trigger]: draft.what },
  };
}

/** Whether something was entered or chosen, apart from looking around. */
export function draftChanged(
  draft: ScheduleDraft,
  start: ScheduleDraft,
): boolean {
  const own = ({ carried, whatFor: _whatFor, ...rest }: ScheduleDraft) =>
    JSON.stringify({
      ...rest,
      ...(carried &&
        isCarried({ ...rest, carried }, carried.into) && {
          [carried.into]: start[carried.into],
        }),
    });
  return own(draft) !== own(start);
}

export function draftFromSchedule(schedule: ScheduleRecord): ScheduleDraft {
  const event = schedule.trigger_kind === "event";
  const plainCommand =
    !event && schedule.operation?.type === "shell"
      ? schedule.operation.argv
      : null;
  const argv = event ? schedule.event_argv_template : plainCommand;
  return {
    carried: null,
    command: argv ? commandLine(argv) : "",
    script:
      !event && schedule.operation?.type === "shell_script"
        ? schedule.operation.script
        : "",
    terminal:
      !event && schedule.operation?.type === "shell" && schedule.operation.pty,
    cron: schedule.cron_expr ?? NEW_SCHEDULE.cron,
    enabled: schedule.enabled,
    eventExpression: schedule.event_expression ?? NEW_SCHEDULE.eventExpression,
    maxFailures: schedule.max_failures,
    missedRuns: missedRunsOf(schedule.catch_up_policy),
    missedRunsLimit: schedule.catch_up_limit ?? 1,
    name: schedule.name,
    refreshServers: false,
    retryDelaySecs: schedule.retry_delay_secs ?? NEW_SCHEDULE.retryDelaySecs,
    runOn: event ? schedule.run_on : NEW_SCHEDULE.runOn,
    servers: schedule.selector_expression,
    templateId: "",
    timeLimitSecs: schedule.max_timeout_secs ?? null,
    trigger: schedule.trigger_kind,
    what: argv
      ? "command"
      : event
        ? "nothing"
        : schedule.operation?.type === "shell_script"
          ? "script"
          : schedule.operation
            ? "keep"
            : "command",
    whatFor: {},
  };
}

export function missedRunsOf(
  policy: string | null,
): ScheduleDraft["missedRuns"] {
  return policy === "run_once" || policy === "run_all_limited"
    ? policy
    : "skip_missed";
}

/* What it starts ------------------------------------------------------------- */

type DraftWhat = {
  /** The command of an alert schedule; null: do nothing. */
  eventArgv: string[] | null;
  operation: JobOperation | null;
  problem: string | null;
};

export function draftWhat(
  draft: Pick<
    ScheduleDraft,
    | "command"
    | "script"
    | "terminal"
    | "templateId"
    | "template"
    | "trigger"
    | "what"
  >,
  templates: readonly CommandTemplateRecord[],
  /** What the edited or copied schedule runs, for "keep". */
  kept: JobOperation | null,
): DraftWhat {
  const none = (problem: string): DraftWhat => ({
    eventArgv: null,
    operation: null,
    problem,
  });
  const event = draft.trigger === "event";
  if (draft.what === "nothing") {
    return event
      ? { eventArgv: null, operation: null, problem: null }
      : none("Choose what to run");
  }
  if (draft.what === "script") {
    if (event) return none("An alert can only start a program with arguments");
    const error = scriptProblem(draft.script);
    return error
      ? none(error)
      : {
          eventArgv: null,
          operation: { type: "shell_script", script: draft.script },
          problem: null,
        };
  }
  if (draft.what === "keep") {
    if (event) return none("An alert can only start a command");
    return kept
      ? { eventArgv: null, operation: kept, problem: null }
      : none("The saved command cannot be read. Choose what to run");
  }
  if (draft.what === "template") {
    const template =
      draft.template?.id === draft.templateId
        ? draft.template
        : templates.find((item) => item.id === draft.templateId);
    if (!template) return none("Choose a saved command");
    if (!event) {
      return { eventArgv: null, operation: template.operation, problem: null };
    }
    if (template.operation.type !== "shell") {
      return none(
        "An alert can only start a program with arguments, not a script or another kind of job",
      );
    }
    if (template.operation.pty) {
      return none("An alert cannot start a command that needs a terminal");
    }
    const argv = template.operation.argv;
    return {
      eventArgv: argv,
      operation: null,
      problem: alertCommandProblem(argv),
    };
  }
  const parsed = parseCommand(draft.command);
  if (parsed.problem) return none(parsed.problem);
  if (parsed.argv.length === 0) return none("Enter a command");
  return event
    ? {
        eventArgv: parsed.argv,
        operation: null,
        problem: alertCommandProblem(parsed.argv),
      }
    : {
        eventArgv: null,
        operation: { type: "shell", argv: parsed.argv, pty: draft.terminal },
        problem: null,
      };
}

/* Checks ---------------------------------------------------------------------- */

/** What happens when runs are missed or fail. The same for backup plans. */
export type RunOptions = Pick<
  ScheduleDraft,
  "maxFailures" | "missedRuns" | "missedRunsLimit" | "retryDelaySecs"
>;

export type RunOptionProblems = Partial<
  Record<"failures" | "missedRuns" | "retry", string>
>;

/** Alert schedules neither catch up nor retry; a new alert starts a new run. */
export function runOptionProblems(
  options: RunOptions,
  trigger: ScheduleTriggerKind,
): RunOptionProblems {
  return {
    ...(trigger === "cron" &&
    options.missedRuns === "run_all_limited" &&
    !inRange(options.missedRunsLimit, 1, 25)
      ? { missedRuns: "Choose 1 to 25 runs" }
      : {}),
    ...(trigger === "cron" && !inRange(options.retryDelaySecs, 1, 86_400)
      ? { retry: "Choose 1 second to 1 day" }
      : {}),
    ...(inRange(options.maxFailures, -1, 100)
      ? {}
      : { failures: "Choose 1 to 101 failed runs" }),
  };
}

type ScheduleDraftProblems = RunOptionProblems &
  Partial<Record<"name" | "servers" | "timeLimit" | "what" | "when", string>>;

export function scheduleDraftProblems(
  draft: ScheduleDraft,
  context: {
    kept: JobOperation | null;
    mayUseAlerts: boolean;
    /** What is wrong with the chosen servers, from the picker. */
    serversProblem: string | null;
    templates: readonly CommandTemplateRecord[];
  },
): ScheduleDraftProblems {
  const problems: ScheduleDraftProblems = runOptionProblems(
    draft,
    draft.trigger,
  );
  const name = nameProblem(draft.name);
  if (name) problems.name = name;
  const { problem: what } = draftWhat(draft, context.templates, context.kept);
  if (what) problems.what = what;
  if (draft.trigger === "event") {
    const when = context.mayUseAlerts
      ? scheduleEventExpressionValidationMessage(draft.eventExpression)
      : ALERT_PERMISSION_TEXT;
    if (when) problems.when = when;
  } else {
    const when = cronProblem(draft.cron);
    if (when) problems.when = when;
  }
  if (context.serversProblem) problems.servers = context.serversProblem;
  const limitProblem = jobTimeoutProblem(draft.timeLimitSecs);
  if (limitProblem) problems.timeLimit = limitProblem;
  return problems;
}

export const ALERT_PERMISSION_TEXT =
  "Your account may not create schedules that react to alerts. It needs permission to read servers and backups and to change jobs and schedules";

export function nameProblem(name: string): string | null {
  if (!name.trim()) return "Enter a name";
  return new TextEncoder().encode(name.trim()).length > 120
    ? "Use a shorter name (at most 120 characters)"
    : null;
}

/** Only the shape is checked here; the control plane validates the rest. */
export function cronProblem(cron: string): string | null {
  return hasCronShape(cron)
    ? null
    : "A cron expression has five parts: minute, hour, day of month, month, day of week";
}

export function inRange(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

/* Freezing -------------------------------------------------------------------- */

/** The reviewed values. Exactly these are signed and sent, nothing newer. */
export type ScheduleSnapshot = {
  catchUpLimit: number | null;
  catchUpPolicy: string | null;
  commandType: string;
  cronExpr: string | null;
  enabled: boolean;
  eventArgvTemplate: string[] | null;
  eventExpression: string | null;
  eventPreview: EventScheduleTemplatePreviewResponse | null;
  /** What the edited schedule looked like when it was opened. */
  expected: {
    definitionRevision: number;
    selectorExpression: string;
    targetClientIds: string[];
  } | null;
  maxFailures: number;
  maxTimeoutSecs: number | null;
  name: string;
  operation: JobOperation | null;
  retryDelaySecs: number | null;
  runOn: ScheduleRunOn;
  scheduleId: string | null;
  selectorExpression: string;
  targetClientIds: string[];
  triggerKind: ScheduleTriggerKind;
};

type ResolveServers = (
  selection: JobTargetSelection,
) => Promise<BulkResolveResponse>;

type SavedServers = Pick<
  ScheduleRecord,
  "selector_expression" | "target_client_ids"
>;

/** True while an edit leaves the choice of servers as it was saved. */
export function keepsSavedServers(
  draft: Pick<ScheduleDraft, "refreshServers" | "servers">,
  base: SavedServers | null,
): boolean {
  return (
    base !== null &&
    !draft.refreshServers &&
    base.selector_expression.trim() === draft.servers.trim()
  );
}

/**
 * The servers to save with a schedule or a backup plan. An edit that leaves
 * the choice as it is keeps the saved list; it never picks up servers that
 * were added or retagged since unless the operator asked for it.
 */
export async function serversToSave(
  draft: Pick<ScheduleDraft, "refreshServers" | "servers">,
  base: SavedServers | null,
  resolveServers: ResolveServers,
): Promise<string[]> {
  const selectorExpression = draft.servers.trim();
  if (base && keepsSavedServers(draft, base)) {
    return [...base.target_client_ids];
  }
  const response = await resolveServers({
    selector_expression: selectorExpression,
  });
  return response.targets.map((server) => server.id);
}

export async function freezeSchedule(
  draft: ScheduleDraft,
  context: {
    /** The schedule being changed, as it was when it was opened. */
    base: ScheduleRecord | null;
    kept: JobOperation | null;
    previewAlertCommand: (
      request: EventScheduleTemplatePreviewRequest,
    ) => Promise<EventScheduleTemplatePreviewResponse>;
    resolveServers: ResolveServers;
    templates: readonly CommandTemplateRecord[];
  },
): Promise<ScheduleSnapshot> {
  const { base } = context;
  const event = draft.trigger === "event";
  const { eventArgv, operation, problem } = draftWhat(
    draft,
    context.templates,
    context.kept,
  );
  if (problem) throw new Error(problem);
  const selectorExpression = draft.servers.trim();
  if (!selectorExpression) throw new Error("Choose at least one server");
  const eventExpression = event ? draft.eventExpression.trim() : null;
  const [targetClientIds, eventPreview] = await Promise.all([
    serversToSave(draft, base, context.resolveServers),
    event
      ? context.previewAlertCommand({
          event_expression: draft.eventExpression.trim(),
          event_argv_template: eventArgv,
        })
      : null,
  ]);
  if (targetClientIds.length === 0) {
    throw new Error("No server matches this choice");
  }
  const previewProblem = eventPreview && alertPreviewProblem(eventPreview);
  if (previewProblem) throw new Error(previewProblem);
  return {
    catchUpLimit: event ? null : clampInteger(draft.missedRunsLimit, 1, 25),
    catchUpPolicy: event ? null : draft.missedRuns,
    commandType: operation ? commandTypeOf(operation) : "shell",
    cronExpr: event ? null : draft.cron.trim(),
    enabled: draft.enabled,
    eventArgvTemplate: event ? eventArgv : null,
    eventExpression,
    eventPreview,
    expected: base && {
      definitionRevision: base.definition_revision,
      selectorExpression: base.selector_expression,
      targetClientIds: base.target_client_ids,
    },
    maxFailures: clampInteger(draft.maxFailures, -1, 100),
    maxTimeoutSecs:
      draft.timeLimitSecs === null
        ? null
        : reviewedJobTimeout(draft.timeLimitSecs),
    name: draft.name.trim(),
    operation,
    retryDelaySecs: event
      ? null
      : clampInteger(draft.retryDelaySecs, 1, 86_400),
    runOn: event ? draft.runOn : "all_at_once",
    scheduleId: base?.id ?? null,
    selectorExpression,
    targetClientIds,
    triggerKind: draft.trigger,
  };
}

export function clampInteger(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.trunc(Math.min(Math.max(value, min), max));
}

/* Signing and sending ---------------------------------------------------------- */

export function scheduleSaveIntent(
  snapshot: ScheduleSnapshot,
  operationPayloadHash: string,
): SchedulePrivilegeIntentInput {
  return {
    action: snapshot.scheduleId ? "schedule.update" : "schedule.create",
    scheduleId: snapshot.scheduleId,
    definitionRevision: snapshot.expected?.definitionRevision ?? null,
    name: snapshot.name,
    commandType: snapshot.commandType,
    operationPayloadHash,
    selectorExpression: snapshot.selectorExpression,
    resolvedTargets: snapshot.targetClientIds,
    triggerKind: snapshot.triggerKind,
    runOn: snapshot.runOn,
    cronExpr: snapshot.cronExpr,
    timezone: snapshot.triggerKind === "cron" ? "UTC" : null,
    eventExpression: snapshot.eventExpression,
    enabled: snapshot.enabled,
    catchUpPolicy: snapshot.catchUpPolicy,
    catchUpLimit: snapshot.catchUpLimit,
    retryDelaySecs: snapshot.retryDelaySecs,
    maxFailures: snapshot.maxFailures,
    maxTimeoutSecs: snapshot.maxTimeoutSecs,
    deferredUntil: null,
    deleted: false,
  };
}

export async function signScheduleSave(
  snapshot: ScheduleSnapshot,
  privilegeMaterial: PrivilegeMaterial,
): Promise<PrivilegeAssertion> {
  const operationHash = snapshot.operation
    ? await operationPayloadHashHex(snapshot.operation)
    : await alertEventArgvTemplateHashHex(snapshot.eventArgvTemplate);
  return buildPrivilegeAssertion({
    intent: canonicalSchedulePrivilegeIntent(
      scheduleSaveIntent(snapshot, operationHash),
    ),
    privilegeMaterial,
  });
}

export function createScheduleRequest(
  snapshot: ScheduleSnapshot,
  privilegeAssertion: PrivilegeAssertion,
): CreateScheduleRequest {
  return {
    name: snapshot.name,
    operation: snapshot.operation,
    event_argv_template: snapshot.eventArgvTemplate,
    selector_expression: snapshot.selectorExpression,
    target_client_ids: snapshot.targetClientIds,
    trigger_kind: snapshot.triggerKind,
    run_on: snapshot.runOn,
    cron_expr: snapshot.cronExpr,
    timezone: snapshot.triggerKind === "cron" ? "UTC" : null,
    event_expression: snapshot.eventExpression,
    enabled: snapshot.enabled,
    catch_up_policy: snapshot.catchUpPolicy,
    catch_up_limit: snapshot.catchUpLimit,
    retry_delay_secs: snapshot.retryDelaySecs,
    max_failures: snapshot.maxFailures,
    max_timeout_secs: snapshot.maxTimeoutSecs,
    confirmed: true,
    privilege_assertion: privilegeAssertion,
  };
}

export function updateScheduleRequest(
  snapshot: ScheduleSnapshot,
  privilegeAssertion: PrivilegeAssertion,
): UpdateScheduleRequest {
  if (!snapshot.expected) {
    throw new Error("Open the schedule again before saving it");
  }
  return {
    ...createScheduleRequest(snapshot, privilegeAssertion),
    expected_definition_revision: snapshot.expected.definitionRevision,
    expected_selector_expression: snapshot.expected.selectorExpression,
    expected_target_client_ids: snapshot.expected.targetClientIds,
  };
}

/** The operation as the job will carry it, for the review. */
export function snapshotOperation(snapshot: ScheduleSnapshot): JobOperation {
  return (
    snapshot.operation ?? {
      type: "shell",
      argv: snapshot.eventArgvTemplate ?? [...NOTHING_ARGV],
      pty: false,
    }
  );
}
