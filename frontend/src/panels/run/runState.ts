import type { JobDispatchPreset } from "../../jobDispatchPreset";
import {
  DEFAULT_MAX_JOB_TIMEOUT_SECS,
  automaticJobTimeout,
  jobTimeoutProblem,
} from "../../jobMaxTimeout";
import { DEFAULT_STAGES, stagesProblem, type Stages } from "../../runRequest";
import type { RunNeed, RunPlan } from "../../runTargets";
import { ALL_SERVERS, exactServerExpression } from "../../serverChoice";
import type { AgentView, CommandTemplateRecord } from "../../types";
import {
  emptyRunForm,
  formOfKind,
  formWithOperation,
  usualTimeLimit,
  type RunForm,
  type RunKind,
} from "./runForm";
import { savedForExpression, savedSettings } from "./savedCommand";

/** Everything the Run page holds until it is sent. */
export type RunState = {
  force: boolean;
  form: RunForm;
  /** What waits for somebody to come back to a kind that is not open now. */
  parked: Partial<Record<RunKind, Pick<RunState, "force" | "saved">>>;
  /** The saved command it was loaded from, if any. */
  saved: CommandTemplateRecord | null;
  /** Selector expression; empty means nothing has been chosen. */
  servers: string;
  fixedClientIds?: readonly string[];
  staged: boolean;
  stages: Stages;
  /** Null while the field is empty; that means the default. */
  timeLimitSecs: number | null;
  /** Initial suggestions follow the installation limit until edited. */
  suggestedLimit?: boolean;
};

export function newRun(
  kind: "command" | "script" = "command",
  servers = "",
): RunState {
  return {
    force: false,
    form: { ...emptyRunForm(), kind },
    parked: {},
    saved: null,
    servers,
    staged: false,
    stages: DEFAULT_STAGES,
    timeLimitSecs: usualTimeLimit(kind),
    suggestedLimit: true,
  };
}

/** The chosen servers as an expression, also where they are a fixed list. */
export function serversOf({
  fixedClientIds,
  servers,
}: Pick<RunState, "fixedClientIds" | "servers">): string {
  return fixedClientIds ? exactServerExpression(fixedClientIds) : servers;
}

/** The same draft for the servers that were chosen on another page of Run. */
export function forServers(state: RunState, servers: string | null): RunState {
  return servers === null || servers === serversOf(state)
    ? state
    : { ...state, fixedClientIds: undefined, servers };
}

/**
 * Another kind of job for the same draft. Servers, order and a time limit that
 * was edited are about any job, so they stay. A suggested limit follows the
 * kind. What belongs to one kind is there again when that kind is.
 */
export function withKind(state: RunState, kind: RunKind): RunState {
  const { form, parked } = state;
  if (form.kind === kind) return state;
  const { force, saved } = parked[kind] ?? { force: false, saved: null };
  return {
    ...state,
    force,
    form: formOfKind(form, kind),
    parked: {
      ...parked,
      [form.kind]: { force: state.force, saved: state.saved },
    },
    saved,
    ...(limitIsEdited(state) ? {} : startLimit(kind, saved)),
  };
}

type Limit = Pick<RunState, "suggestedLimit" | "timeLimitSecs">;

/** The limit of a saved command, or the usual one of its kind. */
function startLimit(kind: RunKind, saved: CommandTemplateRecord | null): Limit {
  const own = saved && savedSettings(saved).maxTimeoutSecs;
  return {
    suggestedLimit: own === null,
    timeLimitSecs: own ?? usualTimeLimit(kind),
  };
}

function limitIsEdited(state: RunState): boolean {
  const start = startLimit(state.form.kind, state.saved);
  return (
    !state.suggestedLimit &&
    !(state.saved && state.timeLimitSecs === start.timeLimitSecs)
  );
}

/** Null when it is a kind of job that is not run from this page. */
export function withSavedCommand(
  state: RunState,
  saved: CommandTemplateRecord,
): RunState | null {
  const form = formWithOperation(state.form, saved.operation);
  if (!form) return null;
  const { force, saved: former } = state;
  return {
    ...state,
    force: savedSettings(saved).forceUnprivileged,
    form,
    parked: { ...state.parked, [state.form.kind]: { force, saved: former } },
    saved,
    // A command for any server leaves the servers to the person.
    servers: savedForExpression(saved) || state.servers,
    fixedClientIds: savedForExpression(saved)
      ? undefined
      : state.fixedClientIds,
    ...startLimit(form.kind, saved),
  };
}

export type PresetResult =
  | { problem: string; state: null }
  | { problem: null; state: RunState };

export function withPreset(
  state: RunState,
  preset: JobDispatchPreset,
): PresetResult {
  let next = state;
  if (preset.operation) {
    const form = formWithOperation(state.form, preset.operation);
    if (!form) {
      return { problem: "This job cannot be run from here.", state: null };
    }
    next = {
      ...state,
      force: false,
      form,
      saved: null,
      timeLimitSecs: usualTimeLimit(form.kind),
      suggestedLimit: true,
    };
  } else if (preset.mode === "shell") {
    next = withKind(state, "command");
  }
  return {
    problem: null,
    state: {
      ...next,
      servers: preset.selectorExpression ?? next.servers,
      fixedClientIds:
        preset.selectorExpression === undefined
          ? next.fixedClientIds
          : preset.fixedClientIds,
      staged: preset.stages ?? false,
      stages: preset.stageOptions ?? DEFAULT_STAGES,
      timeLimitSecs: preset.maxTimeoutSecs ?? next.timeLimitSecs,
      suggestedLimit:
        preset.maxTimeoutSecs === undefined
          ? next.suggestedLimit
          : preset.suggestedLimit,
    },
  };
}

/** Whether the agent needs a permission that some agents do not have. */
export function needOfForm(form: RunForm): RunNeed {
  if (form.kind.startsWith("agent-")) return "update-agent";
  return form.kind === "managed-process" &&
    form.process.action === "start" &&
    form.process.policy.limits
    ? "process-limits"
    : "any";
}

/** Only these change nothing, so they start without a second question. */
export function onlyReads(form: RunForm): boolean {
  if (form.kind === "managed-process") {
    return ["logs", "status"].includes(form.process.action);
  }
  return ["processes", "read-file", "users"].includes(form.kind);
}

/** Leave the usual suggestion open until the target review supplies the active limit. */
export function chosenTimeLimit(seconds: number | null): number | null {
  return seconds === DEFAULT_MAX_JOB_TIMEOUT_SECS ? null : seconds;
}

export const timeLimitProblem = jobTimeoutProblem;

export function displayedTimeLimit(state: RunState): number | null {
  return state.suggestedLimit && state.timeLimitSecs !== null
    ? automaticJobTimeout(state.timeLimitSecs)
    : state.timeLimitSecs;
}

/** The stages with a first server, taken from the plan until one is chosen. */
export function effectiveStages(state: RunState, plan: RunPlan): Stages | null {
  if (!state.staged) return null;
  return {
    ...state.stages,
    firstServer: state.stages.firstServer || (plan.now[0]?.id ?? ""),
  };
}

export function stagesError(
  stages: Stages | null,
  submitted: readonly AgentView[],
): string | null {
  return stages && stagesProblem(stages, submitted);
}

/* What the next visit starts with -------------------------------------------- */

const LAST_SERVERS = "vpsman.run.servers";

/** "All servers" is never remembered: that choice is made each time. */
export function rememberServers(expression: string): void {
  try {
    if (expression.trim() === ALL_SERVERS) {
      window.localStorage.removeItem(LAST_SERVERS);
    } else {
      window.localStorage.setItem(LAST_SERVERS, expression.trim());
    }
  } catch {
    // The next visit then starts without servers.
  }
}

export function lastServers(): string {
  try {
    return window.localStorage.getItem(LAST_SERVERS) ?? "";
  } catch {
    return "";
  }
}
