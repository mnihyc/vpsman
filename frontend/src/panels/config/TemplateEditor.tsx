import { useEffect, useState } from "react";
import { NumberedTextarea } from "../../components/NumberedTextarea";
import { useConsole } from "../../console/ConsoleContext";
import { useDiscard } from "../../hooks/useDiscard";
import type { RuntimeConfigPatchGeneratorRecord } from "../../types";
import { Button, Field, Select, TextInput } from "../../ui/controls";
import { Notice, toast } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { Disclosure } from "../../ui/page";
import { configErrorText } from "./configErrors";
import { SettingControl } from "./SettingControl";
import { settingProblem } from "./settingValues";
import {
  BLANK_TYPES,
  blankNames,
  draftField,
  templateBlanks,
  templateMissing,
  templateRequest,
  withBlankDefault,
  withBlankType,
  type BlankType,
  type TemplateDraft,
  type TemplateProblems,
} from "./templates";

/** Writes a template. Blanks are found in the text and described right below. */
export function TemplateEditor({
  draft: initial,
  onClose,
  onSaved,
}: {
  draft: TemplateDraft | null;
  onClose: () => void;
  onSaved: (template: RuntimeConfigPatchGeneratorRecord) => void;
}) {
  const { dashboard } = useConsole();
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState<TemplateProblems>({});
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setDraft(initial);
    setError(null);
    setMissing({});
  }, [initial]);
  const discard = useDiscard({
    dirty: initial !== null && draft !== initial,
    title: initial?.id ? "Discard your changes?" : "Discard this template?",
    unsaved: "The template has not been saved.",
  });
  if (!draft) return null;
  const names = blankNames(draft.body);
  const blanks = templateBlanks({
    field_schema: {
      fields: Object.fromEntries(
        names.map((name) => [name, draftField(draft, name)]),
      ),
    },
    raw_generator_body: draft.body,
  });
  const set = (change: Partial<TemplateDraft>) => {
    setDraft({ ...draft, ...change });
    setError(null);
    setMissing({});
  };

  async function save() {
    if (!draft) return;
    const lacks = templateMissing(draft);
    setMissing(lacks);
    if (Object.keys(lacks).length > 0) return;
    const [problem] = blanks.flatMap((blank) => {
      const wrong = settingProblem(blank, blank.defaultValue);
      return wrong ? [`Blank "${blank.key}": ${wrong}`] : [];
    });
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    try {
      const saved = await dashboard.upsertRuntimeConfigPatchGenerator(
        templateRequest(draft),
      );
      onSaved(saved);
      onClose();
      toast({ title: "Template saved" });
    } catch (failure) {
      setError(configErrorText(failure));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet
      closeDisabled={saving}
      description="Saving a template changes no server."
      footer={
        <>
          <Button disabled={saving} onClick={() => void discard(onClose)}>
            Cancel
          </Button>
          <Button busy={saving} onClick={() => void save()} variant="primary">
            Save template
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={() => void discard(onClose)}
      open={initial !== null}
      size="lg"
      title={draft.id ? `Edit "${initial?.name}"` : "New template"}
    >
      <div className="cfgForm">
        {error && <Notice tone="bad">{error}</Notice>}
        <fieldset className="cfgLock" disabled={saving}>
          <Field error={missing.name} label="Name">
            <TextInput
              onChange={(event) => set({ name: event.target.value })}
              value={draft.name}
            />
          </Field>
          <Field error={missing.description} label="What it does">
            <TextInput
              onChange={(event) => set({ description: event.target.value })}
              value={draft.description}
            />
          </Field>
          <Field
            error={missing.body}
            hint={
              <>
                One line per setting, for example{" "}
                <code>network.latency_down_windows = 5</code>. A minus removes a
                saved value: <code>-telemetry_interval_secs</code>. Write a blank
                as <code>{"{{name}}"}</code>.
              </>
            }
            label="Settings to change"
          >
            <NumberedTextarea
              onChange={(event) => set({ body: event.target.value })}
              rows={Math.max(8, draft.body.split("\n").length + 1)}
              spellCheck={false}
              value={draft.body}
            />
          </Field>
          {blanks.length > 0 && (
            <div aria-label="Blanks" className="cfgBlanks" role="group">
              <strong>Blanks</strong>
              {blanks.map((blank) => (
                <div className="cfgBlank" key={blank.key}>
                  <span className="code">{blank.key}</span>
                  <Select
                    aria-label={`${blank.key}, kind`}
                    onChange={(event) =>
                      setDraft(
                        withBlankType(
                          draft,
                          blank.key,
                          event.target.value as BlankType,
                        ),
                      )
                    }
                    options={BLANK_TYPES}
                    value={String(draftField(draft, blank.key).type)}
                  />
                  <SettingControl
                    id={`blank-${blank.key}`}
                    onChange={(value) =>
                      setDraft(withBlankDefault(draft, blank.key, value ?? ""))
                    }
                    spec={{ ...blank, name: `${blank.key}, starting value` }}
                    value={blank.defaultValue}
                  />
                </div>
              ))}
            </div>
          )}
          <Disclosure
            label="Sorting"
            summary={[draft.category, draft.domain].filter(Boolean).join(", ")}
          >
            <div className="cfgForm">
              <Field label="Category" optional>
                <TextInput
                  onChange={(event) => set({ category: event.target.value })}
                  value={draft.category}
                />
              </Field>
              <Field label="Area" optional>
                <TextInput
                  onChange={(event) => set({ domain: event.target.value })}
                  value={draft.domain}
                />
              </Field>
            </div>
          </Disclosure>
        </fieldset>
      </div>
    </Sheet>
  );
}
