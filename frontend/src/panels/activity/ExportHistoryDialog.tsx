import { useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { errorText } from "../../errorText";
import { saveBlob } from "../../saveBlob";
import type { HistoryRetentionPolicyRecord } from "../../types";
import { Button, Checkbox } from "../../ui/controls";
import { Notice, toast } from "../../ui/display";
import { Dialog } from "../../ui/overlays";
import { getPreferredTimeZone } from "../../utils";
import { calendarDay } from "./activityLog";
import { EXPORT_ONLY, HISTORY_KINDS } from "./historyKinds";
import { exportRefusal } from "./RetentionSheet";

type Exportable = {
  contains: string;
  label: string;
  /** The name the control plane expects in an export. */
  name: string;
  refusal: string | null;
};

/** Saves one or more kinds of history as a JSON file. */
export function ExportHistoryDialog({
  chosen,
  onClose,
  policies,
}: {
  /** Ticked when it opens: the kind it was opened from, by its policy name. */
  chosen: string | null;
  onClose: () => void;
  policies: readonly HistoryRetentionPolicyRecord[];
}) {
  const { dashboard } = useConsole();
  const { operator } = dashboard;
  const policyOf = (domain: string | null) =>
    policies.find((policy) => policy.domain === domain);
  const options: Exportable[] = [
    ...HISTORY_KINDS.map((kind) => ({
      contains: kind.contains,
      label: kind.label,
      name: kind.exportName ?? kind.domain,
      refusal: exportRefusal(operator, kind, policyOf(kind.domain)),
    })),
    ...EXPORT_ONLY.map((kind) => ({
      contains: kind.contains,
      label: kind.label,
      name: kind.domain,
      refusal: exportRefusal(operator, kind, policyOf(kind.policy)),
    })),
  ];
  const [names, setNames] = useState<string[]>(() => {
    const kind = HISTORY_KINDS.find((option) => option.domain === chosen);
    return kind ? [kind.exportName ?? kind.domain] : [];
  });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const available = options.filter((option) => option.refusal === null);
  const all = available.length > 0 && names.length === available.length;

  async function save() {
    setBusy(true);
    setFailure(null);
    try {
      const record = await dashboard.loadHistoryExport(names.join(","));
      saveBlob(
        new Blob([JSON.stringify(record, null, 2)], {
          type: "application/json",
        }),
        `vpsman-history-${
          names.length === 1
            ? names[0]
            : calendarDay(new Date().toISOString(), getPreferredTimeZone())
        }.json`,
      );
      toast({ title: "Export saved" });
      onClose();
    } catch (reason) {
      setFailure(errorText(reason));
      setBusy(false);
    }
  }

  return (
    <Dialog
      closeDisabled={busy}
      description="The newest 1,000 entries of each kind, in one JSON file."
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            busy={busy}
            disabledReason={names.length === 0 && "Choose at least one kind."}
            onClick={() => void save()}
            variant="primary"
          >
            {names.length === 0
              ? "Export"
              : `Export ${names.length} ${names.length === 1 ? "kind" : "kinds"}`}
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={onClose}
      open
      size="lg"
      title="Export history"
    >
      <div className="stack">
        {failure && (
          <Notice title="Nothing was exported" tone="bad">
            {failure}
          </Notice>
        )}
        <fieldset className="actKinds" disabled={busy}>
          <legend className="srOnly">Kinds of history</legend>
          {options.map((option) => (
            <Checkbox
              checked={names.includes(option.name)}
              disabled={option.refusal !== null}
              hint={option.refusal ?? option.contains}
              key={option.name}
              label={option.label}
              onChange={(checked) =>
                setNames(
                  options
                    .map(({ name }) => name)
                    .filter((name) =>
                      name === option.name ? checked : names.includes(name),
                    ),
                )
              }
            />
          ))}
        </fieldset>
        <div className="btnRow">
          <Button
            onClick={() =>
              setNames(all ? [] : available.map((option) => option.name))
            }
            size="sm"
            variant="quiet"
          >
            {all ? "Clear all" : "Select all"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
