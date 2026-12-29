import { useState } from "react";
import { ServerPicker } from "../../../components/ServerPicker";
import { useServers } from "../../../console/navigation";
import { selectorExpressionForClientIds } from "../../../searchExpression";
import { parseServerChoice } from "../../../serverChoice";
import type { MigrationLinkRecord } from "../../../types";
import {
  Button,
  Checkbox,
  Field,
  Segmented,
  TextInput,
} from "../../../ui/controls";
import { Time } from "../../../ui/display";

/** Back to where the backup came from, or to another server. */
export function RestoreTarget({
  disabled,
  onChange,
  serverId,
  sourceId,
}: {
  disabled: boolean;
  onChange: (serverId: string) => void;
  /** The chosen server, which is the source until another one is chosen. */
  serverId: string;
  sourceId: string;
}) {
  const { name } = useServers();
  const elsewhere = serverId !== sourceId;
  const [other, setOther] = useState(elsewhere);
  return (
    <div className="bakTarget">
      <Segmented
        label="Restore to"
        onChange={(choice) => {
          setOther(choice === "other");
          if (choice === "same" && elsewhere) onChange(sourceId);
        }}
        options={[
          { disabled, label: `Back to ${name(sourceId)}`, value: "same" },
          { disabled, label: "Another server", value: "other" },
        ]}
        value={other ? "other" : "same"}
      />
      {other && !disabled && (
        <ServerPicker
          exclude={[sourceId]}
          hint={
            elsewhere
              ? undefined
              : `Until you choose one, it goes back to ${name(sourceId)}`
          }
          label="Other server"
          onChange={(expression) => {
            const chosen = parseServerChoice(expression)?.servers[0];
            if (chosen) onChange(chosen);
          }}
          single
          value={elsewhere ? selectorExpressionForClientIds([serverId]) : ""}
        />
      )}
    </div>
  );
}

/**
 * For moving to a new machine: writes down that one server takes the place of
 * another. The note is final, so it says so before it is saved.
 */
export function ReplacementField({
  link,
  note,
  onChange,
  onNoteChange,
  onRecordOnly,
  replaces,
  serverId,
  sourceId,
}: {
  /** Already recorded. */
  link: MigrationLinkRecord | null;
  note: string;
  onChange: (replaces: boolean) => void;
  onNoteChange: (note: string) => void;
  /** Null when the operator may not change backups. */
  onRecordOnly: (() => void) | null;
  replaces: boolean;
  serverId: string;
  sourceId: string;
}) {
  const { name } = useServers();
  if (link) {
    return (
      <p>
        {name(serverId)} replaces {name(sourceId)}, recorded{" "}
        <Time value={link.created_at} />
        {link.note && <>: {link.note}</>}
      </p>
    );
  }
  return (
    <>
      <Checkbox
        checked={replaces}
        disabled={onRecordOnly === null}
        hint="Recorded with the restore, so that others see what happened to the old server"
        label={`${name(serverId)} replaces ${name(sourceId)}`}
        onChange={onChange}
      />
      {replaces && (
        <Field hint="Cannot be changed later" label="Note" optional>
          <TextInput
            maxLength={240}
            onChange={(event) => onNoteChange(event.target.value)}
            value={note}
          />
        </Field>
      )}
      {replaces && onRecordOnly && (
        <span>
          <Button onClick={onRecordOnly} size="sm" variant="link">
            Record this without restoring
          </Button>
        </span>
      )}
    </>
  );
}
