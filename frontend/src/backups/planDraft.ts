import {
  buildPrivilegeAssertion,
  canonicalSchedulePrivilegeIntent,
  operationPayloadHashHex,
  type PrivilegeAssertion,
  type PrivilegeMaterial,
  type SchedulePrivilegeIntentInput,
} from "../privilege";
import {
  clampInteger,
  cronProblem,
  inRange,
  missedRunsOf,
  nameProblem,
  NEW_SCHEDULE,
  runOptionProblems,
  serversToSave,
  type RunOptionProblems,
  type RunOptions,
  type ScheduleDraft,
} from "../schedules/scheduleDraft";
import { selectorExpressionForClientIds } from "../searchExpression";
import type {
  BackupPolicyRecord,
  BulkResolveResponse,
  CreateBackupPolicyRequest,
  JobOperation,
  JobTargetSelection,
  UpdateBackupPolicyRequest,
} from "../types";
import {
  backupOperation,
  NEW_BACKUP_SCOPE,
  scopeFromRecord,
  scopeProblem,
  type BackupScopeDraft,
} from "./backupScope";

/** What the backup plan form holds. A plan is a schedule that runs a backup. */
export type PlanDraft = Pick<
  ScheduleDraft,
  "cron" | "enabled" | "name" | "refreshServers" | "servers"
> &
  RunOptions & {
    keepDays: number;
    keepNewest: number;
    /** A note stored with the plan; it changes nothing. */
    label: string;
    scope: BackupScopeDraft;
  };

export const NEW_PLAN: PlanDraft = {
  cron: "0 3 * * *",
  enabled: true,
  keepDays: 30,
  keepNewest: 7,
  label: "",
  maxFailures: NEW_SCHEDULE.maxFailures,
  missedRuns: NEW_SCHEDULE.missedRuns,
  missedRunsLimit: NEW_SCHEDULE.missedRunsLimit,
  name: "",
  refreshServers: false,
  retryDelaySecs: NEW_SCHEDULE.retryDelaySecs,
  scope: NEW_BACKUP_SCOPE,
  servers: "",
};

export function draftFromPlan(plan: BackupPolicyRecord): PlanDraft {
  return {
    cron: plan.cron_expr,
    enabled: plan.enabled,
    keepDays: plan.retention_days,
    keepNewest: plan.keep_last,
    label: plan.rotation_generation ?? "",
    maxFailures: plan.max_failures,
    missedRuns: missedRunsOf(plan.catch_up_policy),
    missedRunsLimit: plan.catch_up_limit,
    name: plan.name,
    refreshServers: false,
    retryDelaySecs: plan.retry_delay_secs,
    scope: scopeFromRecord(plan),
    servers:
      plan.selector_expression.trim() ||
      selectorExpressionForClientIds(plan.target_client_ids),
  };
}

type PlanDraftProblems = RunOptionProblems &
  Partial<
    Record<
      | "keepDays"
      | "keepNewest"
      | "label"
      | "name"
      | "scope"
      | "servers"
      | "when",
      string
    >
  >;

export function planDraftProblems(
  draft: PlanDraft,
  serversProblem: string | null,
): PlanDraftProblems {
  const problems: PlanDraftProblems = runOptionProblems(draft, "cron");
  const name = nameProblem(draft.name);
  if (name) problems.name = name;
  const scope = scopeProblem(draft.scope);
  if (scope) problems.scope = scope;
  const when = cronProblem(draft.cron);
  if (when) problems.when = when;
  if (serversProblem) problems.servers = serversProblem;
  if (!inRange(draft.keepDays, 1, 3650)) {
    problems.keepDays = "Choose 1 to 3650 days";
  }
  if (!inRange(draft.keepNewest, 1, 1000)) {
    problems.keepNewest = "Choose 1 to 1000 backups";
  }
  if (draft.label.trim() && !/^[\w.:/-]{1,120}$/.test(draft.label.trim())) {
    problems.label = "Use letters, digits and - _ . : / only";
  }
  return problems;
}

type PlanBody = Omit<
  UpdateBackupPolicyRequest,
  | "expected_definition_revision"
  | "expected_selector_expression"
  | "expected_target_client_ids"
  | "privilege_assertion"
>;

/** The reviewed plan. Exactly this is signed and sent. */
export type PlanSnapshot = {
  body: PlanBody;
  expected: {
    definitionRevision: number;
    selectorExpression: string;
    targetClientIds: string[];
  } | null;
  operation: JobOperation;
  scheduleId: string | null;
};

export async function freezePlan(
  draft: PlanDraft,
  base: BackupPolicyRecord | null,
  resolveServers: (
    selection: JobTargetSelection,
  ) => Promise<BulkResolveResponse>,
): Promise<PlanSnapshot> {
  const selectorExpression = draft.servers.trim();
  if (!selectorExpression) throw new Error("Choose at least one server");
  const operation = backupOperation(draft.scope);
  const targetClientIds = await serversToSave(draft, base, resolveServers);
  if (targetClientIds.length === 0) {
    throw new Error("No server matches this choice");
  }
  return {
    body: {
      name: draft.name.trim(),
      selector_expression: selectorExpression,
      target_client_ids: targetClientIds,
      paths: operation.paths,
      include_config: operation.include_config,
      follow_symlinks: operation.follow_symlinks,
      missing_path_policy: operation.missing_path_policy,
      retention_days: clampInteger(draft.keepDays, 1, 3650),
      keep_last: clampInteger(draft.keepNewest, 1, 1000),
      rotation_generation: draft.label.trim() || null,
      cron_expr: draft.cron.trim(),
      timezone: "UTC",
      enabled: draft.enabled,
      catch_up_policy: draft.missedRuns,
      catch_up_limit: clampInteger(draft.missedRunsLimit, 1, 25),
      retry_delay_secs: clampInteger(draft.retryDelaySecs, 1, 86_400),
      max_failures: clampInteger(draft.maxFailures, -1, 100),
      confirmed: true,
    },
    expected: base && {
      definitionRevision: base.definition_revision,
      selectorExpression: base.selector_expression,
      targetClientIds: [...base.target_client_ids],
    },
    operation,
    scheduleId: base?.schedule_id ?? null,
  };
}

/**
 * A plan has no time limit of its own: the signed text leaves it out, and the
 * control plane keeps the one stored with the schedule.
 */
export function planSaveIntent(
  { body, expected, scheduleId }: PlanSnapshot,
  operationPayloadHash: string,
): SchedulePrivilegeIntentInput {
  return {
    action: scheduleId ? "backup_policy.update" : "backup_policy.create",
    scheduleId,
    definitionRevision: expected?.definitionRevision ?? null,
    name: body.name,
    commandType: "backup",
    operationPayloadHash,
    selectorExpression: body.selector_expression,
    resolvedTargets: body.target_client_ids,
    triggerKind: "cron",
    runOn: "all_at_once",
    cronExpr: body.cron_expr,
    timezone: "UTC",
    eventExpression: null,
    enabled: body.enabled,
    catchUpPolicy: body.catch_up_policy,
    catchUpLimit: body.catch_up_limit,
    retryDelaySecs: body.retry_delay_secs,
    maxFailures: body.max_failures,
    deferredUntil: null,
    deleted: false,
  };
}

export async function signPlanSave(
  snapshot: PlanSnapshot,
  privilegeMaterial: PrivilegeMaterial,
): Promise<PrivilegeAssertion> {
  return buildPrivilegeAssertion({
    intent: canonicalSchedulePrivilegeIntent(
      planSaveIntent(
        snapshot,
        await operationPayloadHashHex(snapshot.operation),
      ),
    ),
    privilegeMaterial,
  });
}

export function createPlanRequest(
  snapshot: PlanSnapshot,
  privilegeAssertion: PrivilegeAssertion,
): CreateBackupPolicyRequest {
  return { ...snapshot.body, privilege_assertion: privilegeAssertion };
}

export function updatePlanRequest(
  snapshot: PlanSnapshot,
  privilegeAssertion: PrivilegeAssertion,
): UpdateBackupPolicyRequest {
  if (!snapshot.expected) {
    throw new Error("Open the plan again before saving it");
  }
  return {
    ...snapshot.body,
    privilege_assertion: privilegeAssertion,
    expected_definition_revision: snapshot.expected.definitionRevision,
    expected_selector_expression: snapshot.expected.selectorExpression,
    expected_target_client_ids: snapshot.expected.targetClientIds,
  };
}
