import { useState, type FormEvent } from "react";
import { errorText } from "../../errorText";
import { tagNameError } from "../../tagNames";
import { Button, Field, TextInput } from "../../ui/controls";
import { Dialog } from "../../ui/overlays";
import { useTagChanges } from "../useTagChanges";

export function CreateTagDialog({
  known,
  onClose,
  open,
}: {
  known: readonly string[];
  onClose: () => void;
  open: boolean;
}) {
  const [saving, setSaving] = useState(false);
  return (
    <Dialog
      closeDisabled={saving}
      footer={
        <>
          <Button disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button
            busy={saving}
            form="create-tag"
            type="submit"
            variant="primary"
          >
            Create tag
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={onClose}
      open={open}
      title="Create tag"
    >
      {open && (
        <CreateTagForm
          known={known}
          onDone={onClose}
          onSaving={setSaving}
          saving={saving}
        />
      )}
    </Dialog>
  );
}

function CreateTagForm({
  known,
  onDone,
  onSaving,
  saving,
}: {
  known: readonly string[];
  onDone: () => void;
  onSaving: (saving: boolean) => void;
  saving: boolean;
}) {
  const { create } = useTagChanges();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const tag = name.trim();
    const problem = !tag
      ? "Enter a name"
      : known.includes(tag)
        ? "This tag already exists"
        : tagNameError(tag);
    if (problem || saving) {
      setError(problem);
      return;
    }
    onSaving(true);
    try {
      if (await create(tag)) onDone();
    } catch (failure) {
      setError(errorText(failure));
    }
    onSaving(false);
  }

  return (
    <form id="create-tag" onSubmit={(event) => void submit(event)}>
      <Field
        error={error}
        hint="Tags with the same word before the colon form a group, like role:edge and role:db"
        label="Name"
      >
        <TextInput
          autoComplete="off"
          code
          onChange={(event) => {
            setName(event.target.value);
            setError(null);
          }}
          placeholder="role:edge"
          readOnly={saving}
          value={name}
        />
      </Field>
    </form>
  );
}
