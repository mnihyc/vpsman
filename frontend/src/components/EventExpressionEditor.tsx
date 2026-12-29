import { ChevronDown } from "lucide-react";
import { useId, useRef, type ReactNode } from "react";
import type { EditorView } from "codemirror";
import { parseSearchExpression } from "../searchExpression";
import { searchProblem } from "../searchProblem";
import { Button, Menu } from "../ui/controls";
import { Disclosure } from "../ui/page";
import { ExpressionCodeEditor } from "./ExpressionCodeEditor";

/**
 * A condition about events, written as text. "Insert" puts a known event or
 * filter at the cursor and leaves the rest of the draft alone.
 */
export function EventExpressionEditor({
  ariaLabel,
  descriptions,
  onChange,
  suggestions,
  validationError,
  value,
}: {
  ariaLabel: string;
  descriptions: ReactNode;
  onChange: (value: string) => void;
  suggestions: readonly string[];
  validationError?: string | null;
  value: string;
}) {
  const viewRef = useRef<EditorView | null>(null);
  const helpId = useId();
  const error =
    validationError ?? searchProblem(parseSearchExpression(value).error);

  function insert(snippet: string) {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch(view.state.replaceSelection(snippet));
    // The menu gives focus back to its button first.
    window.setTimeout(() => view.focus());
  }

  return (
    <div className="expressionEditor">
      <div className="expressionEditorHead">
        <span>{ariaLabel}</span>
        <Menu
          items={suggestions.map((suggestion) => ({
            label: suggestion,
            onSelect: () => insert(suggestion),
          }))}
          label="Insert event or filter"
          trigger={
            <Button iconRight={ChevronDown} size="sm" variant="quiet">
              Insert
            </Button>
          }
        />
      </div>
      <ExpressionCodeEditor
        ariaLabel={ariaLabel}
        describedBy={helpId}
        editorRef={viewRef}
        invalid={Boolean(error)}
        onChange={onChange}
        value={value}
      />
      <span
        className={error ? "fieldError" : "fieldHint"}
        id={helpId}
        role={error ? "alert" : undefined}
      >
        {error ?? "&& means and, || means or, ! means not"}
      </span>
      <Disclosure label="How this works">
        <div className="expressionEditorHelp">
          {descriptions}
          <p>
            Text after <code>#</code> is a note for people, up to the end of the
            line. <code>/* … */</code> can span lines.
          </p>
        </div>
      </Disclosure>
    </div>
  );
}
