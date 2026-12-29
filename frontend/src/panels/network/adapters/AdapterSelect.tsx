import { Pencil, Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useConsole } from "../../../console/ConsoleContext";
import type { NetworkAdapterKind } from "../../../types";
import { Button, Field, Select } from "../../../ui/controls";
import { useNetworkAccess } from "../useNetworkAccess";
import {
  AdapterEditor,
  type AdapterEdit,
  type AdapterRollout,
} from "./AdapterEditor";
import { RolloutNotice } from "./RolloutNotice";

/**
 * Chooses one of the operator's own scripts. A new one is written in a sheet
 * above the form that needs it, and is chosen right away.
 */
export function AdapterSelect({
  emptyLabel = "Choose an adapter",
  error,
  hint,
  id,
  kind,
  label,
  onChange,
  value,
}: {
  /** What no choice means, for example a preset that applies instead. */
  emptyLabel?: string;
  error?: ReactNode;
  hint?: ReactNode;
  id: string;
  kind: NetworkAdapterKind;
  label: string;
  onChange: (adapterId: string) => void;
  value: string;
}) {
  const { networkAdapterDefinitions } = useConsole().dashboard;
  const { writeReason } = useNetworkAccess();
  const [edit, setEdit] = useState<AdapterEdit | null>(null);
  const [rollout, setRollout] = useState<AdapterRollout | null>(null);
  const adapters = networkAdapterDefinitions.filter(
    (adapter) => adapter.adapter_kind === kind,
  );
  const chosen = adapters.find((adapter) => adapter.id === value);
  return (
    <div className="netAdapterSelect">
      <Field error={error} hint={hint} label={label}>
        <Select
          id={id}
          onChange={(event) => onChange(event.target.value)}
          value={value}
        >
          <option value="">{emptyLabel}</option>
          {value && !chosen && <option value={value}>Deleted adapter</option>}
          {adapters.map((adapter) => (
            <option key={adapter.id} value={adapter.id}>
              {adapter.name}
            </option>
          ))}
        </Select>
      </Field>
      <div className="btnRow">
        <Button
          disabledReason={writeReason}
          icon={Plus}
          onClick={() => setEdit({ kind, mode: "create" })}
          size="sm"
          variant="quiet"
        >
          New adapter
        </Button>
        {chosen && (
          <Button
            disabledReason={writeReason}
            icon={Pencil}
            onClick={() => setEdit({ adapter: chosen, mode: "commands" })}
            size="sm"
            variant="quiet"
          >
            Edit commands
          </Button>
        )}
      </div>
      {rollout && (
        <RolloutNotice onDismiss={() => setRollout(null)} rollout={rollout} />
      )}
      {edit && (
        <AdapterEditor
          edit={edit}
          onClose={() => setEdit(null)}
          onSaved={(adapter, started) => {
            if (edit.mode === "create") onChange(adapter.id);
            setRollout(started);
          }}
        />
      )}
    </div>
  );
}
