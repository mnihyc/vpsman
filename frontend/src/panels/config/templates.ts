import { isObject } from "../../jsonObject";
import type {
  JsonValue,
  RuntimeConfigPatchGeneratorRecord,
  UpsertRuntimeConfigPatchGeneratorRequest,
} from "../../types";
import { agentSetting, type AgentSetting } from "./agentSettings";
import { asObject, type JsonObject } from "./jsonPaths";
import type { SettingKind, SettingSpec } from "./settingValues";

/**
 * A template is a saved change with blanks, such as `{{interval}}`. Filling in
 * the blanks gives a change text that can be applied to servers once.
 */
export type TemplateBlank = SettingSpec;

const BLANK = /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g;

/** Names of the blanks in the text, in reading order. */
export function blankNames(body: string): string[] {
  return [
    ...new Set([...body.matchAll(BLANK)].map((match) => match[1])),
  ];
}

/** Every blank the operator can fill in, described by the template's schema. */
export function templateBlanks(
  template: Pick<
    RuntimeConfigPatchGeneratorRecord,
    "field_schema" | "raw_generator_body"
  >,
): TemplateBlank[] {
  const fields = schemaFields(template.field_schema);
  const names = blankNames(template.raw_generator_body);
  const settings = settingsOfBlanks(template.raw_generator_body);
  const unused = Object.keys(fields).filter((name) => !names.includes(name));
  return [...names, ...unused].map((name) =>
    blankSpec(name, fields[name], settings.get(name)),
  );
}

/**
 * The setting that gets the value of a blank, as in
 * `telemetry_interval_secs = {{every}}`. It says what may be entered, so
 * nobody has to describe that again.
 */
function settingsOfBlanks(body: string): ReadonlyMap<string, AgentSetting> {
  const found = new Map<string, AgentSetting>();
  let section = "";
  for (const line of body.split("\n")) {
    const header = /^\s*\[\s*([\w.-]+)\s*\]/.exec(line);
    if (header) {
      section = `${header[1]}.`;
      continue;
    }
    const [, key, blank] =
      /^\s*([\w.-]+)\s*=\s*\{\{\s*([\w.-]+)\s*\}\}\s*(?:#.*)?$/.exec(line) ?? [];
    const setting = key ? agentSetting(section + key) : undefined;
    if (setting && !found.has(blank)) found.set(blank, setting);
  }
  return found;
}

function schemaFields(schema: JsonValue): Record<string, JsonObject> {
  const root = asObject(schema);
  const fields = isObject(root.fields) ? root.fields : asObject(root.properties);
  return Object.fromEntries(
    Object.entries(fields).map(([name, field]) => [name, asObject(field)]),
  );
}

function blankSpec(
  name: string,
  field: JsonObject = {},
  setting?: AgentSetting,
): TemplateBlank {
  const choices = Array.isArray(field.enum)
    ? field.enum.filter((value): value is string => typeof value === "string")
    : [];
  // What the template says itself comes first, also when it does not fit.
  const known =
    setting &&
    (field.type === undefined || blankTypeOf(field) === KIND_TYPES[setting.kind])
      ? setting
      : undefined;
  return {
    check: known?.check,
    choices: choices.length
      ? choices.map((value) => ({ label: value, value }))
      : known?.choices,
    decimals: field.type === "number",
    defaultValue: field.default ?? known?.defaultValue,
    help:
      typeof field.description === "string" ? field.description : known?.help,
    key: name,
    kind: choices.length
      ? "choice"
      : (known?.kind ?? blankKind(name, field.type)),
    max: typeof field.maximum === "number" ? field.maximum : known?.max,
    min: typeof field.minimum === "number" ? field.minimum : known?.min,
    name:
      typeof field.title === "string"
        ? field.title
        : (known?.name ?? readableName(name)),
    unit: known?.unit,
  };
}

function blankKind(name: string, type: JsonValue | undefined): SettingKind {
  if (type === "boolean") return "switch";
  if (type === "array") return "list";
  if (type === "integer" || type === "number") {
    if (/_secs$/.test(name)) return "duration";
    return /_bytes$/.test(name) ? "size" : "number";
  }
  return "text";
}

function readableName(name: string): string {
  const words = name
    .split(".")
    .pop()!
    .replace(/_(secs|bytes)$/, "")
    .replace(/[_-]/g, " ");
  return words ? words[0].toUpperCase() + words.slice(1) : name;
}

/** Starting values of the form: the schema's default, else something valid. */
export function blankValues(blanks: readonly TemplateBlank[]): JsonObject {
  return Object.fromEntries(
    blanks.map((blank) => [blank.key, startingValue(blank)]),
  );
}

function startingValue(blank: TemplateBlank): JsonValue {
  if (blank.defaultValue !== undefined) return blank.defaultValue;
  switch (blank.kind) {
    case "choice":
      return blank.choices?.[0]?.value ?? "";
    case "duration":
    case "number":
    case "size":
      return blank.min ?? 1;
    case "command":
    case "list":
      return [];
    case "switch":
      return true;
    case "text":
      return "";
  }
}

/* Editing ------------------------------------------------------------------------ */

export type BlankType = "boolean" | "integer" | "array" | "string";

export const BLANK_TYPES: ReadonlyArray<{ label: string; value: BlankType }> = [
  { label: "Text", value: "string" },
  { label: "Number", value: "integer" },
  { label: "On or off", value: "boolean" },
  { label: "List", value: "array" },
];

const KIND_TYPES: Record<SettingKind, BlankType> = {
  choice: "string",
  command: "array",
  duration: "integer",
  list: "array",
  number: "integer",
  size: "integer",
  switch: "boolean",
  text: "string",
};

export type TemplateDraft = {
  /** What a blank had as another kind, by blank. It comes back with the kind. */
  aside: Record<string, BlankAside>;
  body: string;
  category: string;
  description: string;
  /** Extra notes for tools that read templates; not used by the console. */
  docs: JsonObject;
  domain: string;
  fields: Record<string, JsonObject>;
  id: string | null;
  name: string;
};

type BlankAside = {
  /** What stands in for a value the present kind cannot hold. Nobody chose it. */
  filler?: JsonValue;
  kinds: Partial<Record<BlankType, JsonObject>>;
};

export function newTemplateDraft(body = ""): TemplateDraft {
  return {
    aside: {},
    body,
    category: "",
    description: "",
    docs: { affected_sections: [], expandable: true, patch_only: true },
    domain: "",
    fields: {},
    id: null,
    name: "",
  };
}

export function templateDraft(
  template: RuntimeConfigPatchGeneratorRecord,
  { copy = false }: { copy?: boolean } = {},
): TemplateDraft {
  return {
    aside: {},
    body: template.raw_generator_body,
    category: template.category,
    description: template.description,
    docs: asObject(template.docs_metadata),
    domain: template.domain,
    fields: schemaFields(template.field_schema),
    id: copy ? null : template.id,
    name: copy ? `${template.name} copy` : template.name,
  };
}

/**
 * Changes what a blank accepts. Its starting value goes along when the new kind
 * can hold it; otherwise the blank gets back what it had as that kind.
 */
export function withBlankType(
  draft: TemplateDraft,
  name: string,
  type: BlankType,
): TemplateDraft {
  const field = draftField(draft, name);
  const { default: start, enum: choices, ...rest } = field;
  const aside = draft.aside[name];
  const kept = aside?.kinds[type];
  const same = aside?.filler === start ? undefined : startAs(start, type);
  const own: JsonObject =
    same === undefined || same === kept?.default
      ? (kept ?? { default: TYPE_DEFAULTS[type] })
      : { default: same };
  return {
    ...withBlank(draft, name, { ...rest, type, ...own }),
    aside: {
      ...draft.aside,
      [name]: {
        filler: same === undefined && !kept ? own.default : undefined,
        kinds: {
          ...aside?.kinds,
          [blankTypeOf(field)]: {
            default: start,
            ...(choices === undefined ? {} : { enum: choices }),
          },
        },
      },
    },
  };
}

/** A starting value as another kind would hold it, if it can. */
function startAs(start: JsonValue, type: BlankType): JsonValue | undefined {
  const [value, ...more] = Array.isArray(start) ? start : [start];
  if (more.length > 0 || value === "") return undefined;
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  if (type === "string") return String(value);
  if (type === "array") return [String(value)];
  return type === "integer" && Number.isInteger(Number(value))
    ? Number(value)
    : undefined;
}

export function withBlankDefault(
  draft: TemplateDraft,
  name: string,
  value: JsonValue,
): TemplateDraft {
  return withBlank(draft, name, { ...draftField(draft, name), default: value });
}

function withBlank(
  draft: TemplateDraft,
  name: string,
  field: JsonObject,
): TemplateDraft {
  return { ...draft, fields: { ...draft.fields, [name]: field } };
}

/**
 * One blank as it will be saved. The API renders the template with its default
 * values before it accepts it, so every blank needs one. Until somebody says
 * something else, a blank accepts what the setting it is for accepts.
 */
export function draftField(draft: TemplateDraft, name: string): JsonObject {
  const field = draft.fields[name] ?? {};
  const setting = draft.fields[name]
    ? undefined
    : settingsOfBlanks(draft.body).get(name);
  const type = setting ? KIND_TYPES[setting.kind] : blankTypeOf(field);
  return {
    type,
    ...field,
    default:
      field.default ??
      (Array.isArray(field.enum) && field.enum.length > 0
        ? field.enum[0]
        : (setting?.defaultValue ?? TYPE_DEFAULTS[type])),
  };
}

const TYPE_DEFAULTS: Record<BlankType, JsonValue> = {
  array: [],
  boolean: true,
  integer: 1,
  string: "",
};

export function blankTypeOf(field: JsonObject): BlankType {
  const { type } = field;
  if (type === "boolean" || type === "array") return type;
  return type === "integer" || type === "number" ? "integer" : "string";
}

export type TemplateProblems = Partial<
  Record<"body" | "description" | "name", string>
>;

/** What is missing, by field. Empty when the template can be saved. */
export function templateMissing(draft: TemplateDraft): TemplateProblems {
  return {
    ...(draft.name.trim() ? {} : { name: "Enter a name" }),
    ...(draft.description.trim()
      ? {}
      : { description: "Describe what the template does" }),
    ...(draft.body.trim() ? {} : { body: "Enter at least one line to change" }),
  };
}

export function templateRequest(
  draft: TemplateDraft,
): UpsertRuntimeConfigPatchGeneratorRequest {
  const names = blankNames(draft.body);
  return {
    category: draft.category.trim() || "custom",
    confirmed: true,
    description: draft.description.trim(),
    docs_metadata: draft.docs,
    domain: draft.domain.trim() || "agent",
    field_schema: {
      fields: Object.fromEntries(
        names.map((name) => [name, draftField(draft, name)]),
      ),
    },
    id: draft.id,
    name: draft.name.trim(),
    // The control plane only fills blanks that are written without spaces.
    raw_generator_body: draft.body.replace(BLANK, "{{$1}}"),
  };
}
