import { Field, TextArea } from "../ui/controls";

/** A timed script and a one-off script use the same interpreter and limits. */
export function ShellScriptField({
  autoFocus,
  error,
  onChange,
  value,
}: {
  autoFocus?: boolean;
  error?: string;
  onChange: (value: string) => void;
  value: string;
}) {
  return (
    <Field
      error={error}
      hint="Runs with /bin/sh, unless a server is set to use another shell."
      label="Script"
    >
      <TextArea
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        autoFocus={autoFocus}
        className="runScript"
        code
        onChange={(event) => onChange(event.target.value)}
        placeholder={"set -eu\ndf -h | grep /data"}
        rows={10}
        value={value}
      />
    </Field>
  );
}
