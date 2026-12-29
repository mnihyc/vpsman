import type { ReactNode } from "react";
import { HelpTip } from "../../ui/controls";

/** One choice: what it is, the control, and what it means right now. */
export function PreferenceRow({
  children,
  group = false,
  help,
  htmlFor,
  label,
  note,
}: {
  children: ReactNode;
  /** The row holds several controls, which its name belongs to. */
  group?: boolean;
  help?: string;
  /** The field that the name is for. Other controls carry their own name. */
  htmlFor?: string;
  label: string;
  note?: ReactNode;
}) {
  return (
    <div
      aria-label={group ? label : undefined}
      className="cfgRow"
      role={group ? "group" : undefined}
    >
      <div className="cfgRowName">
        {htmlFor ? (
          <label htmlFor={htmlFor}>{label}</label>
        ) : (
          <span>{label}</span>
        )}
        {help && <HelpTip label={label}>{help}</HelpTip>}
      </div>
      <div className="cfgRowValue">{children}</div>
      <div className="cfgRowSide">{note && <span>{note}</span>}</div>
    </div>
  );
}
