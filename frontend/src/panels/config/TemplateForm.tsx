import { Copy, Pencil, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { useConfirm } from "../../console/confirm";
import type {
  JsonValue,
  RuntimeConfigPatchGeneratorRecord,
} from "../../types";
import { Button, Field, IconButton, Select } from "../../ui/controls";
import { Empty, LoadingRows, Notice, toast } from "../../ui/display";
import { useLastOf } from "../../useLastOf";
import type { JsonObject } from "./jsonPaths";
import { SettingRow } from "./SettingRow";
import { settingProblem } from "./settingValues";
import { TemplateEditor } from "./TemplateEditor";
import {
  blankValues,
  newTemplateDraft,
  templateBlanks,
  templateDraft,
  type TemplateDraft,
} from "./templates";

export type TemplateChoice = {
  id: string | null;
  values: JsonObject;
};

export function templateChoice(
  template: RuntimeConfigPatchGeneratorRecord | undefined,
): TemplateChoice {
  return template
    ? { id: template.id, values: blankValues(templateBlanks(template)) }
    : { id: null, values: {} };
}

export function templateProblems(
  template: RuntimeConfigPatchGeneratorRecord,
  values: JsonObject,
): Record<string, string> {
  return Object.fromEntries(
    templateBlanks(template).flatMap((blank) => {
      const problem = settingProblem(blank, values[blank.key]);
      return problem ? [[blank.key, problem] as const] : [];
    }),
  );
}

/** Saved changes with blanks. Choosing one shows a form for its blanks. */
export function TemplateForm({
  choice,
  onChange,
  showProblems,
}: {
  choice: TemplateChoice;
  onChange: (choice: TemplateChoice) => void;
  showProblems: boolean;
}) {
  const { dashboard } = useConsole();
  const confirm = useConfirm();
  const templates = dashboard.runtimeConfigPatchGenerators;
  const [editing, setEditing] = useState<TemplateDraft | null>(null);
  const template = templates.find((entry) => entry.id === choice.id);
  const blanks = useMemo(
    () => (template ? templateBlanks(template) : []),
    [template],
  );
  const problems =
    template && showProblems ? templateProblems(template, choice.values) : {};
  const lastOf = useLastOf(choice, choice.id ?? "");
  /** What was filled in for a template before fills its blanks again. */
  function choose(id: string) {
    const next = templateChoice(templates.find((entry) => entry.id === id));
    const before = lastOf(id)?.values ?? {};
    onChange({
      ...next,
      values: Object.fromEntries(
        Object.entries(next.values).map(([key, value]) => [
          key,
          before[key] ?? value,
        ]),
      ),
    });
  }

  async function remove(target: RuntimeConfigPatchGeneratorRecord) {
    const removed = await confirm({
      confirmLabel: "Delete template",
      detail: "Servers that were changed with it keep their settings.",
      run: () =>
        dashboard.deleteRuntimeConfigPatchGenerator(target.id, {
          confirmed: true,
          reviewed_name: target.name,
        }),
      title: `Delete ${target.name}?`,
      tone: "danger",
    });
    if (!removed) return;
    onChange(templateChoice(undefined));
    toast({ title: "Template deleted" });
  }

  if (templates.length === 0) {
    return dashboard.runtimeConfigPatchGeneratorsError ? (
      <Notice
        action={
          <Button
            onClick={() => void dashboard.loadRuntimeConfigPatchGenerators()}
            size="sm"
          >
            Try again
          </Button>
        }
        title="The templates cannot be loaded"
        tone="bad"
      >
        {dashboard.runtimeConfigPatchGeneratorsError}
      </Notice>
    ) : !dashboard.runtimeConfigPatchGeneratorsKnown ? (
      <LoadingRows label="Loading templates" rows={3} />
    ) : (
      <>
        <Empty
          actions={
            <Button
              icon={Plus}
              onClick={() => setEditing(newTemplateDraft())}
              variant="primary"
            >
              New template
            </Button>
          }
          compact
          title="No templates yet"
        >
          A template is a change you make often, with blanks to fill in.
        </Empty>
        <TemplateEditor
          draft={editing}
          onClose={() => setEditing(null)}
          onSaved={(saved) => onChange(templateChoice(saved))}
        />
      </>
    );
  }

  return (
    <>
      <div className="cfgTemplatePick">
        <Field hint={template?.description} label="Template">
          <Select
            onChange={(event) => choose(event.target.value)}
            value={template?.id ?? ""}
          >
            {!template && <option value="">Choose a template</option>}
            <TemplateOptions
              label="Built-in"
              templates={templates.filter((entry) => entry.built_in)}
            />
            <TemplateOptions
              label="Yours"
              templates={templates.filter((entry) => !entry.built_in)}
            />
          </Select>
        </Field>
        <div aria-label="Manage templates" className="btnRow" role="group">
          {template && (
            <>
              <IconButton
                icon={Copy}
                label="Duplicate"
                onClick={() =>
                  setEditing(templateDraft(template, { copy: true }))
                }
                variant="default"
              />
              <IconButton
                disabledReason={
                  template.built_in &&
                  "Built-in templates cannot be changed. Duplicate it instead."
                }
                icon={Pencil}
                label="Edit"
                onClick={() => setEditing(templateDraft(template))}
                variant="default"
              />
              <IconButton
                disabledReason={
                  template.built_in && "Built-in templates cannot be deleted"
                }
                icon={Trash2}
                label="Delete"
                onClick={() => void remove(template)}
                variant="default"
              />
            </>
          )}
          <Button icon={Plus} onClick={() => setEditing(newTemplateDraft())}>
            New template
          </Button>
        </div>
      </div>
      {blanks.length > 0 && (
        <div className="cfgRows">
          {blanks.map((blank) => (
            <SettingRow
              error={problems[blank.key]}
              key={blank.key}
              onChange={(value) =>
                onChange({
                  ...choice,
                  values: {
                    ...choice.values,
                    [blank.key]: value as JsonValue,
                  },
                })
              }
              spec={blank}
              value={choice.values[blank.key]}
            />
          ))}
        </div>
      )}
      <TemplateEditor
        draft={editing}
        onClose={() => setEditing(null)}
        onSaved={(saved) => onChange(templateChoice(saved))}
      />
    </>
  );
}

function TemplateOptions({
  label,
  templates,
}: {
  label: string;
  templates: readonly RuntimeConfigPatchGeneratorRecord[];
}) {
  return templates.length === 0 ? null : (
    <optgroup label={label}>
      {templates.map((template) => (
        <option key={template.id} value={template.id}>
          {template.name}
        </option>
      ))}
    </optgroup>
  );
}
