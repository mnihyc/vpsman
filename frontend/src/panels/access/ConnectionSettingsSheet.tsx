import { useId, useState, type FormEvent } from "react";
import { useConfirm } from "../../console/confirm";
import { useConsole } from "../../console/ConsoleContext";
import { errorText } from "../../errorText";
import { Button, Field, Select } from "../../ui/controls";
import { Notice, toast } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { ConnectionFields } from "./ConnectionFields";
import {
  type ConnectionProblems,
  connectionProblems,
  installDefaults,
  isEmptyConnection,
  sameConnection,
  savedConnection,
} from "./connection";
import { INSTALL_MODES, type InstallMode } from "./installCommand";

/** What every install command is filled in with. Saved per operator. */
export function ConnectionSettingsSheet({
  onClose,
  open,
}: {
  onClose: () => void;
  open: boolean;
}) {
  return open ? <ConnectionSettings onClose={onClose} /> : null;
}

function ConnectionSettings({ onClose }: { onClose: () => void }) {
  const { dashboard } = useConsole();
  const confirm = useConfirm();
  const formId = useId();
  const preferences = dashboard.operator?.preferences ?? null;
  const [saved] = useState(() => savedConnection(preferences));
  const [savedMode] = useState<InstallMode>(
    preferences?.agent_install_mode ?? "root",
  );
  const [connection, setConnection] = useState(saved);
  const [mode, setMode] = useState(savedMode);
  const [problems, setProblems] = useState<ConnectionProblems>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const changed = !sameConnection(connection, saved) || mode !== savedMode;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || !preferences) return;
    // Clearing both is how the settings are removed again.
    const found = isEmptyConnection(connection)
      ? {}
      : connectionProblems(connection);
    setProblems(found);
    setFailure(null);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    try {
      await dashboard.updateOperatorPreferences(
        installDefaults(connection, mode, preferences),
      );
      toast({ title: "Connection settings saved" });
      onClose();
    } catch (reason) {
      setFailure(errorText(reason));
      setBusy(false);
    }
  }

  async function close() {
    if (
      !changed ||
      (await confirm({
        cancelLabel: "Keep editing",
        confirmLabel: "Discard changes",
        run: () => undefined,
        title: "Discard your changes to the connection settings?",
        tone: "warning",
      }))
    ) {
      onClose();
    }
  }

  return (
    <Sheet
      closeDisabled={busy}
      description="Filled into every install command. Servers that are already installed keep what they have."
      footer={
        <>
          <Button disabled={busy} onClick={() => void close()}>
            Cancel
          </Button>
          <Button
            busy={busy}
            disabledReason={!changed && "Nothing has been changed."}
            form={formId}
            type="submit"
            variant="primary"
          >
            Save connection settings
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={() => void close()}
      open
      title="Connection settings for new servers"
    >
      <form
        className="stack"
        id={formId}
        noValidate
        onSubmit={(event) => void save(event)}
      >
        {failure && (
          <Notice title="The connection settings were not saved" tone="bad">
            {failure}
          </Notice>
        )}
        <ConnectionFields
          connection={connection}
          disabled={busy}
          onChange={(next) => {
            setConnection(next);
            setProblems({});
          }}
          problems={problems}
        />
        <Field
          hint={INSTALL_MODES.find((option) => option.value === mode)?.detail}
          label="Install as"
        >
          <Select
            disabled={busy}
            name="agent_install_mode"
            onChange={(event) => setMode(event.target.value as InstallMode)}
            options={INSTALL_MODES}
            value={mode}
          />
        </Field>
      </form>
    </Sheet>
  );
}
