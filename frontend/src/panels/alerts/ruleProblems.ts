import {
  parseSearchExpression,
  type SearchExpression,
} from "../../searchExpression";
import { searchProblem } from "../../searchProblem";
import { tryNormalizeVpsRuleValue } from "../../vpsRules";
import { acceptedValues, conditionValues } from "./checkValues";
import { conditionProblem } from "./condition";
import {
  MAX_NAME,
  type CheckDraft,
  type ConditionPart,
  type Hold,
  type RuleDraft,
} from "./ruleDraft";

/** What has to be corrected before a rule can be saved, by field. */
export type CheckProblems = Partial<
  Record<
    | "clear"
    | "clearHold"
    | "closeAfter"
    | "detail"
    | "hold"
    | "interfaces"
    | "name"
    | "title"
    | "when",
    string
  >
>;
export type RuleProblems = {
  checks: Record<string, CheckProblems>;
  name?: string;
  notes?: string;
  servers?: string;
};

const MAX_TEXT = 4_096;
const MAX_TITLE = 256;
const MAX_NOTES = 1_024;
const MONTH = 2_592_000;
const YEAR = 31_536_000;

export function ruleProblems(
  draft: RuleDraft,
  otherNames: ReadonlySet<string>,
): RuleProblems {
  const problems: RuleProblems = { checks: {} };
  const name = draft.name.trim();
  problems.name =
    nameProblem(name) ??
    // The control plane would silently replace the rule that has this name.
    (otherNames.has(name) ? "Another rule already has this name" : undefined);
  problems.servers = serversProblem(draft);
  if (byteLength(draft.notes) > MAX_NOTES) {
    problems.notes = `Use at most ${MAX_NOTES.toLocaleString("en")} characters`;
  }
  for (const check of draft.checks) {
    const found = checkProblems(check);
    if (Object.keys(found).length > 0) problems.checks[check.key] = found;
  }
  return problems;
}

export function hasProblems(problems: RuleProblems): boolean {
  return Boolean(
    problems.name ||
      problems.notes ||
      problems.servers ||
      Object.keys(problems.checks).length > 0,
  );
}

/** What stops a trial. Names only matter once the rule is saved. */
export function trialProblems(problems: RuleProblems): RuleProblems {
  const checks: RuleProblems["checks"] = {};
  for (const [key, { name: _name, ...others }] of Object.entries(
    problems.checks,
  )) {
    if (Object.keys(others).length > 0) checks[key] = others;
  }
  return { ...problems, checks, name: undefined };
}

function serversProblem(draft: RuleDraft): string | undefined {
  const servers = draft.servers.trim();
  if (!servers) return "Choose the servers this rule covers";
  const parsed = parseSearchExpression(servers);
  if (parsed.error) return searchProblem(parsed.error);
  if (byteLength(servers) > MAX_TEXT) return "This selection is too long";
  return servers !== "*" &&
    draft.checks.some((check) => check.enabled && check.source === "job.terminal")
    ? "Jobs do not belong to one server, so a rule about job results must cover all servers"
    : undefined;
}

function checkProblems(check: CheckDraft): CheckProblems {
  const problems: CheckProblems = {};
  const put = (field: keyof CheckProblems, problem: string | null | undefined) => {
    if (problem) problems[field] = problem;
  };
  put("name", nameProblem(check.name.trim()));
  put("when", partProblem(check, "when", "Say when this should raise an alert"));
  put("hold", holdProblem(check.hold));
  if (check.kind === "occurrence") {
    put(
      "closeAfter",
      durationProblem(check.closeAfter, YEAR, "Enter a time up to 365 days"),
    );
  } else {
    if (check.endsOwn) {
      put("clear", partProblem(check, "clear", "Say when the alert ends"));
    }
    put("clearHold", holdProblem(check.clearHold));
  }
  put("title", messageProblem(check, check.title, MAX_TITLE));
  put("detail", messageProblem(check, check.detail, MAX_TEXT));
  if (check.interfaces.trim() && !usesTraffic(check)) {
    put("interfaces", "Interfaces can only be chosen for traffic");
  } else if (
    check.interfaces &&
    tryNormalizeVpsRuleValue("traffic.selectors", check.interfaces) === null
  ) {
    put("interfaces", "Choose 1 to 16 interfaces by their exact names");
  }
  return problems;
}

function nameProblem(name: string): string | undefined {
  if (!name) return "Enter a name";
  if (byteLength(name) > MAX_NAME) return `Use at most ${MAX_NAME} characters`;
  return /^[A-Za-z0-9 ._\-:%]*$/.test(name)
    ? undefined
    : "Use letters, digits, spaces and . _ - : %";
}

/* Conditions ------------------------------------------------------------------ */

function partProblem(
  check: CheckDraft,
  part: ConditionPart,
  missing: string,
): string | null {
  const text = check[part];
  if (byteLength(text) > MAX_TEXT) return "This condition is too long";
  const condition = check.choices[part];
  if (condition) return conditionProblem(condition);
  return text.trim() ? textProblem(check.source, text) : missing;
}

/**
 * What is wrong with a written condition. The metric language is checked by the
 * control plane, which explains mistakes in it. For everything else it only
 * answers "could not be completed", so that is explained here.
 */
export function textProblem(source: string, text: string): string | null {
  if (source === "telemetry.combined") return null;
  // "a == b" is valid for the control plane; this console's parser wants "=".
  const { error, expression } = parseSearchExpression(text.replace(/==/g, "="));
  if (error || !expression) {
    return searchProblem(error) ?? "Say when this is true";
  }
  const allowed = conditionValues(source).map((value) => value.text);
  for (const field of comparedFields(expression)) {
    if (field === null) {
      return `Compare a value, for example ${allowed[0]} = …`;
    }
    if (!allowed.includes(field)) {
      return `${field} is not known here. Use ${allowed.join(", ")}`;
    }
  }
  return null;
}

/** The fields an expression compares; null stands for a part without one. */
function comparedFields(expression: SearchExpression): Array<string | null> {
  switch (expression.type) {
    case "and":
    case "or":
      return [
        ...comparedFields(expression.left),
        ...comparedFields(expression.right),
      ];
    case "not":
      return comparedFields(expression.expression);
    case "predicate": {
      const { predicate } = expression;
      return [
        predicate.type === "comparison" || predicate.type === "membership"
          ? predicate.field
          : null,
      ];
    }
  }
}

function holdProblem(hold: Hold): string | null {
  if (hold.kind === "for") {
    return durationProblem(hold.seconds, MONTH, "Enter a time up to 30 days");
  }
  if (hold.kind === "times") {
    if (!hold.times || hold.times < 1 || hold.times > 1_000) {
      return "Enter a count from 1 to 1,000";
    }
    return durationProblem(hold.within, MONTH, "Enter a time up to 30 days");
  }
  return null;
}

function durationProblem(
  seconds: number | null,
  max: number,
  message: string,
): string | null {
  return seconds !== null &&
    Number.isInteger(seconds) &&
    seconds >= 1 &&
    seconds <= max
    ? null
    : message;
}

export function usesTraffic(
  check: Pick<CheckDraft, "source" | "when">,
): boolean {
  return check.source === "telemetry.combined" && /\btraffic\./.test(check.when);
}

/* Messages ---------------------------------------------------------------------- */

function messageProblem(
  check: CheckDraft,
  text: string,
  max: number,
): string | null {
  if (!text.trim()) return "Enter a text";
  if (byteLength(text) > max) {
    return `Use at most ${max.toLocaleString("en")} characters`;
  }
  const accepted = new Set(acceptedValues(check));
  for (const [, path] of text.matchAll(/\{([^{}]*)\}/g)) {
    if (!accepted.has(path.trim())) return `{${path}} is not available here`;
  }
  return /[{}]/.test(text.replace(/\{[^{}]*\}/g, ""))
    ? "Braces are only for values such as {policy.name}"
    : null;
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}
