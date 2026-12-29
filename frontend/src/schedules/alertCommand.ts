import {
  ALERT_EVENT_ARGV_CONTROL_TOKENS,
  ALERT_EVENT_ARGV_HELPER_TOKENS,
  ALERT_EVENT_ARGV_MAX_BYTES,
  ALERT_EVENT_ARGV_MAX_ELEMENT_BYTES,
  ALERT_EVENT_ARGV_MAX_ELEMENTS,
  ALERT_EVENT_ARGV_SCALAR_PATHS,
} from "../generated/protocolContracts";
import type { EventScheduleTemplatePreviewResponse } from "../types";

/**
 * The command of a schedule that runs on an alert. It is a program with
 * arguments, started without a shell; arguments may contain placeholders the
 * control plane fills in for each alert. The checks mirror the ones it does.
 */

/** Runs when a schedule has no command of its own, to test the trigger. */
export const NOTHING_ARGV: readonly string[] = ["/bin/true"];

export const ALERT_SUMMARY_COMMAND =
  "/usr/bin/printf '%s\\n' '[{event.kind}] {alert.title} · {alert.category}/{alert.severity} · episode {alert.id} generation {alert.trigger_generation}'";

/** The placeholders people need most, with what they stand for. */
export const ALERT_PLACEHOLDERS = [
  { label: "What happened (triggered or resolved)", token: "{event.kind}" },
  { label: "Alert title", token: "{alert.title}" },
  { label: "Alert category", token: "{alert.category}" },
  { label: "Alert severity", token: "{alert.severity}" },
  { label: "Rule", token: "{policy.name}" },
  { label: "Check inside the rule", token: "{policy_rule.name}" },
  { label: "Alert id", token: "{alert.id}" },
  { label: "How often it has triggered", token: "{alert.trigger_generation}" },
  { label: "Event id", token: "{event.id}" },
] as const;

const SCALAR_PATHS = new Set<string>(ALERT_EVENT_ARGV_SCALAR_PATHS);

/** What is wrong with an alert command, or null. Null template: do nothing. */
export function alertCommandProblem(
  template: readonly string[] | null,
): string | null {
  if (!template) return null;
  if (template.length > ALERT_EVENT_ARGV_MAX_ELEMENTS) {
    return `A command can have at most ${ALERT_EVENT_ARGV_MAX_ELEMENTS} parts`;
  }
  const bytes = template.reduce((total, part) => total + byteLength(part), 0);
  if (bytes > ALERT_EVENT_ARGV_MAX_BYTES) {
    return "The command is longer than 64 KiB";
  }
  if (template.length === 0 || !template[0]?.trim()) {
    return "Enter the program to run, for example /usr/bin/logger";
  }
  for (let index = 0; index < template.length; index += 1) {
    const problem = partProblem(template[index], index);
    if (problem) return problem;
  }
  return null;
}

function partProblem(part: string, index: number): string | null {
  const name = index === 0 ? "The program" : `Argument ${index}`;
  if (part.includes("\0")) return `${name} contains a NUL character`;
  if (!part.length) return `${name} is empty`;
  if (byteLength(part) > ALERT_EVENT_ARGV_MAX_ELEMENT_BYTES) {
    return `${name} is longer than 16 KiB`;
  }
  if (index === 0) {
    return hasTemplateSyntax(part)
      ? "The program must be a fixed path. Placeholders only work in its arguments"
      : null;
  }
  if (hasControlOrHelperSyntax(part)) {
    return `${name} uses a condition, a loop or a helper. Only simple placeholders such as {alert.title} work here`;
  }
  let unknownPath: string | null = null;
  const rest = part.replace(/\{([^{}]+)\}/g, (_match, path: string) => {
    if (!SCALAR_PATHS.has(path)) unknownPath ??= path;
    return "";
  });
  if (unknownPath) return `${name} uses an unknown placeholder {${unknownPath}}`;
  if (rest.includes("{") || rest.includes("}")) {
    return `${name} contains an incomplete placeholder`;
  }
  return null;
}

function hasTemplateSyntax(value: string): boolean {
  return (
    value.includes("{") ||
    value.includes("}") ||
    hasControlOrHelperSyntax(value)
  );
}

function hasControlOrHelperSyntax(value: string): boolean {
  const lower = value.toLowerCase();
  return (
    ALERT_EVENT_ARGV_CONTROL_TOKENS.some((token) => lower.includes(token)) ||
    ALERT_EVENT_ARGV_HELPER_TOKENS.some((token) => lower.includes(token))
  );
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

/**
 * Why the control plane could not fill in the command, or null when it could
 * for every way the alert can change. Saving needs a complete preview.
 */
export function alertPreviewProblem(
  preview: EventScheduleTemplatePreviewResponse,
): string | null {
  const failed = preview.previews
    .flatMap((edge) => edge.elements)
    .find((element) => element.error_code || element.error_message);
  if (
    preview.previews.length > 0 &&
    preview.previews.every((edge) => edge.rendered_argv) &&
    !failed
  ) {
    return null;
  }
  return (
    failed?.error_message ?? "The control plane could not fill in the command"
  );
}
