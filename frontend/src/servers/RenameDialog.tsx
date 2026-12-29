import { useState, type FormEvent } from "react";
import { ApiResponseError } from "../api";
import { useConsole } from "../console/ConsoleContext";
import { errorText } from "../errorText";
import type { AgentView } from "../types";
import { Button, Field, TextInput } from "../ui/controls";
import { toast } from "../ui/display";
import { Dialog } from "../ui/overlays";

/** The API counts bytes (routes_inventory.rs, validate_agent_alias). */
const NAME_MAX_BYTES = 160;

function serverNameError(name: string): string | null {
  const text = name.trim();
  if (!text) return "Enter a name";
  if (new TextEncoder().encode(text).length > NAME_MAX_BYTES) {
    return "This name is too long";
  }
  return /\p{Cc}/u.test(text) ? "Use plain text on one line" : null;
}

/** Changes the name a server is shown by. The ID never changes. */
export function RenameDialog({
  onClose,
  server,
}: {
  onClose: () => void;
  /** Null while it is closed. */
  server: AgentView | null;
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
            form="rename-server"
            type="submit"
            variant="primary"
          >
            Rename
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={onClose}
      open={server !== null}
      title={server ? `Rename ${server.display_name || server.id}` : ""}
    >
      {server && (
        <RenameForm
          key={server.id}
          onDone={onClose}
          onSaving={setSaving}
          saving={saving}
          server={server}
        />
      )}
    </Dialog>
  );
}

function RenameForm({
  onDone,
  onSaving,
  saving,
  server,
}: {
  onDone: () => void;
  onSaving: (saving: boolean) => void;
  saving: boolean;
  server: AgentView;
}) {
  const { updateAgentAlias } = useConsole().dashboard;
  const [name, setName] = useState(server.display_name);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const next = name.trim();
    const problem = serverNameError(next);
    if (problem || saving) {
      setError(problem);
      return;
    }
    if (next === server.display_name) {
      onDone();
      return;
    }
    onSaving(true);
    setError(null);
    try {
      await updateAgentAlias(server.id, next, true);
      onDone();
      toast({
        action: {
          label: "Undo",
          onClick: () => void undo(),
        },
        title: `Renamed to ${next}`,
        tone: "ok",
      });
    } catch (failure) {
      setError(renameErrorText(failure));
    }
    onSaving(false);
  }

  async function undo() {
    try {
      await updateAgentAlias(server.id, server.display_name, true);
      toast({ title: `Named ${server.display_name} again`, tone: "ok" });
    } catch (failure) {
      toast({
        detail: renameErrorText(failure),
        title: "The old name could not be restored",
        tone: "bad",
      });
    }
  }

  return (
    <form id="rename-server" onSubmit={(event) => void submit(event)}>
      <Field error={error} hint={`Its ID stays ${server.id}`} label="Name">
        <TextInput
          autoComplete="off"
          onChange={(event) => {
            setName(event.target.value);
            setError(null);
          }}
          onFocus={(event) => event.target.select()}
          readOnly={saving}
          value={name}
        />
      </Field>
    </form>
  );
}

function renameErrorText(failure: unknown): string {
  return failure instanceof ApiResponseError &&
    failure.code === "display_name_already_exists"
    ? "Another server already has this name"
    : errorText(failure);
}
