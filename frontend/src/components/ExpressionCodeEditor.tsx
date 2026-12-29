import { useEffect, useRef, type MutableRefObject } from "react";
import { Compartment } from "@codemirror/state";
import { placeholder as editorPlaceholder } from "@codemirror/view";
import { EditorView, minimalSetup } from "codemirror";
import {
  expressionHighlighting,
  metricConditionHighlighting,
} from "../expressionHighlighting";
import "./expressionEditor.css";

/** The editor ships its own look, so the tokens go in through its theme. */
const THEME = EditorView.theme({
  "&": { background: "none", color: "var(--ink)" },
  "&.cm-focused": { outline: "none" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground":
    { background: "var(--accent-soft)" },
  ".cm-content": {
    caretColor: "var(--ink)",
    minHeight: "54px",
    padding: "7px 0",
  },
  ".cm-cursor": { borderLeftColor: "var(--ink)" },
  ".cm-line": { padding: "0 10px" },
  ".cm-placeholder": { color: "var(--ink-3)" },
  ".cm-scroller": {
    fontFamily: "var(--font-code)",
    fontSize: "var(--fs-sm)",
    lineHeight: "1.6",
    maxHeight: "320px",
  },
});

/**
 * Text field with syntax colors for conditions. The form that owns the value
 * checks it and says what is wrong.
 */
export function ExpressionCodeEditor({
  ariaLabel,
  className = "",
  describedBy,
  editorRef,
  invalid = false,
  mode = "search",
  onChange,
  placeholder = "",
  value,
}: {
  ariaLabel: string;
  className?: string;
  describedBy?: string;
  editorRef?: MutableRefObject<EditorView | null>;
  invalid?: boolean;
  /** "plain" is for text without conditions, such as a message. */
  mode?: "metric" | "plain" | "search";
  onChange: (value: string) => void;
  placeholder?: string;
  value: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const internalViewRef = useRef<EditorView | null>(null);
  const viewRef = editorRef ?? internalViewRef;
  const configurationRef = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  function configuration() {
    return [
      mode === "metric"
        ? metricConditionHighlighting
        : mode === "search"
          ? expressionHighlighting
          : [],
      editorPlaceholder(placeholder),
      EditorView.contentAttributes.of({
        "aria-label": ariaLabel,
        "aria-multiline": "true",
        ...(describedBy ? { "aria-describedby": describedBy } : {}),
        ...(invalid ? { "aria-invalid": "true" } : {}),
      }),
    ];
  }

  useEffect(() => {
    if (!containerRef.current) return;
    const view = new EditorView({
      doc: value,
      parent: containerRef.current,
      extensions: [
        minimalSetup,
        THEME,
        EditorView.lineWrapping,
        configurationRef.current.of(configuration()),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // The view is created once; later changes are dispatched into it below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: configurationRef.current.reconfigure(configuration()),
    });
    // `configuration` only depends on the listed values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ariaLabel, describedBy, invalid, mode, placeholder]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || view.state.doc.toString() === value) return;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
    });
  }, [value, viewRef]);

  return (
    <div
      className={`codeEditor ${className}`.trim()}
      data-invalid={invalid || undefined}
      ref={containerRef}
    />
  );
}
