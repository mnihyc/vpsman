import { useRef, useState, type FormEvent } from "react";
import {
  NEW_RELEASE,
  releaseProblems,
  releaseRequest,
  type ReleaseDraft,
} from "../../agentUpdates/releaseDraft";
import { useConsole } from "../../console/ConsoleContext";
import { errorText } from "../../errorText";
import { useDiscard } from "../../hooks/useDiscard";
import { Button, Field, TextArea, TextInput } from "../../ui/controls";
import { Notice, toast } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { focusFirstMistake } from "../../ui/firstMistake";
import { FormColumns, FormPart } from "./FormPart";

/** Registers the address and hash of an agent build. It installs nothing. */
export function RegisterRelease({ onClose }: { onClose: () => void }) {
  const { createAgentUpdateRelease } = useConsole().dashboard;
  const [draft, setDraft] = useState<ReleaseDraft>(NEW_RELEASE);
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const problems = releaseProblems(draft);
  const shown = attempted ? problems : {};
  const discard = useDiscard({
    dirty: JSON.stringify(draft) !== JSON.stringify(NEW_RELEASE),
    title: "Discard this build?",
    unsaved: "This build has not been registered.",
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setAttempted(true);
    if (Object.keys(problems).length > 0) {
      focusFirstMistake(formRef.current);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const release = await createAgentUpdateRelease(releaseRequest(draft));
      toast({ title: `${release.name} ${release.version} registered` });
      onClose();
    } catch (failure) {
      setError(errorText(failure));
      setSaving(false);
    }
  }

  const field = (
    key: keyof ReleaseDraft,
    label: string,
    {
      code,
      ...look
    }: {
      code?: boolean;
      hint?: string;
      optional?: boolean;
      placeholder?: string;
      unit?: string;
    } = {},
  ) => (
    <Field
      error={shown[key]}
      hint={look.hint}
      label={label}
      optional={look.optional}
    >
      <TextInput
        autoComplete="off"
        code={code}
        onChange={(event) =>
          setDraft((current) => ({ ...current, [key]: event.target.value }))
        }
        placeholder={look.placeholder}
        spellCheck={false}
        unit={look.unit}
        value={draft[key]}
      />
    </Field>
  );

  return (
    <Sheet
      closeDisabled={saving}
      footer={
        <>
          <Button onClick={() => void discard(onClose)}>Cancel</Button>
          <Button
            busy={saving}
            form="release-form"
            type="submit"
            variant="primary"
          >
            Register build
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={() => void discard(onClose)}
      open
      size="xl"
      title="Register a build"
    >
      <form
        className="autoForm"
        id="release-form"
        noValidate
        onSubmit={(event) => void submit(event)}
        ref={formRef}
      >
        <FormColumns>
          <div>
            <FormPart title="Build">
              {field("version", "Version", { placeholder: "1.2.3" })}
              {field("url", "Address of the file", {
                code: true,
                placeholder: "https://",
              })}
              {field("sha256", "SHA-256 of the file", { code: true })}
              {field("size", "Size", { optional: true, unit: "bytes" })}
            </FormPart>
          </div>
          <div>
            <FormPart title="Roll-back file, optional">
              {field("rollbackUrl", "Address", {
                code: true,
                hint: "The build to go back to when this one does not work",
                placeholder: "https://",
              })}
              {field("rollbackSha256", "SHA-256", { code: true })}
              {field("rollbackSize", "Size of the roll-back file", {
                optional: true,
                unit: "bytes",
              })}
            </FormPart>
          </div>
        </FormColumns>
        <FormPart title="In the list">
          <div className="formGrid">
            {field("name", "Name")}
            {field("channel", "Channel")}
          </div>
          <Field error={shown.notes} label="Notes" optional>
            <TextArea
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  notes: event.target.value,
                }))
              }
              rows={2}
              value={draft.notes}
            />
          </Field>
        </FormPart>
        {error && (
          <Notice title="The build was not registered" tone="bad">
            {error}
          </Notice>
        )}
      </form>
    </Sheet>
  );
}
