/** What a tag may be called, and how typed text becomes tags. */

export type TagLimits = { maxCount?: number; maxLength: number };

/** Tags of servers that exist (API: validate_persisted_tag_name). */
export const TAG_LIMITS: TagLimits = { maxLength: 128 };

/** Tags given while a server is added; the API accepts less there. */
export const NEW_SERVER_TAG_LIMITS: TagLimits = { maxCount: 32, maxLength: 64 };

export type KnownTag = { count: number; name: string };

export function tagNameError(
  value: string,
  limits: TagLimits = TAG_LIMITS,
): string | null {
  const name = value.trim();
  if (!name) return null;
  if (name.length > limits.maxLength) {
    return `A tag can have up to ${limits.maxLength} characters.`;
  }
  if (!/^[A-Za-z0-9._:-]+$/.test(name)) {
    return "Use letters, numbers, dots, dashes, underscores and colons.";
  }
  if (name.split(":").some((part) => part.length === 0)) {
    return "Put something on both sides of the colon.";
  }
  if (name.startsWith("id:") || name.startsWith("name:")) {
    return "Tags cannot start with id: or name:, which mean the server itself.";
  }
  return null;
}

/** The first thing wrong with a list of tags, for the field that holds it. */
export function tagListError(
  names: readonly string[],
  limits: TagLimits = TAG_LIMITS,
): string | null {
  for (const name of names) {
    const error = tagNameError(name, limits);
    if (error) return `${name}: ${error}`;
  }
  return limits.maxCount !== undefined && names.length > limits.maxCount
    ? `Up to ${limits.maxCount} tags can be set here.`
    : null;
}

/** Neither commas nor spaces can be part of a tag, so both separate tags. */
export function splitTagText(text: string): string[] {
  return text.split(/[\s,]+/).filter(Boolean);
}

export function withTags(
  current: readonly string[],
  added: readonly string[],
): string[] {
  return [...new Set([...current, ...added])];
}

/** Every tag in use, the most used first. `also` adds tags no server has. */
export function knownTags(
  servers: Iterable<{ tags: readonly string[] }>,
  also: Iterable<string> = [],
): KnownTag[] {
  const counts = new Map<string, number>();
  for (const name of also) counts.set(name, 0);
  for (const server of servers) {
    for (const name of new Set(server.tags)) {
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  return [...counts]
    .map(([name, count]) => ({ count, name }))
    .sort(
      (left, right) =>
        right.count - left.count || left.name.localeCompare(right.name),
    );
}

/**
 * Suggestions for typed text: the tag itself, tags that start with it, tags
 * whose value starts with it ("edge" finds "role:edge"), then the rest.
 */
export function matchingTags(
  known: readonly KnownTag[],
  text: string,
  exclude: readonly string[] = [],
): KnownTag[] {
  const typed = text.trim().toLocaleLowerCase();
  const hidden = new Set(exclude);
  const rank = (name: string): number => {
    const candidate = name.toLocaleLowerCase();
    if (candidate === typed) return 0;
    if (candidate.startsWith(typed)) return 1;
    if (candidate.slice(candidate.indexOf(":") + 1).startsWith(typed)) return 2;
    return candidate.includes(typed) ? 3 : 4;
  };
  return known
    .filter((tag) => !hidden.has(tag.name))
    .map((tag, index) => ({ index, rank: rank(tag.name), tag }))
    .filter((entry) => entry.rank < 4)
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map((entry) => entry.tag);
}
