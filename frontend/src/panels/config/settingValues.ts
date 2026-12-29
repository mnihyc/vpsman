import type { JsonValue } from "../../types";
import { formatDuration, formatSize } from "./units";

/**
 * What one setting is called, how it is entered and what it accepts. Agent
 * settings and control-plane settings share this shape and the same row.
 */
export type SettingSpec = {
  /** A rule beyond the range, as a full sentence, or null when it is fine. */
  check?: (value: string) => string | null;
  choices?: ReadonlyArray<{ label: string; value: string }>;
  /** Accepts fractions. Settings are whole numbers unless this is set. */
  decimals?: boolean;
  /** What applies while nothing is set. Leave out when nothing applies. */
  defaultValue?: JsonValue;
  help?: string;
  /** Dotted path in the document. */
  key: string;
  kind: SettingKind;
  /** Other words people may search for. */
  keywords?: string;
  max?: number;
  min?: number;
  name: string;
  /** May hold a password: never shown in reviews, tooltips or messages. */
  secret?: boolean;
  /** Written after a plain number, in the plural, for example "servers". */
  unit?: string;
};

export type SettingKind =
  | "choice"
  | "command"
  | "duration"
  | "list"
  | "number"
  | "size"
  | "switch"
  | "text";

export function formatSettingValue(
  spec: Pick<SettingSpec, "choices" | "kind" | "secret" | "unit">,
  value: JsonValue | undefined,
): string {
  if (value === undefined || value === null || value === "") return "Not set";
  if (spec.secret) return "Hidden";
  if (typeof value === "boolean") return value ? "On" : "Off";
  if (typeof value === "number") {
    if (spec.kind === "duration") return formatDuration(value);
    if (spec.kind === "size") return formatSize(value);
    const number = value.toLocaleString("en-US");
    if (!spec.unit) return number;
    return `${number} ${value === 1 ? spec.unit.replace(/s$/, "") : spec.unit}`;
  }
  if (typeof value === "string") {
    return (
      spec.choices?.find((choice) => choice.value === value)?.label ?? value
    );
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return "None";
    return spec.kind === "command"
      ? value.map(commandPart).join(" ")
      : value.map(plainText).join(", ");
  }
  return JSON.stringify(value);
}

/** One sentence on what is wrong with the value, or null when it is fine. */
export function settingProblem(
  spec: SettingSpec,
  value: JsonValue | undefined,
): string | null {
  if (value === undefined || value === null) {
    return "Enter a value, or use the default.";
  }
  switch (spec.kind) {
    case "switch":
      return typeof value === "boolean" ? null : "This is either on or off.";
    case "duration":
    case "number":
    case "size":
      return typeof value === "number" &&
        (Number.isInteger(value) || (spec.decimals && Number.isFinite(value)))
        ? rangeProblem(spec, value)
        : "Enter a whole number.";
    case "choice":
      return spec.choices?.some((choice) => choice.value === value)
        ? null
        : "Choose one of the options.";
    case "command":
      return commandProblem(value);
    case "list":
      return listProblem(spec, value);
    case "text":
      if (typeof value !== "string") return "Enter text.";
      return spec.check?.(value) ?? null;
  }
}

/** "5 seconds to 1 hour", or null when any amount is accepted. */
export function settingRange(spec: SettingSpec): string | null {
  const format = (value: number) => formatSettingValue(spec, value);
  if (spec.min !== undefined && spec.max !== undefined) {
    // One unit is enough for plain numbers: "1 to 500 servers".
    const low = spec.kind === "number" ? spec.min : format(spec.min);
    return `${low} to ${format(spec.max)}`;
  }
  if (spec.min) return `${format(spec.min)} or more`;
  return null;
}

export function settingMatches(spec: SettingSpec, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const text = [spec.name, spec.key, spec.help, spec.keywords]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return words.every(
    (word) => text.includes(word) || text.replace(/_/g, " ").includes(word),
  );
}

function rangeProblem(spec: SettingSpec, value: number): string | null {
  const low = spec.min ?? 0;
  if (value >= low && (spec.max === undefined || value <= spec.max)) {
    return null;
  }
  return `Enter ${settingRange(spec) ?? "0 or more"}.`;
}

const MAX_COMMAND_PARTS = 32;
const MAX_COMMAND_PART_BYTES = 4096;

/** A program and its arguments, started directly and not through a shell. */
export function commandProblem(value: JsonValue | undefined): string | null {
  if (!Array.isArray(value) || value.some((part) => typeof part !== "string")) {
    return "Enter the program first, then one argument per line.";
  }
  const parts = value as string[];
  if (parts.length === 0) return "Enter the full path of the program.";
  if (parts.length > MAX_COMMAND_PARTS) {
    return `Use at most ${MAX_COMMAND_PARTS} lines.`;
  }
  const line = parts.findIndex(
    (part) =>
      !part ||
      part.includes("\0") ||
      new TextEncoder().encode(part).length > MAX_COMMAND_PART_BYTES,
  );
  if (line >= 0) return `Line ${line + 1} is empty or too long.`;
  if (!parts[0].startsWith("/")) {
    return "The first line must be the full path of the program, starting with /.";
  }
  return null;
}

function listProblem(
  spec: SettingSpec,
  value: JsonValue,
): string | null {
  if (!Array.isArray(value)) return "Enter one entry per line.";
  if (spec.max !== undefined && value.length > spec.max) {
    return `Use at most ${spec.max} entries.`;
  }
  for (const [index, entry] of value.entries()) {
    if (typeof entry !== "string" || !entry.trim()) {
      return `Line ${index + 1} is empty.`;
    }
    const problem = spec.check?.(entry);
    if (problem) return `Line ${index + 1}: ${problem}`;
  }
  return null;
}

function commandPart(part: JsonValue): string {
  const text = plainText(part);
  return /\s/.test(text) || text === "" ? `"${text}"` : text;
}

function plainText(value: JsonValue): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}
