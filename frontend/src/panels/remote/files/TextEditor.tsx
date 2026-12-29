import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { Compartment, EditorState } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { basicSetup, EditorView } from "codemirror";
import { useEffect, useRef } from "react";
import { languageFor } from "./editorLanguages";
import { lineBreakOf } from "./textDocument";

/** Colors come from the style sheet, so that they follow the theme. */
const highlighting = HighlightStyle.define([
  { class: "remCodeComment", tag: [tags.comment, tags.meta] },
  { class: "remCodeKeyword", tag: [tags.keyword, tags.operatorKeyword] },
  { class: "remCodeString", tag: [tags.string, tags.special(tags.string)] },
  {
    class: "remCodeNumber",
    tag: [tags.number, tags.bool, tags.null, tags.atom],
  },
  {
    class: "remCodeName",
    tag: [tags.propertyName, tags.attributeName, tags.definition(tags.variableName)],
  },
  { class: "remCodeType", tag: [tags.typeName, tags.className, tags.tagName] },
  { class: "remCodeHeading", tag: tags.heading },
]);

/**
 * The text of one file. It starts with `initialText` and keeps the text itself
 * from then on; mount another one to replace it from outside.
 */
export default function TextEditor({
  initialText,
  label,
  onChange,
  onSave,
  path,
  readOnly,
  wrap,
}: {
  initialText: string;
  label: string;
  onChange: (text: string) => void;
  onSave: () => void;
  path: string;
  readOnly: boolean;
  wrap: boolean;
}) {
  const place = useRef<HTMLDivElement>(null);
  const editor = useRef<{
    editable: Compartment;
    view: EditorView;
    wrapping: Compartment;
  } | null>(null);
  const latest = useRef({ initialText, label, onChange, onSave, readOnly, wrap });
  latest.current = { initialText, label, onChange, onSave, readOnly, wrap };

  useEffect(() => {
    const editable = new Compartment();
    const language = new Compartment();
    const wrapping = new Compartment();
    const { initialText: text, label: name, readOnly: locked, wrap: wraps } =
      latest.current;
    const view = new EditorView({
      parent: place.current!,
      state: EditorState.create({
        doc: text,
        extensions: [
          // Saving changes only what was edited: line endings stay.
          EditorState.lineSeparator.of(lineBreakOf(text)),
          keymap.of([
            {
              key: "Mod-s",
              preventDefault: true,
              run: () => {
                latest.current.onSave();
                return true;
              },
            },
          ]),
          basicSetup,
          syntaxHighlighting(highlighting),
          language.of([]),
          wrapping.of(wraps ? EditorView.lineWrapping : []),
          editable.of(EditorState.readOnly.of(locked)),
          EditorView.contentAttributes.of({ "aria-label": name }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              latest.current.onChange(update.state.sliceDoc());
            }
          }),
        ],
      }),
    });
    editor.current = { editable, view, wrapping };
    view.focus();
    let left = false;
    void languageFor(path)?.()
      .then((extension) => {
        if (!left) view.dispatch({ effects: language.reconfigure(extension) });
      })
      // Without its colors a file is still readable and editable.
      .catch(() => undefined);
    return () => {
      left = true;
      editor.current = null;
      view.destroy();
    };
  }, [path]);

  useEffect(() => {
    const current = editor.current;
    current?.view.dispatch({
      effects: [
        current.wrapping.reconfigure(wrap ? EditorView.lineWrapping : []),
        current.editable.reconfigure(EditorState.readOnly.of(readOnly)),
      ],
    });
  }, [readOnly, wrap]);

  return <div className="remEditorText" ref={place} />;
}
