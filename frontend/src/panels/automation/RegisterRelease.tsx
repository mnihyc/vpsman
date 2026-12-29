import { useRef, useState, type FormEvent } from "react";
import {
  hasRollback,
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
import { Disclosure } from "../../ui/page";
import { focusFirstMistake } from "../../ui/firstMistake";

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
      help?: string;
      hint?: string;
      optional?: boolean;
      placeholder?: string;
      unit?: string;
    } = {},
  ) => (
    <Field
      error={shown[key]}
      help={look.help}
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
      title="Register a build"
    >
      <form
        className="autoForm"
        id="release-form"
        noValidate
        onSubmit={(event) => void submit(event)}
        ref={formRef}
      >
        {field("version", "Version", { placeholder: "0.5.44" })}
        {field("url", "Address of the file", {
          code: true,
          placeholder: "https://",
        })}
        {field("sha256", "SHA-256 of the file", { code: true })}
        <Disclosure
          needed={
            shown.rollbackUrl || shown.rollbackSha256 || shown.rollbackSize
          }
          label="Roll-back file"
          summary={hasRollback(draft) ? "Given" : "None"}
        >
          <div className="autoForm">
            {field("rollbackUrl", "Address", {
              code: true,
              hint: "The build to go back to when this one does not work",
              placeholder: "https://",
            })}
            {field("rollbackSha256", "SHA-256", { code: true })}
            {field("rollbackSize", "Size", { optional: true, unit: "bytes" })}
          </div>
        </Disclosure>
        <Disclosure
          needed={shown.channel || shown.name || shown.size || shown.notes}
          label="More"
          summary={`${draft.name}, ${draft.channel || NEW_RELEASE.channel}`}
        >
          <div className="autoForm">
            {field("name", "Name")}
            {field("channel", "Channel")}
            {field("size", "Size", { optional: true, unit: "bytes" })}
            <Field error={shown.notes} label="Notes" optional>
              <TextArea
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    notes: event.target.value,
                  }))
                }
                rows={3}
                value={draft.notes}
              />
            </Field>
          </div>
        </Disclosure>
        {error && (
          <Notice title="The build was not registered" tone="bad">
            {error}
          </Notice>
        )}
      </form>
    </Sheet>
  );
}
