import { agentStatusPresentation } from "../../agentDisplayState";
import {
  CONNECTION_STATES,
  JOB_RESULTS,
  readCondition,
  type Compare,
  type Condition,
  type ConnectionState,
  type JobResult,
  type NumberCondition,
  type RangeCondition,
  type SizeUnit,
} from "./condition";
import { jobKindWord } from "./jobKinds";
import { measureById, type NumberMeasureId } from "./measures";
import { countsTogether, type CheckLogic, type Hold } from "./ruleDraft";

/**
 * A check in plain words. The words say exactly what the stored condition says;
 * a condition that has no such words is shown as its own text instead.
 */
export type CheckWords = {
  /** "Clears when CPU use is below 75% for 2 min" */
  clears: string;
  /** The same without the verb: "when CPU use is below 75% for 2 min" */
  ends: string;
  /** The stored text when the end condition has no plain words. */
  clearsText: string | null;
  /** "CPU use is at least 90% for 5 min" */
  when: string | null;
  /** How long or how often, on its own: "for 5 min". Empty: at once. */
  hold: string;
  /** The stored text when the condition has no plain words. */
  whenText: string | null;
};

export function checkWords(check: CheckLogic): CheckWords {
  const condition = readCondition(check.source, check.when);
  const hold = holdWords(check.hold, countScope(check));
  const when = condition && conditionWords(condition);
  const { clearsText, ends } = endWords(check);
  return {
    clears: `${check.kind === "occurrence" ? "Closes" : "Clears"} ${ends}`,
    clearsText,
    ends,
    hold,
    when: when && withHold(when, hold),
    whenText: when ? null : check.when.trim(),
  };
}

/** One line for lists and searches; the raw condition when there are no words. */
export function checkLine(check: CheckLogic): string {
  const words = checkWords(check);
  return words.when ?? [words.whenText, words.hold].filter(Boolean).join(" ");
}

function endWords(check: CheckLogic): Pick<CheckWords, "clearsText" | "ends"> {
  if (check.kind === "occurrence") {
    return {
      clearsText: null,
      ends: `by itself after ${timeWords(check.closeAfter ?? 0)}`,
    };
  }
  const text = check.clear.trim();
  if (!text) {
    const { clearHold } = check;
    return {
      clearsText: null,
      ends:
        clearHold.kind === "for"
          ? `after ${timeWords(clearHold.seconds ?? 0)} back to normal`
          : clearHold.kind === "times"
            ? `after ${clearHold.times ?? 0} normal reports within ${timeWords(clearHold.within ?? 0)}`
            : "as soon as it is no longer true",
    };
  }
  const hold = holdWords(check.clearHold, null);
  const condition = readCondition(check.source, text);
  return condition
    ? {
        clearsText: null,
        ends: `when ${lowerFirst(withHold(conditionWords(condition), hold))}`,
      }
    : {
        clearsText: text,
        ends: ["on its own condition", hold].filter(Boolean).join(" "),
      };
}

/* Conditions --------------------------------------------------------------------- */

const COMPARE_WORDS: Record<Compare, string> = {
  above: "above",
  at_least: "at least",
  at_most: "at most",
  below: "below",
};

export function conditionWords(condition: Condition): string {
  if ("compare" in condition) {
    const name = measureById(condition.measure).label;
    if (condition.compare !== "between") return `${name} is ${limitWords(condition)}`;
    const amount = (value: string) =>
      amountWords(condition.measure, value, condition.unit);
    return `${name} is ${condition.fromIncluded ? "at least" : "above"} ${amount(condition.from)} and ${condition.toIncluded ? "at most" : "below"} ${amount(condition.to)}`;
  }
  switch (condition.measure) {
    case "connection": {
      if (condition.is && condition.states.length === 1 && condition.states[0] === "never") {
        return "Server has never connected";
      }
      const states = list(
        CONNECTION_STATES.filter((state) => condition.states.includes(state)).map(
          connectionStateLabel,
        ),
        "or",
      );
      return `Server is ${condition.is ? "" : "not "}${states}`;
    }
    case "job": {
      const results = list(
        JOB_RESULTS.filter((result) => condition.results.includes(result)).map(
          (result) => JOB_RESULT_VERBS[result],
        ),
        "or",
      );
      const names = condition.names.map(jobKindWord);
      return condition.jobs === "any"
        ? `Job ${results}`
        : `Job ${results}, ${condition.jobs} ${list(names, "and")} jobs`;
    }
    case "access":
      return "Server access is revoked";
    case "backup":
      return "Backup fails";
    case "skipped":
      return "Job skips a server that cannot run it";
    case "tunnel_check":
      return "Tunnel check fails";
    case "tunnel_traffic":
      return "Tunnel traffic cannot be measured";
  }
}

/** Only the number: "at least 90%", or "75% to 90%" where a glance is enough. */
export function limitWords(condition: NumberCondition | RangeCondition): string {
  const amount = (value: string) =>
    amountWords(condition.measure, value, condition.unit);
  return condition.compare === "between"
    ? `${amount(condition.from)} to ${amount(condition.to)}`
    : `${COMPARE_WORDS[condition.compare]} ${amount(condition.value)}`;
}

/** The server states as they are called everywhere else in the console. */
export function connectionStateLabel(state: ConnectionState): string {
  // The connection just closed; "offline" follows once it stays away.
  if (state === "disconnected") return "disconnected";
  return agentStatusPresentation(state).label.toLowerCase();
}

const JOB_RESULT_VERBS: Record<JobResult, string> = {
  agent_timeout: "times out",
  canceled: "is stopped",
  control_timeout: "gives no answer",
  failed: "fails",
  partial_success: "succeeds only partly",
  rejected: "is not started",
};

function amountWords(
  measure: NumberMeasureId,
  value: string,
  unit: SizeUnit | null,
): string {
  switch (measureById(measure).input) {
    case "percent":
      return `${value}%`;
    case "size":
      return `${value} ${unit ?? "B"}`;
    default:
      return value;
  }
}

/* Time ------------------------------------------------------------------------------ */

function countScope(check: CheckLogic): string | null {
  if (check.kind !== "occurrence") return null;
  return countsTogether(check) ? "in total" : "on the same server";
}

function holdWords(hold: Hold, scope: string | null): string {
  if (hold.kind === "for") return `for ${timeWords(hold.seconds ?? 0)}`;
  if (hold.kind === "times") {
    return [
      `${hold.times ?? 0} times within ${timeWords(hold.within ?? 0)}`,
      scope,
    ]
      .filter(Boolean)
      .join(" ");
  }
  return "";
}

function withHold(sentence: string, hold: string): string {
  if (!hold) return sentence;
  // "…, except backup jobs 3 times" would read as part of the exception.
  return sentence.includes(", ") && /^\d/.test(hold)
    ? `${sentence}, ${hold}`
    : `${sentence} ${hold}`;
}

/** "5 min", "1 h 30 min", "7 days": exact, so nothing is rounded away. */
export function timeWords(seconds: number): string {
  const parts: string[] = [];
  let rest = Math.max(0, Math.round(seconds));
  for (const [size, unit] of [
    [86_400, "day"],
    [3_600, "h"],
    [60, "min"],
    [1, "s"],
  ] as const) {
    const amount = Math.floor(rest / size);
    rest -= amount * size;
    if (amount > 0) {
      parts.push(`${amount} ${unit}${unit === "day" && amount !== 1 ? "s" : ""}`);
    }
  }
  return parts.join(" ") || "0 s";
}

/* Helpers ---------------------------------------------------------------------------- */

export function list(items: readonly string[], word: "and" | "or"): string {
  if (items.length < 2) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} ${word} ${items[items.length - 1]}`;
}

export function upperFirst(text: string): string {
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

/** Lower case inside a sentence, but "CPU use" stays "CPU use". */
export function lowerFirst(text: string): string {
  return /^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text;
}
