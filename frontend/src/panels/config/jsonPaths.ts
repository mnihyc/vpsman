import type { JsonValue } from "../../types";

export type JsonObject = Record<string, JsonValue>;

export function isObject(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function asObject(value: JsonValue | null | undefined): JsonObject {
  return isObject(value) ? value : {};
}

export function cloneJson<T extends JsonValue>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Deep equality. The order of keys does not matter, the order of lists does. */
export function jsonEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((entry, index) => jsonEqual(entry, right[index]))
    );
  }
  if (!isObject(left) || !isObject(right)) return false;
  const leftKeys = Object.keys(left);
  return (
    leftKeys.length === Object.keys(right).length &&
    leftKeys.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(right, key) &&
        jsonEqual(left[key], right[key]),
    )
  );
}

export function splitPath(path: string): string[] {
  return path.split(".").filter(Boolean);
}

export function getAtPath(
  root: JsonValue | undefined,
  path: readonly string[],
): JsonValue | undefined {
  let current = root;
  for (const part of path) {
    if (!isObject(current)) return undefined;
    current = current[part];
  }
  return current;
}

/** True when the key is written down, even if its value is null or empty. */
export function hasAtPath(
  root: JsonValue | undefined,
  path: readonly string[],
): boolean {
  let current = root;
  for (const part of path) {
    if (
      !isObject(current) ||
      !Object.prototype.hasOwnProperty.call(current, part)
    ) {
      return false;
    }
    current = current[part];
  }
  return true;
}

export function setAtPath(
  root: JsonObject,
  path: readonly string[],
  value: JsonValue,
): JsonObject {
  const next = cloneJson(root);
  let current = next;
  for (const part of path.slice(0, -1)) {
    const child = current[part];
    current[part] = isObject(child) ? child : {};
    current = current[part] as JsonObject;
  }
  current[path[path.length - 1]] = cloneJson(value);
  return next;
}

/** Removes the key and every parent that becomes empty by it. */
export function deleteAtPath(
  root: JsonObject,
  path: readonly string[],
): JsonObject {
  const next = cloneJson(root);
  const parents: Array<[JsonObject, string]> = [];
  let current = next;
  for (const part of path.slice(0, -1)) {
    const child = current[part];
    if (!isObject(child)) return next;
    parents.push([current, part]);
    current = child;
  }
  delete current[path[path.length - 1]];
  for (const [parent, key] of parents.reverse()) {
    if (Object.keys(asObject(parent[key])).length > 0) break;
    delete parent[key];
  }
  return next;
}

/** What the server will run: `overlay` wins, key by key, over `base`. */
export function deepMerge(base: JsonValue, overlay: JsonValue): JsonValue {
  if (!isObject(base) || !isObject(overlay)) return cloneJson(overlay);
  const next: JsonObject = { ...cloneJson(base) };
  for (const [key, value] of Object.entries(overlay)) {
    next[key] = key in next ? deepMerge(next[key], value) : cloneJson(value);
  }
  return next;
}

/** Paths of every value that is not itself an object. */
export function leafPaths(value: JsonValue): string[][] {
  const paths: string[][] = [];
  const visit = (entry: JsonValue, path: string[]) => {
    if (isObject(entry)) {
      for (const [key, child] of Object.entries(entry)) {
        visit(child, [...path, key]);
      }
      return;
    }
    paths.push(path);
  };
  visit(value, []);
  return paths;
}
