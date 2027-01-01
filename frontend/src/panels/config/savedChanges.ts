import { parse, stringify, type TomlTable } from "smol-toml";
import { isObject } from "../../jsonObject";
import type {
  JobOutputRecord,
  JsonValue,
  RuntimeConfigClientWorkspace,
  RuntimeConfigFieldSchemaRecord,
  RuntimeConfigOverrideCandidate,
} from "../../types";
import {
  asObject,
  cloneJson,
  deepMerge,
  deleteAtPath,
  getAtPath,
  hasAtPath,
  jsonEqual,
  leafPaths,
  setAtPath,
  splitPath,
  type JsonObject,
} from "./jsonPaths";

/**
 * The saved changes of one server: a small document that holds only what
 * differs from the defaults and presets. A missing key means "inherited", an
 * empty list means "deliberately empty"; the two must never be mixed up.
 */
export type SavedChangesDraft = {
  /** Sends a delete request instead of a document. */
  removeAll: boolean;
  /** The document exactly as typed or generated. */
  text: string;
  /** Why the text cannot be used yet. The text itself is always kept. */
  textError: string | null;
  /** True after typing in the text editor: the exact text is what is sent. */
  textIsSource: boolean;
  values: JsonObject;
};

export function draftFromWorkspace(
  workspace: RuntimeConfigClientWorkspace,
): SavedChangesDraft {
  const { diagnostic, parsed, toml } = workspace.saved_override;
  return {
    removeAll: false,
    text: toml,
    textError: diagnostic,
    textIsSource: Boolean(diagnostic),
    values: asObject(parsed),
  };
}

export function draftWithValue(
  draft: SavedChangesDraft,
  path: readonly string[],
  value: JsonValue,
): SavedChangesDraft {
  return draftFromValues(
    setAtPath(draft.removeAll ? {} : draft.values, path, value),
  );
}

/** Drops the key, so the server goes back to its preset or default. */
export function draftWithoutValue(
  draft: SavedChangesDraft,
  path: readonly string[],
): SavedChangesDraft {
  return draftFromValues(
    deleteAtPath(draft.removeAll ? {} : draft.values, path),
  );
}

/** Undoes the edit of one setting and leaves every other edit alone. */
export function draftWithSavedValue(
  draft: SavedChangesDraft,
  workspace: RuntimeConfigClientWorkspace,
  path: readonly string[],
): SavedChangesDraft {
  const saved = asObject(workspace.saved_override.parsed);
  return hasAtPath(saved, path)
    ? draftWithValue(draft, path, getAtPath(saved, path) as JsonValue)
    : draftWithoutValue(draft, path);
}

export function draftWithoutChanges(): SavedChangesDraft {
  return { ...draftFromValues({}), removeAll: true };
}

/** Keeps what was typed, mistakes included, and says what is wrong with it. */
export function draftWithText(
  draft: SavedChangesDraft,
  text: string,
  schema: readonly RuntimeConfigFieldSchemaRecord[],
): SavedChangesDraft {
  const parsed = parseTomlDocument(text);
  const textError = parsed.ok
    ? savedChangesProblem(parsed.value, schema)
    : parsed.error;
  return {
    removeAll: false,
    text,
    textError,
    textIsSource: true,
    values: parsed.ok && !textError ? parsed.value : draft.values,
  };
}

function draftFromValues(values: JsonObject): SavedChangesDraft {
  return {
    removeAll: false,
    text: stringifySavedChanges(values),
    textError: null,
    textIsSource: false,
    values,
  };
}

export function draftIsChanged(
  draft: SavedChangesDraft,
  workspace: RuntimeConfigClientWorkspace,
): boolean {
  const saved = workspace.saved_override;
  if (draft.removeAll) return saved.exists;
  if (draft.textIsSource) return draft.text !== saved.toml;
  return !jsonEqual(draft.values, asObject(saved.parsed));
}

/**
 * What is previewed, signed and applied. Saved values that tunnels overrule by
 * now (`ignored`) are left out, or the control plane would refuse all of it.
 */
export function draftCandidate(
  draft: SavedChangesDraft,
  ignored: readonly string[] = [],
): RuntimeConfigOverrideCandidate {
  if (draft.removeAll) return { type: "reset" };
  if (draft.textIsSource) return { type: "toml", toml: draft.text };
  return { type: "structured", value: withoutPaths(draft.values, ignored) };
}

/** The values the server will run with this draft. */
export function draftResult(
  draft: SavedChangesDraft,
  workspace: RuntimeConfigClientWorkspace,
  ignored: readonly string[] = [],
): JsonValue {
  return deepMerge(
    workspace.inherited,
    draft.removeAll ? {} : withoutPaths(draft.values, ignored),
  );
}

function withoutPaths(
  values: JsonObject,
  paths: readonly string[],
): JsonObject {
  return paths.reduce(
    (left, path) => deleteAtPath(left, splitPath(path)),
    cloneJson(values),
  );
}

/** Settings whose saved value differs between the draft and the server. */
export function changedPaths(
  draft: SavedChangesDraft,
  workspace: RuntimeConfigClientWorkspace,
): string[] {
  const saved = asObject(workspace.saved_override.parsed);
  const next: JsonObject = draft.removeAll ? {} : draft.values;
  const paths = new Set(
    [...leafPaths(saved), ...leafPaths(next)].map((path) => path.join(".")),
  );
  return [...paths].filter((path) => {
    const parts = path.split(".");
    return (
      hasAtPath(saved, parts) !== hasAtPath(next, parts) ||
      !jsonEqual(getAtPath(saved, parts), getAtPath(next, parts))
    );
  });
}

/* Text ----------------------------------------------------------------------- */

export function parseTomlDocument(
  toml: string,
): { ok: true; value: JsonObject } | { ok: false; error: string } {
  try {
    return { ok: true, value: jsonFromToml(parse(toml)) as JsonObject };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "This is not valid TOML",
    };
  }
}

function jsonFromToml(value: unknown): JsonValue {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(jsonFromToml);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, jsonFromToml(entry)]),
    );
  }
  return value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
    ? value
    : String(value);
}

function stringifySavedChanges(values: JsonObject): string {
  const written = withoutBlanks(values);
  return Object.keys(written).length === 0
    ? ""
    : stringify(written as TomlTable);
}

/** A field that is still empty is null in the draft and has no line yet. */
function withoutBlanks(values: JsonObject): JsonObject {
  return Object.fromEntries(
    Object.entries(values)
      .filter(([, value]) => value !== null)
      .map(([key, value]): [string, JsonValue] => [
        key,
        isObject(value) ? withoutBlanks(value) : value,
      ])
      .filter(([, value]) => !isObject(value) || Object.keys(value).length > 0),
  );
}

/** Names the first setting that does not exist or belongs to another page. */
function savedChangesProblem(
  values: JsonValue,
  schema: readonly RuntimeConfigFieldSchemaRecord[],
): string | null {
  const byPath = new Map(schema.map((field) => [field.path, field]));
  for (const parts of leafPaths(values)) {
    const path = parts.join(".");
    const field = byPath.get(path);
    if (!field) return `There is no setting called ${path}.`;
    if (!field.editable) {
      return field.owner === "configuration_preset"
        ? `${path} comes from a preset. Change it under Presets.`
        : `${path} is managed under Network and cannot be changed here.`;
    }
  }
  return null;
}

/* Live values ------------------------------------------------------------------ */

export type LiveDifference = {
  live: JsonValue | undefined;
  path: string;
  wanted: JsonValue;
};

/**
 * Compares only what the control plane manages. The server may report more
 * keys than that, and those are not a difference.
 */
export function liveDifferences(
  live: JsonValue,
  wanted: JsonValue,
): LiveDifference[] {
  const differences: LiveDifference[] = [];
  const visit = (
    current: JsonValue | undefined,
    expected: JsonValue,
    path: string[],
  ) => {
    if (isObject(expected)) {
      for (const [key, value] of Object.entries(expected)) {
        visit(isObject(current) ? current[key] : undefined, value, [
          ...path,
          key,
        ]);
      }
      return;
    }
    if (!jsonEqual(current ?? null, expected)) {
      differences.push({
        live: current,
        path: path.join("."),
        wanted: expected,
      });
    }
  };
  visit(live, wanted, []);
  return differences;
}

/** The configuration a server reported in the output of a "read" job. */
export function liveConfigFromOutputs(
  outputs: readonly JobOutputRecord[],
): JsonObject {
  for (const output of [...outputs].reverse()) {
    if (output.stream !== "status") continue;
    let record: { runtime_config?: JsonValue; type?: string };
    try {
      record = JSON.parse(textFromBase64(output.data_base64)) as typeof record;
    } catch {
      continue;
    }
    if (record.type === "config_read" && isObject(record.runtime_config)) {
      return record.runtime_config;
    }
  }
  throw new Error("The server answered, but without its configuration.");
}

function textFromBase64(value: string): string {
  const bytes = Uint8Array.from(atob(value), (character) =>
    character.charCodeAt(0),
  );
  return new TextDecoder().decode(bytes);
}
