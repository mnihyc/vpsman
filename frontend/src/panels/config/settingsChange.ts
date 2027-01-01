import type { JsonValue } from "../../types";
import { agentSetting, combinedProblems } from "./agentSettings";
import { getAtPath, leafPaths } from "./jsonPaths";
import { patchFromEdits, type SettingEdit } from "./patchText";
import { parseTomlDocument } from "./savedChanges";
import { settingProblem } from "./settingValues";

/** One setting of a change for many servers. */
export type BulkEdit =
  /** Back to the default; the value waits for when it is set again. */
  | { action: "default"; key: string; value?: JsonValue | null }
  /** `null` means its field is still empty. */
  | { action: "set"; key: string; value: JsonValue | null };

export function bulkEditProblems(
  edits: readonly BulkEdit[],
): Record<string, string> {
  const values = new Map(
    edits.flatMap((edit) =>
      edit.action === "set" ? [[edit.key, edit.value] as const] : [],
    ),
  );
  const problems = combinedProblems((key) => values.get(key) ?? undefined);
  for (const [key, value] of values) {
    const spec = agentSetting(key);
    const problem = spec && settingProblem(spec, value);
    if (problem) problems[key] = problem;
  }
  return problems;
}

export function bulkPatch(edits: readonly BulkEdit[]): string {
  return patchFromEdits(
    edits.filter(
      (edit): edit is SettingEdit =>
        edit.action === "default" || edit.value !== null,
    ),
  );
}

/** The settings a text changes, or null when it says more than the form can. */
export function editsFromText(text: string): BulkEdit[] | null {
  const edits: BulkEdit[] = [];
  const rest: string[] = [];
  for (const line of text.split("\n")) {
    const reset = /^\s*-\s*([a-z][a-z0-9_.]*)\s*(?:#.*)?$/.exec(line)?.[1];
    if (reset) edits.push({ action: "default", key: reset });
    else rest.push(line);
  }
  const parsed = parseTomlDocument(rest.join("\n"));
  if (!parsed.ok) return null;
  for (const path of leafPaths(parsed.value)) {
    edits.push({
      action: "set",
      key: path.join("."),
      value: getAtPath(parsed.value, path) ?? null,
    });
  }
  const once = new Set(edits.map((edit) => edit.key)).size === edits.length;
  return once && edits.length > 0 && edits.every(hasField) ? edits : null;
}

function hasField(edit: BulkEdit): boolean {
  const spec = agentSetting(edit.key);
  return (
    spec !== undefined &&
    (edit.action === "default" || settingProblem(spec, edit.value) === null)
  );
}

/**
 * One change as values and as text. Whoever looks at the other side finds the
 * same change there, unless both sides were written on their own.
 */
export type SettingsChange = {
  /** What each side was when they last said the same. */
  agreed: { patch: string; text: string } | null;
  edits: readonly BulkEdit[];
  text: string;
};

export const NO_SETTINGS_CHANGE: SettingsChange = {
  agreed: null,
  edits: [],
  text: "",
};

function agree(change: SettingsChange): boolean {
  return (
    change.agreed !== null &&
    change.agreed.patch === bulkPatch(change.edits) &&
    change.agreed.text === change.text
  );
}

/** Before the text is shown: what was chosen since stands in it. */
export function withTextOfEdits(change: SettingsChange): SettingsChange {
  const { agreed, edits, text } = change;
  const patch = bulkPatch(edits);
  const written = text.trim() !== "" && text !== agreed?.text;
  if (written || patch === (agreed?.patch ?? "")) return change;
  return { agreed: patch ? { patch, text: patch } : null, edits, text: patch };
}

/** Before the form is shown: what was written since is chosen in it. */
export function withEditsOfText(change: SettingsChange): SettingsChange {
  const { agreed, text } = change;
  const chosen =
    change.edits.length > 0 && bulkPatch(change.edits) !== agreed?.patch;
  if (chosen || text === (agreed?.text ?? "")) return change;
  if (text.trim() === "") return NO_SETTINGS_CHANGE;
  const edits = editsFromText(text);
  return edits
    ? { agreed: { patch: bulkPatch(edits), text }, edits, text }
    : change;
}

/** After one side was applied. The same change on the other side is done, too. */
export function withoutSide(
  change: SettingsChange,
  side: "edits" | "text",
): SettingsChange {
  if (agree(change)) return NO_SETTINGS_CHANGE;
  return side === "edits"
    ? { ...change, agreed: null, edits: [] }
    : { ...change, agreed: null, text: "" };
}
