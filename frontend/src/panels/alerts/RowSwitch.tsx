import { Switch } from "../../ui/controls";

/** An on/off switch inside a table row; using it does not open the row. */
export function RowSwitch({
  checked,
  disabled,
  name,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  /** What is switched, for people who only hear the control. */
  name: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <span
      className="alertRowSwitch"
      onClick={(event) => event.stopPropagation()}
    >
      <Switch
        checked={checked}
        disabled={disabled}
        label={<span className="srOnly">{name}</span>}
        onChange={onChange}
      />
    </span>
  );
}
