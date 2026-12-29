import { conditionWords } from "./checkWords";
import type { Condition, NumberCondition, RangeCondition } from "./condition";
import type { CheckDraft } from "./ruleDraft";

/**
 * When the condition that starts an alert and the one that ends it are true at
 * the same time, the alert starts, ends and starts again without a stop. This
 * says for which values that happens, for example "CPU use is at least 70% and
 * below 75%", or null when the two do not meet.
 */
export function overlapWords(
  check: Pick<CheckDraft, "choices" | "endsOwn">,
): string | null {
  const { clear, when } = check.choices;
  if (!check.endsOwn || !clear || !when || clear.measure !== when.measure) {
    return null;
  }
  const both = overlap(when, clear);
  return both && conditionWords(both);
}

function overlap(left: Condition, right: Condition): Condition | null {
  if (left.measure === "connection" && right.measure === "connection") {
    // "Is not online" covers every other state, so only plain lists compare.
    if (!left.is || !right.is) return null;
    const states = left.states.filter((state) => right.states.includes(state));
    return states.length > 0 ? { ...left, states } : null;
  }
  if (!("compare" in left) || !("compare" in right)) return null;
  return left.unit === right.unit ? numberOverlap(left, right) : null;
}

type Edge = { included: boolean; text: string; value: number };

function numberOverlap(
  left: NumberCondition | RangeCondition,
  right: NumberCondition | RangeCondition,
): Condition | null {
  const [from, to] = [
    tighter(edge(left, "from"), edge(right, "from"), 1),
    tighter(edge(left, "to"), edge(right, "to"), -1),
  ];
  const { measure, unit } = left;
  if (!from || !to) {
    const only = from ?? to;
    if (!only || Number.isNaN(only.value)) return null;
    return {
      compare: from
        ? only.included
          ? "at_least"
          : "above"
        : only.included
          ? "at_most"
          : "below",
      measure,
      unit,
      value: only.text,
    };
  }
  const meets =
    from.value < to.value ||
    (from.value === to.value && from.included && to.included);
  return meets
    ? {
        compare: "between",
        from: from.text,
        fromIncluded: from.included,
        measure,
        to: to.text,
        toIncluded: to.included,
        unit,
      }
    : null;
}

/** The lowest or highest value a condition allows; null means no limit. */
function edge(
  condition: NumberCondition | RangeCondition,
  side: "from" | "to",
): Edge | null {
  if (condition.compare === "between") {
    return {
      included: side === "from" ? condition.fromIncluded : condition.toIncluded,
      text: condition[side],
      value: numberOf(condition[side]),
    };
  }
  const rising =
    condition.compare === "above" || condition.compare === "at_least";
  if (rising !== (side === "from")) return null;
  return {
    included: condition.compare === "at_least" || condition.compare === "at_most",
    text: condition.value,
    value: numberOf(condition.value),
  };
}

/** The stricter of two limits: the higher start (1) or the lower end (-1). */
function tighter(left: Edge | null, right: Edge | null, sign: 1 | -1): Edge | null {
  if (!left || !right) return left ?? right;
  if (left.value === right.value) return left.included ? right : left;
  return (left.value - right.value) * sign > 0 ? left : right;
}

/** An empty field is not a number yet, so nothing overlaps with it. */
function numberOf(text: string): number {
  return text.trim() ? Number(text) : Number.NaN;
}
