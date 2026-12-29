import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import type { JsonValue } from "../../types";
import {
  DurationInput,
  IconButton,
  Segmented,
  Select,
  TextArea,
  TextInput,
} from "../../ui/controls";
import type { SettingSpec } from "./settingValues";
import { SIZE_UNITS } from "./units";

type ControlProps = {
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  id?: string;
  /** Null while the field is empty or cannot be read as a value. */
  onChange: (value: JsonValue | null) => void;
  spec: SettingSpec;
  value: JsonValue | null | undefined;
};

/** The right input for a setting, whatever it holds. */
export function SettingControl({
  id,
  onChange,
  spec,
  value,
  ...described
}: ControlProps) {
  switch (spec.kind) {
    case "switch":
      return (
        <Segmented
          label={spec.name}
          onChange={(next) => onChange(next === "on")}
          options={[
            { label: "On", value: "on" },
            { label: "Off", value: "off" },
          ]}
          size="sm"
          value={value === true ? "on" : "off"}
        />
      );
    case "choice":
      return (
        <Select
          {...described}
          id={id}
          onChange={(event) => onChange(event.target.value)}
          options={spec.choices}
          value={typeof value === "string" ? value : ""}
        />
      );
    case "duration":
      return (
        <DurationInput
          {...described}
          id={id}
          onChange={onChange}
          value={typeof value === "number" ? value : null}
        />
      );
    case "size":
      return (
        <SizeInput
          {...described}
          id={id}
          label={spec.name}
          max={spec.max}
          onChange={onChange}
          value={typeof value === "number" ? value : null}
        />
      );
    case "number":
      return (
        <NumberInput
          {...described}
          id={id}
          onChange={onChange}
          unit={spec.unit}
          value={typeof value === "number" ? value : null}
        />
      );
    case "command":
    case "list":
      return (
        <LinesInput
          {...described}
          id={id}
          onChange={onChange}
          placeholder={
            spec.kind === "command" ? "/usr/bin/program" : "One entry per line"
          }
          value={Array.isArray(value) ? value : []}
        />
      );
    case "text":
      return spec.secret ? (
        <SecretInput
          {...described}
          id={id}
          name={spec.name}
          onChange={onChange}
          value={typeof value === "string" ? value : ""}
        />
      ) : (
        <TextInput
          {...described}
          code
          id={id}
          onChange={(event) => onChange(event.target.value)}
          value={typeof value === "string" ? value : ""}
        />
      );
  }
}

type InputProps = Pick<
  ControlProps,
  "aria-describedby" | "aria-invalid" | "id"
>;

/** Hidden until somebody asks for it, on this field only. */
function SecretInput({
  name,
  onChange,
  value,
  ...rest
}: InputProps & {
  name: string;
  onChange: (value: string) => void;
  value: string;
}) {
  const [shown, setShown] = useState(false);
  return (
    <span className="cfgSecret">
      <TextInput
        {...rest}
        autoComplete="off"
        code
        onChange={(event) => onChange(event.target.value)}
        type={shown ? "text" : "password"}
        value={value}
      />
      <IconButton
        icon={shown ? EyeOff : Eye}
        label={shown ? `Hide: ${name}` : `Show: ${name}`}
        onClick={() => setShown(!shown)}
      />
    </span>
  );
}

/** Keeps what is typed until it reads as a number, so nothing turns into 0. */
function NumberInput({
  onChange,
  unit,
  value,
  ...rest
}: InputProps & {
  onChange: (value: number | null) => void;
  unit?: string;
  value: number | null;
}) {
  const [text, setText] = useState(value === null ? "" : String(value));
  const shown =
    numberFrom(text) === value ? text : value === null ? "" : String(value);
  return (
    <TextInput
      {...rest}
      inputMode="decimal"
      onChange={(event) => {
        setText(event.target.value);
        onChange(numberFrom(event.target.value));
      }}
      unit={unit}
      value={shown}
    />
  );
}

function numberFrom(text: string): number | null {
  const trimmed = text.trim();
  const value = Number(trimmed);
  return trimmed && Number.isFinite(value) ? value : null;
}

/** An amount of data as number and unit. The value is always in bytes. */
export function SizeInput({
  id,
  label,
  max,
  onChange,
  value,
  ...rest
}: InputProps & {
  label: string;
  max?: number;
  onChange: (bytes: number | null) => void;
  value: number | null;
}) {
  const units = SIZE_UNITS.filter(
    (unit) => max === undefined || unit.bytes <= max,
  );
  const [unit, setUnit] = useState(
    () =>
      [...units]
        .reverse()
        .find((entry) => value && value % entry.bytes === 0) ??
      units[Math.min(1, units.length - 1)],
  );
  const [text, setText] = useState(
    value === null ? "" : String(value / unit.bytes),
  );
  const bytes = bytesFrom(text, unit.bytes);
  const shown =
    bytes === value
      ? text
      : value === null
        ? ""
        : String(Math.round((value / unit.bytes) * 1000) / 1000);
  return (
    <span
      className="inputShell durationInput"
      data-invalid={rest["aria-invalid"] || undefined}
    >
      <input
        {...rest}
        id={id}
        inputMode="decimal"
        onChange={(event) => {
          setText(event.target.value);
          onChange(bytesFrom(event.target.value, unit.bytes));
        }}
        value={shown}
      />
      <select
        aria-label={`${label}, unit`}
        onChange={(event) => {
          const next = units.find((entry) => entry.label === event.target.value);
          if (!next) return;
          setUnit(next);
          setText(shown);
          onChange(bytesFrom(shown, next.bytes));
        }}
        value={unit.label}
      >
        {units.map((entry) => (
          <option key={entry.label} value={entry.label}>
            {entry.label}
          </option>
        ))}
      </select>
    </span>
  );
}

function bytesFrom(text: string, unit: number): number | null {
  const amount = numberFrom(text);
  return amount === null ? null : Math.round(amount * unit);
}

/** One entry per line. An empty last line belongs to typing, not to the list. */
function LinesInput({
  onChange,
  placeholder,
  value,
  ...rest
}: InputProps & {
  onChange: (lines: string[]) => void;
  placeholder?: string;
  value: readonly JsonValue[];
}) {
  const saved = value.map(String).join("\n");
  const [text, setText] = useState(saved);
  const shown = linesFrom(text).join("\n") === saved ? text : saved;
  return (
    <TextArea
      {...rest}
      code
      onChange={(event) => {
        setText(event.target.value);
        onChange(linesFrom(event.target.value));
      }}
      placeholder={placeholder}
      rows={Math.min(8, Math.max(1, shown.split("\n").length))}
      value={shown}
    />
  );
}

function linesFrom(text: string): string[] {
  const lines = text.split("\n");
  while (lines.length > 0 && !lines[lines.length - 1].trim()) lines.pop();
  return lines;
}
