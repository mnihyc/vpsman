import { commandLine, operationTitle } from "../operationText";
import { parseCommandArgv } from "../privilege";
import type { JobOperation, ScheduleRecord } from "../types";

type ParsedCommand = {
  argv: string[];
  problem: string | null;
};

export function parseCommand(text: string): ParsedCommand {
  try {
    return { argv: parseCommandArgv(text), problem: null };
  } catch (error) {
    return {
      argv: [],
      problem:
        error instanceof Error && /quoted/i.test(error.message)
          ? "A quote is not closed"
          : "The command ends with a single backslash",
    };
  }
}

export type WhatRuns = {
  /** True when the text is a command people would type, shown in monospace. */
  code: boolean;
  text: string;
};

export function describeOperation(operation: JobOperation | null): WhatRuns {
  if (!operation) return { code: false, text: "Cannot be read" };
  return {
    code: operation.type === "shell" || operation.type === "shell_script",
    text: operationTitle(operation),
  };
}

/** What a schedule starts. */
export function describeSchedule(
  schedule: Pick<
    ScheduleRecord,
    "event_argv_template" | "operation" | "trigger_kind"
  >,
): WhatRuns {
  if (schedule.trigger_kind !== "event") {
    return describeOperation(schedule.operation);
  }
  return schedule.event_argv_template
    ? { code: true, text: commandLine(schedule.event_argv_template) }
    : { code: false, text: "Nothing (test)" };
}

