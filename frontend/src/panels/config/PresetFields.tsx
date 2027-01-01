import { useId } from "react";
import { NumberedTextarea } from "../../components/NumberedTextarea";
import type { ConfigurationBehavior, JsonValue } from "../../types";
import {
  ChoiceCards,
  DurationInput,
  Field,
  Select,
  TextInput,
} from "../../ui/controls";
import { useLastOf } from "../../useLastOf";
import { FieldGroup } from "./FactFields";
import { asObject, type JsonObject } from "./jsonPaths";
import {
  CLEANUP_CHOICES,
  commandField,
  definitionForSource,
  definitionText,
  ENVIRONMENT_CHOICES,
  pathFields,
  sourceOptions,
  TERMINAL_CHOICES,
  type DefinitionText,
} from "./presetDefinitions";
import { SizeInput } from "./SettingControl";

export type PresetDefinitionDraft = {
  definition: JsonObject;
  /** Lists exactly as typed, one entry per line. */
  text: DefinitionText;
};

/** The questions one behavior asks. Only fields the chosen source uses. */
export function PresetFields({
  behavior,
  draft,
  onChange,
}: {
  behavior: ConfigurationBehavior;
  draft: PresetDefinitionDraft;
  onChange: (draft: PresetDefinitionDraft) => void;
}) {
  const { definition, text } = draft;
  const lastOf = useLastOf(draft, `${behavior} ${textOf(definition.source)}`);
  const set = (key: string, value: JsonValue) =>
    onChange({ ...draft, definition: { ...definition, [key]: value } });
  const type = (key: string, value: string) =>
    onChange({ ...draft, text: { ...text, [key]: value } });
  const command = (key: string, label: string, hint?: string) => (
    <CommandFields
      command={asObject(definition[key])}
      hint={hint}
      key={key}
      label={label}
      onChange={(next) => set(key, next)}
      onType={(value) => type(`${key}.argv`, value)}
      text={text[`${key}.argv`] ?? ""}
    />
  );

  if (behavior === "ospf_update_command") {
    return (
      <>
        <p className="muted cfgHint">
          Both programs run directly, without a shell. These words are filled
          in: <code>{"{plan_id}"}</code>, <code>{"{interface}"}</code>,{" "}
          <code>{"{endpoint_side}"}</code> and, for the change,{" "}
          <code>{"{desired_cost}"}</code>.
        </p>
        {command(
          "status_command",
          "Read the cost",
          "Prints one number from 1 to 65535.",
        )}
        {command(
          "update_command",
          "Change the cost",
          "Ends with an exit code other than 0 when it fails. The cost is read again afterwards.",
        )}
      </>
    );
  }

  if (behavior === "command_execution") {
    return (
      <>
        <LinesField
          hint="The first line is the program. The command is added at the end."
          label="Shell"
          onChange={(value) => type("shell_script_argv", value)}
          value={text.shell_script_argv ?? ""}
        />
        <Field
          hint="Empty means the folder the agent runs in"
          label="Working folder"
          optional
        >
          <TextInput
            code
            onChange={(event) =>
              set("working_directory", event.target.value.trim() || null)
            }
            placeholder="/root"
            value={textOf(definition.working_directory)}
          />
        </Field>
        <Field label="Variables a command can see">
          <Select
            onChange={(event) => set("environment_policy", event.target.value)}
            options={ENVIRONMENT_CHOICES}
            value={textOf(definition.environment_policy)}
          />
        </Field>
        <LinesField
          hint="Names, one per line. Kept even when the rest is hidden."
          label="Also keep these"
          onChange={(value) => type("environment_keep", value)}
          optional
          value={text.environment_keep ?? ""}
        />
        <LinesField
          hint="NAME=value, one per line"
          label="Set for every command"
          onChange={(value) => type("environment_set", value)}
          optional
          value={text.environment_set ?? ""}
        />
        <Field label="Terminal">
          <Select
            onChange={(event) => set("pty_policy", event.target.value)}
            options={TERMINAL_CHOICES}
            value={textOf(definition.pty_policy)}
          />
        </Field>
        <Field
          hint="When a command runs out of time or is stopped"
          label="What is stopped"
        >
          <Select
            onChange={(event) => set("process_cleanup", event.target.value)}
            options={CLEANUP_CHOICES}
            value={textOf(definition.process_cleanup)}
          />
        </Field>
      </>
    );
  }

  const source = textOf(definition.source);
  const own = commandField(behavior, source);
  return (
    <>
      <ChoiceCards
        label="Source"
        onChange={(next) => {
          const fresh = definitionForSource(behavior, next);
          onChange(
            lastOf(`${behavior} ${next}`) ?? {
              definition: fresh,
              text: definitionText(fresh),
            },
          );
        }}
        options={sourceOptions(behavior).map((option) => ({
          description: option.detail,
          label: option.label,
          value: option.value,
        }))}
        value={source}
      />
      {pathFields(behavior, source).map(({ key, label }) => (
        <Field key={key} label={label}>
          <TextInput
            code
            onChange={(event) => set(key, event.target.value)}
            value={textOf(definition[key])}
          />
        </Field>
      ))}
      {behavior === "latency_probe" && source === "configured_ping_argv" && (
        <LinesField
          hint="The first line is the full path of the program, then one argument per line."
          label="Ping program"
          onChange={(value) => type("probe_ping_argv", value)}
          value={text.probe_ping_argv ?? ""}
        />
      )}
      {own && command(own, "Own command")}
    </>
  );
}

function CommandFields({
  command,
  hint,
  label,
  onChange,
  onType,
  text,
}: {
  command: JsonObject;
  hint?: string;
  label: string;
  onChange: (command: JsonObject) => void;
  onType: (text: string) => void;
  text: string;
}) {
  const sizeId = useId();
  return (
    <FieldGroup title={label}>
      <LinesField
        hint={hint}
        label="Program and arguments, one per line"
        onChange={onType}
        value={text}
      />
      <div className="cfgPair">
        <Field label="Time limit">
          <DurationInput
            maxUnit="minutes"
            onChange={(seconds) =>
              onChange({ ...command, max_timeout_secs: seconds })
            }
            value={numberOf(command.max_timeout_secs)}
          />
        </Field>
        <Field label="Output limit">
          <SizeInput
            id={sizeId}
            label="Output limit"
            max={65536}
            onChange={(bytes) =>
              onChange({ ...command, max_output_bytes: bytes })
            }
            value={numberOf(command.max_output_bytes)}
          />
        </Field>
      </div>
    </FieldGroup>
  );
}

function LinesField({
  hint,
  label,
  onChange,
  optional,
  value,
}: {
  hint?: string;
  label: string;
  onChange: (value: string) => void;
  optional?: boolean;
  value: string;
}) {
  return (
    <Field hint={hint} label={label} optional={optional}>
      <NumberedTextarea
        onChange={(event) => onChange(event.target.value)}
        rows={Math.min(14, Math.max(2, value.split("\n").length + 1))}
        spellCheck={false}
        value={value}
      />
    </Field>
  );
}

function textOf(value: JsonValue | undefined): string {
  return typeof value === "string" ? value : "";
}

function numberOf(value: JsonValue | undefined): number | null {
  return typeof value === "number" ? value : null;
}
