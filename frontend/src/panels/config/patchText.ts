import type { JsonValue } from "../../types";
import { tomlLiteral } from "./tomlLiteral";

/** One change for many servers: a new value, or back to the default. */
export type SettingEdit =
  | { action: "default"; key: string }
  | { action: "set"; key: string; value: JsonValue };

/**
 * The text `POST /runtime-config/overrides/bulk/preview` expects:
 * `path = value` sets, `-path` removes the saved value.
 */
export function patchFromEdits(edits: readonly SettingEdit[]): string {
  return edits
    .map((edit) =>
      edit.action === "set"
        ? `${edit.key} = ${tomlLiteral(edit.value)}`
        : `-${edit.key}`,
    )
    .join("\n");
}
