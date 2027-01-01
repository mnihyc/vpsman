import { ServerPicker } from "../../../components/ServerPicker";
import { useServers } from "../../../console/navigation";
import {
  exactServerExpression,
  parseServerChoice,
} from "../../../serverChoice";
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
  other,
  otherServer,
  onOtherChange,
  onChange,
  serverId,
  sourceId,
}: {
  disabled: boolean;
  other: boolean;
  /** The other server that was chosen last. */
  otherServer: string | null;
  onOtherChange: (other: boolean) => void;
  onChange: (serverId: string) => void;
  /** The chosen server, which is the source until another one is chosen. */
  serverId: string;
  sourceId: string;
}) {
  const { name } = useServers();
  const elsewhere = serverId !== sourceId;
  return (
    <div className="bakTarget">
      <Segmented
        label="Restore to"
        onChange={(choice) => {
          onOtherChange(choice === "other");
          const next = choice === "other" ? otherServer : sourceId;
          if (next && next !== serverId) onChange(next);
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
          hint={elsewhere ? undefined : "Choose the destination server"}
          label="Other server"
          onChange={(expression) => {
            const chosen = parseServerChoice(expression)?.servers[0];
            if (chosen) onChange(chosen);
          }}
          single
          value={elsewhere ? exactServerExpression([serverId]) : ""}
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
        disabled={!replaces && onRecordOnly === null}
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
