import { useState } from "react";
import { Download } from "lucide-react";
import { useConsole } from "../../console/ConsoleContext";
import { commandLine } from "../../operationText";
import { saveBlob } from "../../saveBlob";
import { Button, Field, IconButton, Select } from "../../ui/controls";
import { CodeBlock } from "../../ui/display";
import { Disclosure } from "../../ui/page";
import type {
  HostServiceInventoryRecord,
  HostStorageInventoryRecord,
} from "../../types";
import { useServerAccess } from "./access";

export type HostCommand = {
  label: string;
  argv: string[];
  hint?: string;
};

/** The source is an observed host. Carry its exact ID even if two display
 * names or case-insensitive selectors would address different machines. */
export function HostCommands({
  clientId,
  label,
  choices,
}: {
  clientId: string;
  label: string;
  choices: readonly HostCommand[];
}) {
  const { openRun } = useConsole();
  const access = useServerAccess(clientId);
  const [picked, setPicked] = useState("");
  const choice =
    choices.find((command) => command.label === picked) ?? choices[0];
  if (!choice) return null;
  return (
    <Disclosure daily="remote.commands" label={label}>
      <div className="remForm">
        <Field label="Command" hint={choice.hint}>
          <Select
            value={choice.label}
            options={choices.map(({ label }) => ({ label, value: label }))}
            onChange={(event) => setPicked(event.target.value)}
          />
        </Field>
        <CodeBlock wrap copyLabel="Copy command">
          {commandLine(choice.argv)}
        </CodeBlock>
        <div className="btnRow">
          <Button
            disabledReason={access.blocked}
            onClick={() =>
              openRun({
                operation: { type: "shell", argv: choice.argv, pty: false },
                selectorExpression: `id:${clientId}`,
                fixedClientIds: [clientId],
              })
            }
          >
            Edit in Run
          </Button>
          <span className="muted">Review on {access.name} before sending</span>
        </div>
      </div>
    </Disclosure>
  );
}

/** The downloaded document is the complete snapshot on screen including
 * its time and any truncation flags, independent of the current list filter. */
export function InventoryDownload({
  inventory,
}: {
  inventory: HostServiceInventoryRecord | HostStorageInventoryRecord | null;
}) {
  if (!inventory?.observed_at) return null;
  const type = "devices" in inventory ? "storage" : "service";
  return (
    <IconButton
      label={`Download reported ${type} inventory as JSON`}
      icon={Download}
      onClick={() =>
        saveBlob(
          new Blob([JSON.stringify(inventory, null, 2)], {
            type: "application/json",
          }),
          `${inventory.client_id}-${type}-inventory.json`,
        )
      }
    />
  );
}
