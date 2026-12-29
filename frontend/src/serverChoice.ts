import {
  parseSearchExpression,
  quoteSelectorValue,
  tokenizeSearchExpression,
  type SearchExpression,
} from "./searchExpression";

/**
 * What a person picked in the server picker, and the selector expression that
 * says the same thing. The expression stays the stored and submitted value;
 * this is only the way the picker reads and writes it.
 */
export type ServerChoice = {
  /** Every server, now and in later resolutions. */
  all: boolean;
  /** Servers taken out again although a tag or "all" covers them. */
  except: string[];
  /** Whether a server needs one of the tags or every one of them. */
  match: "all" | "any";
  /** Servers added one by one. */
  servers: string[];
  tags: string[];
};

export const ALL_SERVERS = "id:*";

export const NO_CHOICE: ServerChoice = {
  all: false,
  except: [],
  match: "any",
  servers: [],
  tags: [],
};

/** Tag namespaces the selector language accepts without the "tag:" prefix. */
const SHORT_TAG = /^(?:country|provider|region):/i;

export function serverChoiceExpression(choice: ServerChoice): string {
  const tags = unique(choice.tags).map(tagTerm);
  const servers = unique(choice.servers).map(serverTerm);
  const parts = choice.all
    ? [ALL_SERVERS]
    : choice.match === "all" && tags.length > 1
      ? [`(${tags.join(" && ")})`, ...servers]
      : [...tags, ...servers];
  if (parts.length === 0) return "";
  const included = parts.join(" || ");
  const except = unique(choice.except).map(serverTerm);
  if (except.length === 0) return included;
  const group = parts.length > 1 ? `(${included})` : included;
  return `${group} && !(${except.join(" || ")})`;
}

/**
 * Reads an expression back into a choice. Returns null for expressions that
 * say more than the picker can show; those stay in the expression editor.
 */
export function parseServerChoice(expression: string): ServerChoice | null {
  if (!expression.trim()) return NO_CHOICE;
  const parsed = parseSearchExpression(expression);
  if (parsed.error || !parsed.expression) return null;
  // Rewriting the expression would silently drop its comments.
  if (hasComment(expression)) return null;
  let included = parsed.expression;
  let except: string[] = [];
  if (included.type === "and" && included.right.type === "not") {
    const ids = flatten(included.right.expression, "or").map(serverId);
    if (ids.every(isText)) {
      except = ids;
      included = included.left;
    }
  }
  const choice: ServerChoice = { ...NO_CHOICE, except, servers: [], tags: [] };
  let everyTag: string[] | null = null;
  for (const part of flatten(included, "or")) {
    if (isAll(part)) {
      choice.all = true;
      continue;
    }
    const id = serverId(part);
    if (id !== null) {
      choice.servers.push(id);
      continue;
    }
    const tags = flatten(part, "and").map(tagName);
    if (!tags.every(isText)) return null;
    if (tags.length === 1) {
      choice.tags.push(tags[0]);
    } else if (everyTag) {
      return null;
    } else {
      everyTag = tags;
    }
  }
  if (everyTag) {
    // "both of these tags, or that other tag" has no place in the picker.
    if (choice.tags.length > 0) return null;
    choice.match = "all";
    choice.tags = everyTag;
  }
  if (choice.all && (choice.tags.length > 0 || choice.servers.length > 0)) {
    return { ...NO_CHOICE, all: true, except };
  }
  return choice;
}

/** Ticks or clears one server. `covered` is true when a tag or "all" adds it. */
export function toggleServer(
  choice: ServerChoice,
  id: string,
  covered: boolean,
): ServerChoice {
  const chosen =
    choice.servers.includes(id) || (covered && !choice.except.includes(id));
  const servers = choice.servers.filter((server) => server !== id);
  const except = choice.except.filter((server) => server !== id);
  if (chosen) {
    return { ...choice, except: covered ? [...except, id] : except, servers };
  }
  return { ...choice, except, servers: covered ? servers : [...servers, id] };
}

export function toggleTag(choice: ServerChoice, tag: string): ServerChoice {
  const chosen = choice.tags.includes(tag);
  return {
    ...choice,
    all: false,
    except: choice.all ? [] : choice.except,
    tags: chosen
      ? choice.tags.filter((candidate) => candidate !== tag)
      : [...choice.tags, tag],
  };
}

/** Whether a tag, or "all", puts this server into the choice. */
export function choiceCovers(
  choice: ServerChoice,
  serverTags: readonly string[],
): boolean {
  if (choice.all) return true;
  if (choice.tags.length === 0) return false;
  const own = new Set(serverTags.map((tag) => tag.toLocaleLowerCase()));
  const has = (tag: string) => own.has(tag.toLocaleLowerCase());
  return choice.match === "all"
    ? choice.tags.every(has)
    : choice.tags.some(has);
}

export function choiceIncludes(
  choice: ServerChoice,
  server: { id: string; tags: readonly string[] },
): boolean {
  if (choice.except.includes(server.id)) return false;
  return (
    choice.servers.includes(server.id) || choiceCovers(choice, server.tags)
  );
}

function hasComment(expression: string): boolean {
  return tokenizeSearchExpression(expression, true).tokens.some(
    (token) => token.kind === "comment",
  );
}

function serverTerm(id: string): string {
  return `id:${quoteSelectorValue(id)}`;
}

function tagTerm(tag: string): string {
  if (!SHORT_TAG.test(tag)) return `tag:${quoteSelectorValue(tag)}`;
  const split = tag.indexOf(":") + 1;
  return `${tag.slice(0, split)}${quoteSelectorValue(tag.slice(split))}`;
}

function flatten(
  expression: SearchExpression,
  kind: "and" | "or",
): SearchExpression[] {
  return expression.type === kind
    ? [...flatten(expression.left, kind), ...flatten(expression.right, kind)]
    : [expression];
}

function isAll(expression: SearchExpression): boolean {
  if (expression.type !== "predicate") return false;
  const predicate = expression.predicate;
  return (
    (predicate.type === "bare" && predicate.value === "*") ||
    (predicate.type === "comparison" &&
      predicate.field === "vps.id" &&
      predicate.operator === "=" &&
      predicate.value === "*")
  );
}

function serverId(expression: SearchExpression): string | null {
  if (expression.type !== "predicate") return null;
  const predicate = expression.predicate;
  return predicate.type === "comparison" &&
    predicate.field === "vps.id" &&
    predicate.operator === "=" &&
    !isPattern(predicate.value)
    ? predicate.value
    : null;
}

function tagName(expression: SearchExpression): string | null {
  if (expression.type !== "predicate") return null;
  const predicate = expression.predicate;
  if (
    predicate.type !== "membership" ||
    predicate.field !== "vps.tag" ||
    predicate.negated ||
    predicate.values.length !== 1
  ) {
    return null;
  }
  const [value] = predicate.values;
  return value.type === "literal" && !isPattern(value.value)
    ? value.value
    : null;
}

function isPattern(value: string): boolean {
  return /[*?]/.test(value);
}

function isText(value: string | null): value is string {
  return value !== null;
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}
