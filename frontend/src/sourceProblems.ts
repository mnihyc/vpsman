/** A list that could not be read, and why. */
export type SourceProblem = {
  reason: string;
  /** What is missing, as people call it. Null when nothing was read at all. */
  what: string | null;
};

/** Said about what the account may not see. That is an answer, not a failure. */
export const NO_ACCESS = "Your account may not see this";

/** Names that fit into one line; the rest is counted. */
const NAMED = 3;

/**
 * One sentence for each reason. A dozen lists come with one request, so when
 * that fails the reason is told once, not a dozen times.
 */
export function sourceProblemText(
  problems: readonly SourceProblem[],
): string | null {
  const missing = new Map<string, Set<string> | null>();
  for (const { reason, what } of problems) {
    const names = missing.get(reason);
    if (what === null || names === null) missing.set(reason, null);
    else if (names) names.add(what);
    else missing.set(reason, new Set([what]));
  }
  const sentences = [...missing].map(([reason, names]) => {
    const sentence = /[.!?]$/.test(reason) ? reason : `${reason}.`;
    return names ? `${listed([...names])}: ${sentence}` : sentence;
  });
  return sentences.length > 0 ? sentences.join(" ") : null;
}

function listed(names: string[]): string {
  const shown =
    names.length > NAMED + 1
      ? [...names.slice(0, NAMED), `${names.length - NAMED} more`]
      : names;
  const last = shown[shown.length - 1];
  const text =
    shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${last}` : last;
  return text.charAt(0).toUpperCase() + text.slice(1);
}
