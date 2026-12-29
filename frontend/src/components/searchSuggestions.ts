import {
  filterBySearchExpression,
  parseSearchExpression,
  tokenizeSearchExpression,
  type SearchFields,
} from "../searchExpression";

/** Far more than anyone reads, so that typing finds what is in the last rows too. */
const MAX_SEARCH_VALUE_SUGGESTIONS = 500;
const MAX_SUGGESTION_LENGTH = 80;

type SearchValue = string | number | boolean | null | undefined;

/**
 * What typing in a list can be completed to. Terms such as "country:SG" and
 * words that several rows share come first: they narrow a list, while a name
 * leads to a single row. Terms that would not find their own row come last.
 */
export function buildParseableSearchValueSuggestions<T>(
  items: T[],
  valuesForItem: (item: T) => SearchValue[],
  fieldsForItem: (item: T) => SearchFields,
  limit = MAX_SEARCH_VALUE_SUGGESTIONS,
): string[] {
  const terms = new Map<string, { item: T; rows: number }>();
  for (const item of items) {
    const own = new Set<string>();
    for (const value of valuesForItem(item)) {
      collectSearchValueSuggestion(own, value);
    }
    for (const term of own) {
      const known = terms.get(term);
      if (known) known.rows += 1;
      else terms.set(term, { item, rows: 1 });
    }
  }
  const isNamespaced = (term: string) => /^[^\s:]+:[^\s:/]\S*$/.test(term);
  const ranked = [...terms].sort(
    ([left, { rows: leftRows }], [right, { rows: rightRows }]) =>
      Number(isNamespaced(right)) - Number(isNamespaced(left)) ||
      rightRows - leftRows ||
      left.localeCompare(right),
  );
  const fields = new Map<T, SearchFields>();
  const fieldsOf = (item: T) => {
    const known = fields.get(item) ?? fieldsForItem(item);
    fields.set(item, known);
    return known;
  };
  const matching: string[] = [];
  const nonMatching: string[] = [];
  for (const [term, { item }] of ranked) {
    if (matching.length + nonMatching.length >= limit) break;
    if (!isParseableSearchSuggestion(term)) continue;
    const found = filterBySearchExpression([item], term, fieldsOf);
    (found.items.length > 0 ? matching : nonMatching).push(term);
  }
  return matching.concat(nonMatching);
}

export function isParseableSearchSuggestion(value: string): boolean {
  return parseSearchExpression(value).error === null;
}

export function searchFieldsForSearchValues(
  values: SearchValue[],
): SearchFields {
  const all: string[] = [];
  const namespaces: Record<string, string[]> = {};
  const events: string[] = [];
  for (const value of values) {
    if (value === null || value === undefined) {
      continue;
    }
    const text = String(value).replace(/\s+/g, " ").trim();
    if (!text) {
      continue;
    }
    all.push(text);
    for (const term of text.split(/[,\s]+/)) {
      collectNamespacedTerm(namespaces, term);
      collectEventTerm(events, term);
    }
  }
  return {
    all,
    events: events.length > 0 ? Array.from(new Set(events)) : undefined,
    namespaces: Object.keys(namespaces).length > 0 ? namespaces : undefined,
  };
}

function collectSearchValueSuggestion(
  suggestions: Set<string>,
  value: SearchValue,
) {
  if (value === null || value === undefined) {
    return;
  }
  const text = String(value).replace(/\s+/g, " ").trim();
  addSearchValueSuggestion(suggestions, text);
  for (const part of text.split(/[,\s]+/)) {
    addSearchValueSuggestion(suggestions, part);
  }
}

function addSearchValueSuggestion(suggestions: Set<string>, value: string) {
  const trimmed = value.trim();
  if (trimmed.length < 2 || trimmed.length > MAX_SUGGESTION_LENGTH) {
    return;
  }
  if (/^[\W_]+$/.test(trimmed)) {
    return;
  }
  // These candidates come from table data, not authored expression snippets.
  // Literal # and /* text must not turn the rest of a value into a comment.
  const hasComment = tokenizeSearchExpression(trimmed, true).tokens.some(
    (token) => token.kind === "comment",
  );
  // Bare quoted search terms are not part of this grammar. Omit these generic
  // candidates; field-aware selector suggestions quote their values instead.
  if (!hasComment) suggestions.add(trimmed);
}

function collectNamespacedTerm(
  namespaces: Record<string, string[]>,
  rawTerm: string,
) {
  const term = rawTerm.replace(/^[([{]+|[)\]},.;]+$/g, "");
  const separator = term.indexOf(":");
  if (separator <= 0 || separator === term.length - 1) {
    return;
  }
  const namespace = term.slice(0, separator).toLocaleLowerCase();
  const value = term.slice(separator + 1);
  addNamespaceValue(namespaces, namespace, value);
  addNamespaceValue(namespaces, "tag", `${namespace}:${value}`);
  if (namespace === "region") {
    addNamespaceValue(namespaces, "country", value);
    addNamespaceValue(namespaces, "tag", `country:${value}`);
  }
}

function collectEventTerm(events: string[], rawTerm: string) {
  const term = rawTerm.replace(/^[([{]+|[)\]},.;]+$/g, "").toLocaleLowerCase();
  if (
    term.startsWith("interval.") ||
    term.startsWith("vps.status.") ||
    term.startsWith("job.status:") ||
    term.startsWith("job.status.become_") ||
    term.startsWith("job.type:") ||
    term.startsWith("job.target.status:") ||
    term.startsWith("schedule.id:") ||
    term.startsWith("schedule.name:") ||
    term.startsWith("alert.severity:") ||
    term.startsWith("alert.category:") ||
    [
      "server.on_start",
      "schedule.due",
      "schedule.job_finished",
      "schedule.failed",
      "vps.tag_changed",
      "job.created",
      "alert.triggered",
      "alert.resolved",
      "telemetry.rollup",
      "telemetry.network_rate",
      "telemetry.tunnel",
    ].includes(term)
  ) {
    events.push(term);
  }
}

function addNamespaceValue(
  namespaces: Record<string, string[]>,
  namespace: string,
  value: string,
) {
  const values = namespaces[namespace] ?? [];
  if (!values.includes(value)) {
    values.push(value);
  }
  namespaces[namespace] = values;
}
