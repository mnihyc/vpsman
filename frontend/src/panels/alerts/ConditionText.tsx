import type { EditorView } from "codemirror";
import { useRef } from "react";
import { ExpressionCodeEditor } from "../../components/ExpressionCodeEditor";
import { Select } from "../../ui/controls";
import { Disclosure } from "../../ui/page";
import { conditionValues } from "./checkValues";
import { InsertMenu } from "./InsertMenu";
import { MEASURES, type DataSource, type MeasureId } from "./measures";

const DATA_SOURCES: ReadonlyArray<{ label: string; value: DataSource }> = [
  { label: "CPU, memory, disk and traffic", value: "telemetry.combined" },
  { label: "Server connection", value: "agent.status" },
  { label: "Server access", value: "agent.access" },
  { label: "Tunnel checks", value: "tunnel.adapter" },
  { label: "Tunnel traffic", value: "tunnel.traffic" },
  { label: "Job results", value: "job.terminal" },
  { label: "Failed backups", value: "backup.failure" },
  { label: "Skipped servers", value: "job.capability" },
];

/** A condition as the control plane stores it, for everything choices cannot say. */
export function ConditionText({
  invalid,
  label,
  onChange,
  onMeasure,
  source,
  value,
}: {
  invalid: boolean;
  label: string;
  onChange: (value: string) => void;
  /** Starts over with other data. Leave out where the data is given. */
  onMeasure?: (measure: MeasureId) => void;
  source: string;
  value: string;
}) {
  const editor = useRef<EditorView | null>(null);
  const metric = source === "telemetry.combined";

  function insert(text: string) {
    const view = editor.current;
    if (!view) return;
    view.dispatch(view.state.replaceSelection(text));
    window.setTimeout(() => view.focus());
  }

  return (
    <div className="alertText">
      <div className="alertTextTools">
        {onMeasure && (
          <Select
            aria-label="Data"
            onChange={(event) => {
              const first = MEASURES.find(
                (measure) => measure.source === event.target.value,
              );
              if (first) onMeasure(first.id);
            }}
            options={DATA_SOURCES}
            value={source}
          />
        )}
        <InsertMenu
          items={conditionValues(source)}
          label="Insert value"
          onInsert={insert}
        />
      </div>
      <ExpressionCodeEditor
        ariaLabel={label}
        editorRef={editor}
        invalid={invalid}
        mode={metric ? "metric" : "search"}
        onChange={onChange}
        value={value}
      />
      <Disclosure label="How to write it">
        <div className="expressionEditorHelp">
          {metric ? (
            <>
              <p>
                Compare measurements with <code>&gt;</code>, <code>&gt;=</code>,{" "}
                <code>&lt;</code>, <code>&lt;=</code>, <code>=</code> and{" "}
                <code>!=</code>. Join comparisons with <code>&amp;&amp;</code>{" "}
                (and), <code>||</code> (or) and <code>!</code> (not).
              </p>
              <p>
                CPU, memory and disk go from 0 to 1, so 90% is <code>0.9</code>.
                Traffic is in bytes: write <code>500GB</code> or{" "}
                <code>2TiB</code>.
              </p>
              <p>
                You can calculate:{" "}
                <code>
                  traffic.cycle.total &gt;= 0.8 * traffic.quota.total
                </code>
              </p>
            </>
          ) : (
            <>
              <p>
                Compare a value with <code>=</code> or <code>!=</code>, or with a
                list: <code>evidence.status in [offline, stale]</code>. In a list,{" "}
                <code>*</code> stands for any text.
              </p>
              <p>
                Join comparisons with <code>&amp;&amp;</code> (and),{" "}
                <code>||</code> (or) and <code>!</code> (not).
              </p>
            </>
          )}
          <p>
            Text after <code>#</code> is a note for people, up to the end of the
            line.
          </p>
        </div>
      </Disclosure>
    </div>
  );
}
