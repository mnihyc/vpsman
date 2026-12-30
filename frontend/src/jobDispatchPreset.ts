import type { Stages } from "./runRequest";
import type { JobOperation } from "./types";

export const DEFAULT_UPDATE_VERSION_URL =
  "https://github.com/mnihyc/vpsman/releases/latest/download/version.json";

/**
 * Fills in the Run page. What is left out keeps its default, or what the
 * person had already entered. Nothing runs until they review it there.
 */
export type JobDispatchPreset = {
  /** A saved command. Its operation, servers and time limit are used. */
  commandTemplateId?: string;
  maxTimeoutSecs?: number;
  suggestedLimit?: boolean;
  /** Opens "Command" instead of the kind that was used last. */
  mode?: "shell";
  /** An operation to show, ready to change. */
  operation?: JobOperation;
  /** Tells a repeated request from one that was already filled in. */
  requestId: string;
  selectorExpression?: string;
  /** Starts with "In stages" switched on. */
  stages?: boolean;
  stageOptions?: Stages;
  /** One-time navigation from the explicit "Set up stages" shortcut. */
  focusOrder?: boolean;
  fixedClientIds?: readonly string[];
};

export type JobDispatchPresetInput = Omit<JobDispatchPreset, "requestId">;
