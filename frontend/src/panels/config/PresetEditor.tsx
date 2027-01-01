import { useMemo, useRef, useState } from "react";
import { ApiResponseError } from "../../api";
import { ConfirmationPrompt } from "../../components/ConfirmationPrompt";
import { useConsole } from "../../console/ConsoleContext";
import { useDiscard } from "../../hooks/useDiscard";
import {
  buildPrivilegeAssertion,
  canonicalDbPrivilegeIntent,
} from "../../privilege";
import { serverCount } from "../../runTargets";
import type {
  ConfigurationBehavior,
  ConfigurationPresetPreview,
  ConfigurationPresetRecord,
  JsonValue,
} from "../../types";
import { Button, Field, Select, TextInput } from "../../ui/controls";
import {
  CodeBlock,
  CopyValue,
  Facts,
  Notice,
  toast,
} from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { Disclosure } from "../../ui/page";
import { useLastOf } from "../../useLastOf";
import { ChangeList } from "./ChangeList";
import { configErrorText } from "./configErrors";
import { asObject, jsonEqual } from "./jsonPaths";
import {
  behaviorDetail,
  behaviorLabel,
  BEHAVIORS,
  buildDefinition,
  defaultDefinition,
  definitionFacts,
  definitionProblem,
  definitionText,
} from "./presetDefinitions";
import { PresetFields, type PresetDefinitionDraft } from "./PresetFields";
import { ServerCount } from "./ServerCount";
import { unsentServers } from "./syncState";

export type PresetEditorMode =
  | { kind: "copy"; preset: ConfigurationPresetRecord }
  | { behavior: ConfigurationBehavior; kind: "create" }
  | { kind: "edit"; preset: ConfigurationPresetRecord };

type Review = {
  /** Frozen with the preview; exactly this is saved. */
  definition: Record<string, JsonValue>;
  description: string | null;
  preview: ConfigurationPresetPreview;
};

function startingDraft(mode: PresetEditorMode): PresetDefinitionDraft {
  const definition =
    mode.kind === "create"
      ? defaultDefinition(mode.behavior)
      : asObject(mode.preset.definition);
  return { definition, text: definitionText(definition) };
}

/** Creates, copies or edits a preset. Editing one in use is reviewed first. */
export function PresetEditor({
  mode,
  onClose,
  onSaved,
}: {
  mode: PresetEditorMode;
  onClose: () => void;
  onSaved: (presetId: string) => void;
}) {
  const { dashboard, privilege } = useConsole();
  const [behavior, setBehavior] = useState<ConfigurationBehavior>(
    mode.kind === "create" ? mode.behavior : mode.preset.behavior,
  );
  const [start, setStart] = useState(() => startingDraft(mode));
  const [draft, setDraft] = useState(start);
  // What was entered for one purpose waits while another one is looked at.
  const lastOf = useLastOf({ draft, start }, behavior);
  const startName =
    mode.kind === "create"
      ? ""
      : mode.kind === "copy"
        ? `${mode.preset.name} copy`
        : mode.preset.name;
  const startDescription =
    mode.kind === "create" ? "" : (mode.preset.description ?? "");
  const [name, setName] = useState(startName);
  const [description, setDescription] = useState(startDescription);
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const generation = useRef(0);
  const dirty =
    name !== startName ||
    description !== startDescription ||
    JSON.stringify(draft) !== JSON.stringify(start);
  const discard = useDiscard({
    detail: mode.kind === "edit" ? "The saved preset stays as it is." : undefined,
    dirty,
    title: mode.kind === "edit" ? "Discard your changes?" : "Discard this preset?",
    unsaved: "The preset has not been saved.",
  });

  const built = useMemo(
    () => buildDefinition(behavior, draft.definition, draft.text),
    [behavior, draft],
  );

  function edited() {
    generation.current += 1;
    setBusy(false);
    setError(null);
    setNameError(null);
    setReview(null);
  }

  function refuseName(problem: string) {
    setNameError(problem);
    nameField.current?.focus();
  }

  function changeBehavior(next: ConfigurationBehavior) {
    const fresh = startingDraft({ behavior: next, kind: "create" });
    const before = lastOf(next) ?? { draft: fresh, start: fresh };
    edited();
    setBehavior(next);
    setStart(before.start);
    setDraft(before.draft);
  }

  /** What would be sent, or null after the first problem has been named. */
  function checked(): Record<string, JsonValue> | null {
    const problem =
      built.error !== null
        ? built.error
        : definitionProblem(behavior, built.definition);
    setError(problem);
    if (!name.trim()) {
      refuseName("Enter a name");
      return null;
    }
    return problem ? null : built.definition;
  }

  async function submit() {
    const definition = checked();
    if (!definition) return;
    const text = description.trim() || null;
    const current = ++generation.current;
    setBusy(true);
    try {
      if (mode.kind === "edit") {
        const preview = await dashboard.previewConfigurationPreset(
          mode.preset.id,
          { definition, description: text },
        );
        if (current !== generation.current) return;
        if (preview.changed_keys.length === 0) {
          throw new Error("Nothing has changed.");
        }
        setSaveError(null);
        setReview({ definition, description: text, preview });
        return;
      }
      const saved =
        mode.kind === "copy" &&
        jsonEqual(definition, asObject(mode.preset.definition))
          ? await dashboard.cloneConfigurationPreset(mode.preset.id, {
              description: text,
              name: name.trim(),
            })
          : await dashboard.createConfigurationPreset({
              behavior,
              definition,
              description: text,
              name: name.trim(),
            });
      toast({ title: `Preset "${saved.name}" created` });
      onSaved(saved.id);
    } catch (failure) {
      if (current !== generation.current) return;
      if (
        failure instanceof ApiResponseError &&
        failure.code === "configuration_preset_duplicate"
      ) {
        refuseName(configErrorText(failure));
      } else setError(configErrorText(failure));
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }

  async function save() {
    if (!review || mode.kind !== "edit") return;
    const { definition, description: text, preview } = review;
    const affected = preview.affected_client_ids;
    setSaving(true);
    setSaveError(null);
    try {
      // A preset no server uses changes nothing outside the control plane.
      const material =
        affected.length > 0
          ? await privilege.ensure(`to change ${serverCount(affected.length)}`)
          : null;
      if (affected.length > 0 && !material) return;
      const response = await dashboard.updateConfigurationPreset(
        mode.preset.id,
        {
          definition,
          description: text,
          preview_hash: preview.preview_hash,
          privilege_assertion: material
            ? await buildPrivilegeAssertion({
                intent: canonicalDbPrivilegeIntent({
                  action: "configuration_preset.update",
                  confirmed: true,
                  payloadHash: preview.preview_hash,
                  resolvedTargets: affected,
                  selectorExpression: null,
                  target: `configuration_preset:${mode.preset.id}`,
                }),
                privilegeMaterial: material,
              })
            : null,
        },
      );
      const unsent = unsentServers(response.sync, affected);
      toast(
        unsent.length > 0
          ? {
              detail: `${serverCount(unsent.length)} could not be reached: ${unsent[0].reason}`,
              title: "Preset saved, but not sent everywhere",
              tone: "warn",
            }
          : {
              detail:
                affected.length > 0
                  ? `It is being sent to ${serverCount(affected.length)}.`
                  : undefined,
              title: "Preset saved",
            },
      );
      setReview(null);
      onSaved(mode.preset.id);
    } catch (failure) {
      setSaveError(configErrorText(failure));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet
      closeDisabled={busy || saving}
      description={behaviorDetail(behavior)}
      footer={
        <>
          <Button disabled={busy} onClick={() => void discard(onClose)}>
            Cancel
          </Button>
          <Button
            busy={busy}
            disabledReason={
              mode.kind === "edit" && !dirty && "Nothing has changed"
            }
            onClick={() => void submit()}
            variant="primary"
          >
            {mode.kind === "edit" ? "Review changes" : "Create preset"}
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={() => void discard(onClose)}
      open
      size="lg"
      title={
        mode.kind === "create"
          ? "New preset"
          : mode.kind === "copy"
            ? `Copy of ${mode.preset.name}`
            : `Edit ${mode.preset.name}`
      }
    >
      <div className="cfgForm">
        {error && <Notice tone="bad">{error}</Notice>}
        <fieldset
          className="cfgLock"
          // A review follows later edits; a preset on its way would lose them.
          disabled={busy && mode.kind !== "edit"}
        >
          {mode.kind === "create" && (
            <Field label="What it is for">
              <Select
                onChange={(event) =>
                  changeBehavior(event.target.value as ConfigurationBehavior)
                }
                options={BEHAVIORS.map((value) => ({
                  label: behaviorLabel(value),
                  value,
                }))}
                value={behavior}
              />
            </Field>
          )}
          {mode.kind !== "edit" && (
            <Field error={nameError} label="Name">
              <TextInput
                maxLength={256}
                onChange={(event) => {
                  edited();
                  setName(event.target.value);
                }}
                ref={nameField}
                value={name}
              />
            </Field>
          )}
          <Field
            hint="Shown where the preset is chosen"
            label="Description"
            optional
          >
            <TextInput
              maxLength={4096}
              onChange={(event) => {
                edited();
                setDescription(event.target.value);
              }}
              value={description}
            />
          </Field>
          <PresetFields
            behavior={behavior}
            draft={draft}
            onChange={(next) => {
              edited();
              setDraft(next);
            }}
          />
        </fieldset>
        {built.definition && (
          <Disclosure label="Technical details">
            <CodeBlock>{JSON.stringify(built.definition, null, 2)}</CodeBlock>
          </Disclosure>
        )}
      </div>
      <PresetReview
        error={saveError}
        name={name}
        onCancel={() => setReview(null)}
        onConfirm={() => void save()}
        pending={saving}
        review={review}
      />
    </Sheet>
  );
}

function PresetReview({
  error,
  name,
  onCancel,
  onConfirm,
  pending,
  review,
}: {
  error: string | null;
  name: string;
  onCancel: () => void;
  onConfirm: () => void;
  pending: boolean;
  review: Review | null;
}) {
  const preview = review?.preview;
  const affected = preview?.affected_client_ids ?? [];
  return (
    <ConfirmationPrompt
      confirmLabel={
        affected.length > 0
          ? `Save and change ${serverCount(affected.length)}`
          : "Save preset"
      }
      detail={
        affected.length > 0 ? (
          <>
            <ServerCount ids={affected} /> {affected.length === 1 ? "uses" : "use"}{" "}
            this preset and {affected.length === 1 ? "gets" : "get"} the change.
          </>
        ) : preview &&
          jsonEqual(preview.current_definition, preview.candidate_definition) ? (
          "Only the description changes, so nothing is sent to servers."
        ) : (
          "No server uses this preset, so nothing is sent."
        )
      }
      error={error}
      onCancel={onCancel}
      onConfirm={onConfirm}
      open={review !== null}
      pending={pending}
      size="lg"
      title={`Save the changes to ${name}?`}
    >
      {preview && (
        <>
          <ChangeList items={presetChanges(preview)} label="Changes" />
          <Disclosure label="Technical details">
            <Facts
              items={[
                {
                  label: "Changed fields",
                  value: (
                    <span className="code cfgWrap">
                      {preview.changed_keys.join(", ")}
                    </span>
                  ),
                },
                {
                  label: "Review",
                  value: (
                    <CopyValue label="review hash" value={preview.preview_hash} />
                  ),
                },
              ]}
            />
            <CodeBlock>{preview.toml}</CodeBlock>
          </Disclosure>
        </>
      )}
    </ConfirmationPrompt>
  );
}

/** Compares the readable facts, so a change reads like the preset itself. */
function presetChanges(preview: ConfigurationPresetPreview) {
  const facts = (definition: JsonValue) =>
    definitionFacts(preview.behavior, asObject(definition));
  const before = facts(preview.current_definition);
  const after = facts(preview.candidate_definition);
  const length = Math.max(before.length, after.length);
  const labels = new Map<string, { after: string[]; before: string[] }>();
  for (let index = 0; index < length; index += 1) {
    for (const [side, fact] of [
      ["before", before[index]],
      ["after", after[index]],
    ] as const) {
      if (!fact) continue;
      const entry = labels.get(fact.label) ?? { after: [], before: [] };
      entry[side].push(fact.value);
      labels.set(fact.label, entry);
    }
  }
  const items = [...labels]
    .map(([label, values]) => ({
      after: values.after.join("; ") || "Not set",
      before: values.before.join("; ") || "Not set",
      id: label,
      name: label,
    }))
    .filter((item) => item.after !== item.before);
  if ((preview.current_description ?? "") !== (preview.candidate_description ?? "")) {
    items.push({
      after: preview.candidate_description ?? "None",
      before: preview.current_description ?? "None",
      id: "description",
      name: "Description",
    });
  }
  return items;
}
