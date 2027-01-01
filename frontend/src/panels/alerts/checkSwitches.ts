import {
  conditionText,
  defaultClear,
  defaultCondition,
  readCondition,
  type Condition,
} from "./condition";
import {
  measureById,
  MEASURES,
  type Measure,
  type MeasureId,
} from "./measures";
import {
  checkMeasure,
  newCheck,
  withText,
  type CheckDraft,
  type ConditionPart,
  type Hold,
} from "./ruleDraft";

/**
 * The switches of a check: what it watches, choices or text, what ends the
 * alert and how long it waits. What a switch takes out of use is put aside, so
 * that switching back brings it back. What the other side has a place for as
 * well is carried over.
 */

type HoldPart = "clearHold" | "hold";
type Chosen = { choice: Condition; text: string };

export type Aside = {
  /** The choices a written condition took the place of. */
  chosen?: Partial<Record<ConditionPart, Chosen>>;
  /** The condition of its own that ended the alert. */
  end?: { choice: Condition | null; text: string };
  /** The check as it was while it watched something else. */
  watched?: Partial<Record<string, CheckDraft>>;
  waits?: Partial<Record<HoldPart, Partial<Record<Hold["kind"], Hold>>>>;
  /** A written condition, and the text of the choices that took its place. */
  written?: Partial<Record<ConditionPart, { instead: string; text: string }>>;
};

/* What it watches -------------------------------------------------------------- */

/**
 * Switches what a check measures. Words the operator wrote and the severity
 * they chose are kept, as are times and limits that mean the same.
 */
export function withMeasure(check: CheckDraft, measure: MeasureId): CheckDraft {
  return checkMeasure(check) === measure
    ? check
    : watching(check, measure, newCheck(measure));
}

/** Other data for a written condition, which stays written. */
export function withSource(check: CheckDraft, source: string): CheckDraft {
  const first = MEASURES.find((measure) => measure.source === source);
  if (!first || source === check.source) return check;
  const fresh = newCheck(first.id);
  return watching(check, source, withText(fresh, "when", fresh.when));
}

function watching(
  check: CheckDraft,
  what: string,
  fresh: CheckDraft,
): CheckDraft {
  const { watched, ...aside } = check.aside;
  const next = watched?.[what] ?? { ...fresh, ...carried(check, fresh) };
  // A condition that was written since still has the words of what it was.
  const before =
    checkMeasure(check) ?? check.aside.chosen?.when?.choice.measure;
  const usual = before ? newCheck(before) : null;
  const words = (part: "detail" | "name" | "title") =>
    check[part].trim() && check[part] !== usual?.[part]
      ? check[part]
      : next[part];
  return {
    ...next,
    aside: {
      ...next.aside,
      watched: {
        ...watched,
        [checkMeasure(check) ?? check.source]: { ...check, aside },
      },
    },
    builtIn: check.builtIn,
    detail: words("detail"),
    enabled: check.enabled,
    id: check.id,
    key: check.key,
    name: words("name"),
    severity:
      check.severity === usual?.severity ? next.severity : check.severity,
    title: words("title"),
  };
}

/** What was changed by hand and means the same for the other measure. */
function carried(check: CheckDraft, fresh: CheckDraft): Partial<CheckDraft> {
  const from = checkMeasure(check);
  const to = checkMeasure(fresh);
  if (!from || !to) return {};
  const usual = newCheck(from);
  const changed = (...parts: Array<keyof CheckDraft>) =>
    parts.some(
      (part) => JSON.stringify(check[part]) !== JSON.stringify(usual[part]),
    );
  const result: Partial<CheckDraft> = {};
  if ((check.kind === "occurrence") === (fresh.kind === "occurrence")) {
    if (changed("hold")) result.hold = check.hold;
    if (changed("clearHold")) result.clearHold = check.clearHold;
    if (changed("closeAfter")) result.closeAfter = check.closeAfter;
    result.countAcross = check.countAcross;
  }
  const [left, right] = [measureById(from), measureById(to)];
  if (left.group === "Traffic" && right.group === "Traffic") {
    result.interfaces = check.interfaces;
  }
  if (sameScale(left, right)) {
    const { clear, when } = check.choices;
    const choices = { ...fresh.choices };
    if (when && changed("when")) {
      choices.when = { ...when, measure: to } as Condition;
      result.when = conditionText(choices.when, null);
    }
    if (changed("clear") && (clear || !check.endsOwn)) {
      choices.clear = clear && ({ ...clear, measure: to } as Condition);
      result.clear = choices.clear ? conditionText(choices.clear, null) : "";
      result.endsOwn = check.endsOwn;
    }
    result.choices = choices;
  }
  return result;
}

/** "At least 500 GB" says the same about inbound and about all traffic. */
function sameScale(left: Measure, right: Measure): boolean {
  return (
    (left.input === "percent" || left.input === "size") &&
    left.input === right.input &&
    left.rising === right.rising &&
    left.group === right.group
  );
}

/* Choices or text ---------------------------------------------------------------- */

/** The choices for a written condition, and whether they mean the same. */
export function choicesFor(
  check: CheckDraft,
  part: ConditionPart,
): (Chosen & { same: boolean }) | null {
  const text = check[part];
  const read = readCondition(check.source, text);
  if (read) return { choice: read, same: true, text };
  const before = check.aside.chosen?.[part];
  if (before) return { ...before, same: false };
  const usual = usualChoice(check, part);
  return (
    usual && { choice: usual, same: false, text: conditionText(usual, null) }
  );
}

function usualChoice(check: CheckDraft, part: ConditionPart): Condition | null {
  if (part === "clear") return usualEnd(check);
  const first = MEASURES.find(({ source }) => source === check.source);
  return first ? defaultCondition(first.id) : null;
}

/** Shows a written condition as choices. A text that says more waits. */
export function asChoices(check: CheckDraft, part: ConditionPart): CheckDraft {
  const chosen = choicesFor(check, part);
  if (!chosen) return check;
  return {
    ...check,
    [part]: chosen.text,
    aside: {
      ...check.aside,
      written: {
        ...check.aside.written,
        [part]: { instead: chosen.text, text: check[part] },
      },
    },
    choices: { ...check.choices, [part]: chosen.choice },
  };
}

/** Shows a condition as text: as it was written, unless the choices changed. */
export function asText(check: CheckDraft, part: ConditionPart): CheckDraft {
  const choice = check.choices[part];
  const text = check[part];
  const written = check.aside.written?.[part];
  return withText(
    {
      ...check,
      aside: {
        ...check.aside,
        chosen: {
          ...check.aside.chosen,
          [part]: choice ? { choice, text } : undefined,
        },
      },
    },
    part,
    written?.instead === text ? written.text : text,
  );
}

/* What ends the alert --------------------------------------------------------------- */

/** Ends the alert when it is no longer true, or on a condition of its own. */
export function withOwnEnd(check: CheckDraft, own: boolean): CheckDraft {
  if (own === check.endsOwn) return check;
  if (!own) {
    return {
      ...check,
      aside: {
        ...check.aside,
        end: { choice: check.choices.clear, text: check.clear },
      },
      choices: { ...check.choices, clear: null },
      clear: "",
      endsOwn: false,
    };
  }
  const usual = usualEnd(check);
  const end = check.aside.end ?? {
    choice: usual,
    text: usual ? conditionText(usual, null) : "",
  };
  return {
    ...check,
    choices: { ...check.choices, clear: end.choice },
    clear: end.text,
    endsOwn: true,
  };
}

function usualEnd({ choices: { when } }: CheckDraft): Condition | null {
  return when && (defaultClear(when.measure) ?? oppositeOf(when));
}

/** "At least 500 GB" ends below 500 GB: the plainest condition of its own. */
function oppositeOf(condition: Condition): Condition | null {
  if (!("compare" in condition)) return null;
  const rising = measureById(condition.measure).rising;
  const between = condition.compare === "between";
  return {
    compare: rising ? "below" : "above",
    measure: condition.measure,
    unit: condition.unit,
    value: !between ? condition.value : rising ? condition.from : condition.to,
  };
}

/* How long it waits ------------------------------------------------------------------- */

/** Another kind of wait. One that was not set before takes over the time. */
export function withWait(
  check: CheckDraft,
  part: HoldPart,
  kind: Hold["kind"],
): CheckDraft {
  const before = check[part];
  if (before.kind === kind) return check;
  const waits = check.aside.waits?.[part];
  return {
    ...check,
    [part]: waits?.[kind] ?? newWait(kind, before),
    aside: {
      ...check.aside,
      waits: {
        ...check.aside.waits,
        [part]: { ...waits, [before.kind]: before },
      },
    },
  };
}

function newWait(kind: Hold["kind"], before: Hold): Hold {
  switch (kind) {
    case "now":
      return { kind };
    case "for":
      return { kind, seconds: before.kind === "times" ? before.within : 300 };
    case "times":
      return {
        kind,
        times: 3,
        within: before.kind === "for" ? before.seconds : 3_600,
      };
  }
}
