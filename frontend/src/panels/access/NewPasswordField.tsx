import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import { Button, Field, IconButton, TextInput } from "../../ui/controls";
import { useCopy } from "../../ui/display";
import { createPassword, MIN_PASSWORD_LENGTH } from "./passwords";

/**
 * A password one person sets for another. It has to be handed over, so it can
 * be shown, copied, or made up here. Nothing of it is kept.
 */
export function NewPasswordField({
  disabled,
  error,
  label,
  onChange,
  value,
}: {
  disabled?: boolean;
  error?: string;
  label: string;
  onChange: (value: string) => void;
  value: string;
}) {
  const [shown, setShown] = useState(false);
  const [copied, copy] = useCopy();
  return (
    <div className="stack" data-gap="sm">
      <Field
        error={error}
        hint={error ? undefined : `At least ${MIN_PASSWORD_LENGTH} characters.`}
        label={label}
      >
        <TextInput
          autoComplete="new-password"
          disabled={disabled}
          name="new_password"
          onChange={(event) => onChange(event.target.value)}
          type={shown ? "text" : "password"}
          unit={
            <IconButton
              disabled={disabled}
              icon={shown ? EyeOff : Eye}
              label={shown ? "Hide the password" : "Show the password"}
              onClick={() => setShown(!shown)}
              size="sm"
            />
          }
          value={value}
        />
      </Field>
      <div className="accLinks">
        <Button
          disabled={disabled}
          onClick={() => {
            onChange(createPassword());
            setShown(true);
          }}
          variant="link"
        >
          Make one up
        </Button>
        {value && (
          <Button onClick={() => void copy(value)} variant="link">
            {copied ? "Copied" : "Copy"}
          </Button>
        )}
      </div>
    </div>
  );
}
