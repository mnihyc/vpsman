import type { JsonValue } from "../../types";

/** Writes one value the way TOML expects it, always on a single line. */
export function tomlLiteral(value: JsonValue): string {
  if (typeof value === "string") {
    // JSON and TOML escape text alike, except that TOML also escapes DEL.
    return JSON.stringify(value).replace(/\u007f/g, "\\u007F");
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) return `[${value.map(tomlLiteral).join(", ")}]`;
  throw new Error("Only text, numbers, yes/no values and lists can be written.");
}
