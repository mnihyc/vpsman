import type { JobDispatchPreset } from "../../jobDispatchPreset";
import {
  DEFAULT_MAX_JOB_TIMEOUT_SECS,
  automaticJobTimeout,
  jobTimeoutProblem,
} from "../../jobMaxTimeout";
import { DEFAULT_STAGES, stagesProblem, type Stages } from "../../runRequest";
import type { RunNeed, RunPlan } from "../../runTargets";
import { ALL_SERVERS } from "../../serverChoice";
import type { AgentView, CommandTemplateRecord } from "../../types";
import {
  emptyRunForm,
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
  /** The saved command it was loaded from, if any. */
  savedId: string | null;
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
    savedId: null,
    servers,
    staged: false,
    stages: DEFAULT_STAGES,
    timeLimitSecs: usualTimeLimit(kind),
    suggestedLimit: true,
  };
}

/** A new action starts with its usual time limit and no rollout. */
export function withKind(state: RunState, kind: RunKind): RunState {
  if (state.form.kind === kind) return state;
  return {
    ...state,
    force: false,
    form: { ...state.form, kind },
    savedId: null,
    staged: false,
    stages: DEFAULT_STAGES,
    timeLimitSecs: usualTimeLimit(kind),
    suggestedLimit: true,
  };
}

/** Null when it is a kind of job that is not run from this page. */
export function withSavedCommand(
  state: RunState,
  saved: CommandTemplateRecord,
): RunState | null {
  const form = formWithOperation(state.form, saved.operation);
  if (!form) return null;
  const settings = savedSettings(saved);
  return {
    ...state,
    force: settings.forceUnprivileged,
    form,
    savedId: saved.id,
    staged: false,
    stages: DEFAULT_STAGES,
    // A command for any server leaves the servers to the person.
    servers: savedForExpression(saved) || state.servers,
    fixedClientIds: savedForExpression(saved)
      ? undefined
      : state.fixedClientIds,
    timeLimitSecs: settings.maxTimeoutSecs ?? usualTimeLimit(form.kind),
    suggestedLimit: settings.maxTimeoutSecs === null,
  };
}

export type PresetResult =
  | { problem: string; state: null }
  | { problem: null; state: RunState }
  /** The saved command has not arrived yet. */
  | null;

export function withPreset(
  state: RunState,
  preset: JobDispatchPreset,
  saved: readonly CommandTemplateRecord[],
  savedComplete: boolean,
): PresetResult {
  let next = state;
  if (preset.commandTemplateId) {
    const command = saved.find(({ id }) => id === preset.commandTemplateId);
    if (!command) {
      return savedComplete
        ? { problem: "This saved command no longer exists.", state: null }
        : null;
    }
    const loaded = withSavedCommand(state, command);
    if (!loaded) {
      return {
        problem: "This saved command cannot be run from here.",
        state: null,
      };
    }
    next = loaded;
  } else if (preset.operation) {
    const form = formWithOperation(state.form, preset.operation);
    if (!form) {
      return { problem: "This job cannot be run from here.", state: null };
    }
    next = {
      ...state,
      force: false,
      form,
      savedId: null,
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
