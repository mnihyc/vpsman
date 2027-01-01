/** Whether the fields of a stored value can be read: no list and not null. */
export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** A stored value as an object whose fields can be read, or null. */
export function jsonObject(value: unknown): Record<string, unknown> | null {
  return isObject(value) ? value : null;
}
