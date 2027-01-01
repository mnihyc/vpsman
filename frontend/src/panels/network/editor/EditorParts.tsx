import { ChevronRight } from "lucide-react";
import { useRef, type InputHTMLAttributes, type ReactNode } from "react";
import { NumberedTextarea } from "../../../components/NumberedTextarea";
import { VpsCombobox } from "../../../components/VpsCombobox";
import { useConsole } from "../../../console/ConsoleContext";
import { Field, Select, TextInput } from "../../../ui/controls";
import { Dot } from "../../../ui/display";
import type { TunnelPlanForm } from "../tunnelForm";
import type { EditorSection } from "./tunnelProblems";
import { fieldId, type TunnelEditorState } from "./useTunnelEditor";

/** Fields whose value is typed or picked as plain text. */
type TextField = {
  [Key in keyof TunnelPlanForm]: TunnelPlanForm[Key] extends string
    ? Key
    : never;
}[keyof TunnelPlanForm];

type FieldLook = {
  help?: ReactNode;
  hint?: ReactNode;
  label: string;
  optional?: boolean;
};

/** One text or number of the tunnel, with its problem written below it. */
export function DraftInput({
  editor,
  field,
  help,
  hint,
  label,
  optional,
  unit,
  ...input
}: FieldLook & {
  editor: TunnelEditorState;
  field: TextField;
  unit?: ReactNode;
} & Pick<
    InputHTMLAttributes<HTMLInputElement>,
    "inputMode" | "maxLength" | "placeholder"
  >) {
  return (
    <Field
      error={editor.problemAt(field)}
      help={help}
      hint={hint}
      label={label}
      optional={optional}
    >
      <TextInput
        {...input}
        id={fieldId(field)}
        onChange={(event) =>
          editor.change({ [field]: event.target.value } as Partial<TunnelPlanForm>)
        }
        unit={unit}
        value={editor.form[field]}
      />
    </Field>
  );
}

export function DraftSelect({
  children,
  editor,
  field,
  help,
  hint,
  label,
}: FieldLook & {
  children: ReactNode;
  editor: TunnelEditorState;
  field: TextField;
}) {
  return (
    <Field
      error={editor.problemAt(field)}
      help={help}
      hint={hint}
      label={label}
    >
      <Select
        id={fieldId(field)}
        onChange={(event) =>
          editor.change({ [field]: event.target.value } as Partial<TunnelPlanForm>)
        }
        value={editor.form[field]}
      >
        {children}
      </Select>
    </Field>
  );
}

export function DraftLines({
  editor,
  field,
  help,
  hint,
  label,
  placeholder,
}: FieldLook & {
  editor: TunnelEditorState;
  field: TextField;
  placeholder?: string;
}) {
  return (
    <Field
      error={editor.problemAt(field)}
      help={help}
      hint={hint}
      label={label}
      optional
    >
      <NumberedTextarea
        id={fieldId(field)}
        onChange={(event) =>
          editor.change({ [field]: event.target.value } as Partial<TunnelPlanForm>)
        }
        placeholder={placeholder}
        rows={3}
        spellCheck={false}
        value={editor.form[field]}
      />
    </Field>
  );
}

export function DraftServer({
  editor,
  field,
  label,
  other,
}: {
  editor: TunnelEditorState;
  field: "leftClientId" | "rightClientId";
  label: string;
  other: string;
}) {
  const { agents } = useConsole();
  const id = fieldId(field);
  const problem = editor.problemAt(field);
  // The picker labels its own input, so this frame only adds the message.
  return (
    <div className="field">
      <span className="fieldLabel">
        <label htmlFor={id}>{label}</label>
      </span>
      <VpsCombobox
        agents={agents}
        ariaLabel={label}
        excludeIds={other ? [other] : []}
        inputId={id}
        onChange={(clientId) => editor.change({ [field]: clientId })}
        value={editor.form[field]}
      />
      {problem && (
        <span className="fieldError" role="alert">
          {problem}
        </span>
      )}
    </div>
  );
}

/**
 * One part of the form under its own heading. What people set for a tunnel is
 * there without a click. A part that somebody folded says in one line what is
 * set inside, and opens by itself when something in it is wrong.
 */
export function EditorFold({
  children,
  editor,
  section,
  summary,
  title,
}: {
  children: ReactNode;
  editor: TunnelEditorState;
  section: EditorSection;
  summary: ReactNode;
  title: string;
}) {
  const fold = useRef<HTMLDetailsElement>(null);
  const wrong = editor.sectionHasProblem(section);
  return (
    <details
      className="netFold"
      onToggle={(event) =>
        editor.openSection(section, event.currentTarget.open)
      }
      open={editor.open.has(section)}
      ref={fold}
    >
      <summary
        onClick={() => {
          // The browser opens or closes it right after this.
          if (fold.current) editor.rememberFold(section, fold.current.open);
        }}
      >
        <ChevronRight aria-hidden />
        <strong>{title}</strong>
        <span className="netFoldSummary">{summary}</span>
        {wrong && (
          <span className="netFoldProblem">
            <Dot tone="bad" /> Needs a look
          </span>
        )}
      </summary>
      <div className="netFoldBody">{children}</div>
    </details>
  );
}
