import { TUNNEL_SIDES } from "../../../tunnelEnds";
import { ChoiceCards } from "../../../ui/controls";
import { AdapterSelect } from "../adapters/AdapterSelect";
import { MANAGER_LABELS } from "../networkText";
import { EditorFold } from "./EditorParts";
import { fieldId, type TunnelEditorState } from "./useTunnelEditor";

/** Who creates the interface: vpsman, a script, or somebody else. */
export function RunFields({ editor }: { editor: TunnelEditorState }) {
  const { adapters, change, form, names, problemAt } = editor;
  const script = (id: string) =>
    adapters.find((adapter) => adapter.id === id)?.name;
  const scripts = [
    ...new Set(
      TUNNEL_SIDES.flatMap(
        (side) => script(form[`${side}RuntimeDefinitionId`]) ?? [],
      ),
    ),
  ];
  const problem = problemAt("runtimeManager");
  return (
    <EditorFold
      editor={editor}
      section="run"
      summary={`${MANAGER_LABELS[form.runtimeManager]}${form.runtimeManager === "custom_adapter" && scripts.length > 0 ? `: ${scripts.join(" and ")}` : ""}`}
      title="Who runs it"
    >
      <div className="netForm">
        <div id={fieldId("runtimeManager")} tabIndex={-1}>
          <ChoiceCards
            label="Who runs it"
            onChange={(runtimeManager) => change({ runtimeManager })}
            options={[
              {
                description: "Sets it up on both servers and keeps it that way.",
                label: MANAGER_LABELS.agent_builtin,
                value: "agent_builtin",
              },
              {
                description:
                  "vpsman calls your own commands to start, stop and check it.",
                label: MANAGER_LABELS.custom_adapter,
                value: "custom_adapter",
              },
              {
                description:
                  "It exists already. vpsman shows it and tests it, but never changes it.",
                label: MANAGER_LABELS.external_observed,
                value: "external_observed",
              },
            ]}
            value={form.runtimeManager}
          />
          {problem && (
            <span className="fieldError" role="alert">
              {problem}
            </span>
          )}
        </div>
        {form.runtimeManager === "custom_adapter" && (
          <div className="netEditorPair">
            {TUNNEL_SIDES.map((side) => {
              const field = `${side}RuntimeDefinitionId` as const;
              return (
                <AdapterSelect
                  error={problemAt(field)}
                  id={fieldId(field)}
                  key={side}
                  kind="runtime_tunnel"
                  label={`Script on ${names[side]}`}
                  onChange={(id) => change({ [field]: id })}
                  value={form[field]}
                />
              );
            })}
          </div>
        )}
      </div>
    </EditorFold>
  );
}
