import { vpsRuleDefinition } from "./vpsRules";

/**
 * The filter language is parsed the same way in the browser and on the control
 * plane, and both name problems with the same technical phrases. This turns
 * such a phrase into a sentence that says what to change.
 */
export function searchProblem(problem: string): string;
export function searchProblem(problem: string | null | undefined): string | null;
export function searchProblem(
  problem: string | null | undefined,
): string | null {
  if (!problem) return null;
  const known = SENTENCES[problem.toLowerCase()];
  if (known) return known;
  for (const [pattern, sentence] of PATTERNS) {
    const match = pattern.exec(problem);
    if (match) return sentence(match);
  }
  return problem.charAt(0).toUpperCase() + problem.slice(1);
}

const NEEDS_VALUE = "Something is missing after the last condition.";
const NEEDS_LIST = "Write the values as a list, for example in [a, b].";

const SENTENCES: Record<string, string> = {
  "comparison is missing a scalar value": "Write a value after the sign.",
  "expression is empty": "Enter a filter first.",
  "expression is incomplete": NEEDS_VALUE,
  "invalid regex list value": "This regular expression cannot be read.",
  "membership comparison is missing [": NEEDS_LIST,
  "membership list contains an invalid value": NEEDS_LIST,
  "membership list must not be empty": "The list is empty. Add a value.",
  "membership list values must be comma-separated":
    "Separate the values in the list with commas.",
  "missing closing parenthesis": "A closing ) is missing.",
  "not is missing an operand": "Write a condition after the !.",
  "operator is missing a left operand": "Write a condition before && or ||.",
  "operator is missing an operand": "Write a condition after && or ||.",
  "regex flags are not supported":
    "Letters after the last / of a regular expression are not supported.",
  "selector namespace is empty":
    "Write a name before the colon, for example provider:hetzner.",
  "selector value is empty": "Write a value after the colon.",
  "unexpected closing parenthesis": "There is one ) too many.",
  "unexpected token after expression": "Join conditions with && or ||.",
  "unterminated block comment": "The comment is not closed. Add */.",
  "unterminated quoted value": "The quote is not closed.",
  "unterminated regex value": "The regular expression is not closed. Add /.",
  "use && or || for boolean operators": "Join conditions with && or ||.",
  "vps.rules key absence uses !(vps.rules:<key>), not !=":
    "To find servers without a value, put a ! in front: !vps.rules:traffic.quota.total.",
  "vps.rules key absence uses unary ! around a presence expression, not `not in`":
    "To find servers without a value, put a ! in front: !vps.rules:traffic.quota.total.",
  "vps.rules key presence does not support ordered comparisons":
    "Choose which value to compare, for example vps.rules:traffic.quota.total > 1TB.",
};

const PATTERNS: Array<[RegExp, (match: RegExpExecArray) => string]> = [
  [
    /use vps\.rules:<key>/i,
    () => "Choose a value after vps.rules:, for example vps.rules:billing.price.",
  ],
  [
    /^unsupported vps rule key `(.+)`$/i,
    ([, key]) => `There is no traffic or billing value called “${key}”.`,
  ],
  [
    /^invalid value for vps rule `(.+)`$/i,
    ([, key]) => `This is not a valid value for “${nameOf(key)}”.`,
  ],
  [
    /^vps rule `(.+)` does not support ordered comparisons$/i,
    ([, key]) => `“${nameOf(key)}” can only be compared with = or !=.`,
  ],
  [
    /^vps rule `(.+)` ordered comparison requires (.+)$/i,
    ([, key, value]) => `“${nameOf(key)}” is compared with ${value}.`,
  ],
];

function nameOf(key: string): string {
  return vpsRuleDefinition(key)?.label ?? key;
}
