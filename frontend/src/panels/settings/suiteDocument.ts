import { parse, stringify, type TomlTable } from "smol-toml";
import { isObject } from "../../jsonObject";
import type { JsonValue } from "../../types";
import {
  cloneJson,
  deleteAtPath,
  getAtPath,
  hasAtPath,
  jsonEqual,
  leafPaths,
  setAtPath,
  splitPath,
  type JsonObject,
} from "../config/jsonPaths";
import { tomlLiteral } from "../config/tomlLiteral";

/**
 * The control plane's own file. It is stored exactly as sent, so an edit in
 * the form touches one line and keeps every comment and the order around it.
 */

export type SuiteEdit = {
  /** False when the file is written in a way that needs a full rewrite. */
  keptComments: boolean;
  text: string;
};

/** Sets one value, or removes the line when `value` is undefined. */
export function editSuiteDocument(
  text: string,
  key: string,
  value: JsonValue | undefined,
): SuiteEdit {
  const wanted = withValue(suiteValues(text), key, value);
  const edited = editLine(text, key, value);
  if (edited !== null && sameValues(edited, wanted)) {
    return { keptComments: true, text: edited };
  }
  return { keptComments: false, text: stringify(wanted as TomlTable) };
}

/** Puts the line back exactly as it was in `saved`. */
export function restoreSuiteValue(
  text: string,
  saved: string,
  key: string,
): SuiteEdit {
  const values = suiteValues(saved);
  const path = splitPath(key);
  const edit = editSuiteDocument(
    text,
    key,
    hasAtPath(values, path) ? getAtPath(values, path) : undefined,
  );
  // The same values mean that every form edit is undone, wherever its line is.
  return sameValues(edit.text, values)
    ? { keptComments: true, text: saved }
    : edit;
}

export function suiteValues(text: string): JsonObject {
  return plainValues(parse(text)) as JsonObject;
}

/** Why the text cannot be read, or null when it is valid TOML. */
export function suiteTextProblem(text: string): string | null {
  try {
    parse(text);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "This is not valid TOML";
  }
}

const DATABASE = "database.postgres_url";

/** The file for the eyes of others, without the password of the database. */
export function withoutSecrets(text: string): string {
  // However the value is written, reading the file finds it.
  const shown = hasAtPath(suiteValues(text), splitPath(DATABASE))
    ? editSuiteDocument(text, DATABASE, "(hidden)").text
    : text;
  // A former address may still be there as a comment.
  return shown.replace(/(:\/\/[^\s:/@"']*):[^\s"']*@/g, "$1:(hidden)@");
}

export type SuiteDifference = {
  after: JsonValue | undefined;
  before: JsonValue | undefined;
  key: string;
};

export function suiteDifferences(
  before: JsonObject,
  after: JsonObject,
): SuiteDifference[] {
  const keys = new Set(
    [...leafPaths(before), ...leafPaths(after)].map((path) => path.join(".")),
  );
  return [...keys]
    .map((key) => ({
      after: getAtPath(after, splitPath(key)),
      before: getAtPath(before, splitPath(key)),
      key,
    }))
    .filter((change) => !jsonEqual(change.before, change.after));
}

function withValue(
  values: JsonObject,
  key: string,
  value: JsonValue | undefined,
): JsonObject {
  const path = splitPath(key);
  return value === undefined
    ? deleteAtPath(values, path)
    : setAtPath(values, path, value);
}

/** Empty tables say nothing, so they never make two files different. */
function sameValues(text: string, values: JsonObject): boolean {
  try {
    return jsonEqual(
      withoutEmptyTables(suiteValues(text)),
      withoutEmptyTables(cloneJson(values)),
    );
  } catch {
    return false;
  }
}

function withoutEmptyTables(values: JsonObject): JsonObject {
  return Object.fromEntries(
    Object.entries(values)
      .map(([key, value]): [string, JsonValue] => [
        key,
        isObject(value) ? withoutEmptyTables(value) : value,
      ])
      .filter(([, value]) => !isObject(value) || Object.keys(value).length > 0),
  );
}

function plainValues(value: unknown): JsonValue {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "bigint") return Number(value);
  if (Array.isArray(value)) return value.map(plainValues);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, plainValues(entry)]),
    );
  }
  return value as JsonValue;
}

/* Finding the line --------------------------------------------------------------- */

type Assignment = {
  /** End of the line, its line break included. */
  end: number;
  key: string;
  start: number;
  valueEnd: number;
  valueStart: number;
};

type Table = {
  /** Where a new line of this table belongs. */
  insertAt: number;
  name: string;
};

function editLine(
  text: string,
  key: string,
  value: JsonValue | undefined,
): string | null {
  const scan = scanDocument(text);
  if (!scan) return null;
  const found = scan.assignments.filter((entry) => entry.key === key);
  if (found.length > 1) return null;
  const [line] = found;
  if (line) {
    return value === undefined
      ? text.slice(0, line.start) + text.slice(line.end)
      : text.slice(0, line.valueStart) +
          tomlLiteral(value) +
          text.slice(line.valueEnd);
  }
  if (value === undefined) return text;

  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const dot = key.lastIndexOf(".");
  const tableName = dot < 0 ? "" : key.slice(0, dot);
  const entry = `${key.slice(dot + 1)} = ${tomlLiteral(value)}${newline}`;
  const table = scan.tables.find((candidate) => candidate.name === tableName);
  if (table) {
    const before = text.slice(0, table.insertAt);
    const gap = before && !before.endsWith("\n") ? newline : "";
    return before + gap + entry + text.slice(table.insertAt);
  }
  const gap = text.endsWith("\n") || !text ? "" : newline;
  return `${text}${gap}${newline}[${tableName}]${newline}${entry}`;
}

/** Positions of every table and assignment, or null for unusual notations. */
function scanDocument(
  text: string,
): { assignments: Assignment[]; tables: Table[] } | null {
  const assignments: Assignment[] = [];
  const tables: Table[] = [{ insertAt: 0, name: "" }];
  let position = 0;
  while (position < text.length) {
    const start = position;
    position = skipSpaces(text, position);
    if (text[position] === "#" || isLineEnd(text, position)) {
      position = nextLine(text, position);
      continue;
    }
    if (text[position] === "[") {
      if (text[position + 1] === "[") return null;
      const close = text.indexOf("]", position);
      if (close < 0) return null;
      const name = barePath(text.slice(position + 1, close));
      if (name === null) return null;
      position = nextLine(text, close);
      tables.push({ insertAt: position, name });
      continue;
    }
    const equals = text.indexOf("=", position);
    const name = equals < 0 ? null : barePath(text.slice(position, equals));
    if (name === null) return null;
    const valueStart = skipSpaces(text, equals + 1);
    const valueEnd = endOfValue(text, valueStart);
    if (valueEnd === null) return null;
    position = nextLine(text, valueEnd);
    const table = tables[tables.length - 1];
    table.insertAt = position;
    assignments.push({
      end: position,
      key: table.name ? `${table.name}.${name}` : name,
      start,
      valueEnd,
      valueStart,
    });
  }
  return { assignments, tables };
}

function barePath(text: string): string | null {
  const parts = text.split(".").map((part) => part.trim());
  return parts.every((part) => /^[A-Za-z0-9_-]+$/.test(part))
    ? parts.join(".")
    : null;
}

function skipSpaces(text: string, position: number): number {
  let next = position;
  while (text[next] === " " || text[next] === "\t") next += 1;
  return next;
}

function isLineEnd(text: string, position: number): boolean {
  return (
    position >= text.length || text[position] === "\n" || text[position] === "\r"
  );
}

function nextLine(text: string, position: number): number {
  const end = text.indexOf("\n", position);
  return end < 0 ? text.length : end + 1;
}

function endOfValue(text: string, start: number): number | null {
  let depth = 0;
  let position = start;
  while (position < text.length) {
    const character = text[position];
    if (character === '"' || character === "'") {
      const end = endOfString(text, position);
      if (end === null) return null;
      position = end;
      if (depth === 0) return position;
      continue;
    }
    if (character === "[" || character === "{") depth += 1;
    else if (character === "]" || character === "}") {
      depth -= 1;
      if (depth === 0) return position + 1;
    } else if (character === "#") {
      if (depth === 0) break;
      position = nextLine(text, position);
      continue;
    } else if (depth === 0 && isLineEnd(text, position)) {
      break;
    }
    position += 1;
  }
  if (depth !== 0) return null;
  const value = text.slice(start, position).trimEnd();
  return value ? start + value.length : null;
}

function endOfString(text: string, start: number): number | null {
  const quote = text[start];
  const long = text.startsWith(quote.repeat(3), start);
  const close = long ? quote.repeat(3) : quote;
  let position = start + close.length;
  while (position < text.length) {
    if (quote === '"' && text[position] === "\\") {
      position += 2;
    } else if (text.startsWith(close, position)) {
      return position + close.length;
    } else if (!long && isLineEnd(text, position)) {
      return null;
    } else {
      position += 1;
    }
  }
  return null;
}
