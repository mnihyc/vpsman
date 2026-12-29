import { useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import type { TunnelConnectionAssessment, TunnelPlanRecord } from "../../types";
import { Button, ChoiceCards, Field, TextArea } from "../../ui/controls";
import { Notice, toast } from "../../ui/display";
import { Dialog } from "../../ui/overlays";
import { tunnelConnectionAssessmentError } from "./tunnelErrors";

const NOTE_LIMIT = 500;

/**
 * For tunnels that cannot be pinged: a person says whether it works. The note
 * is only shown; tests, alerts and routing keep to what is measured.
 */
export function MarkDialog({
  onClose,
  plan,
}: {
  onClose: () => void;
  /** As it was when the dialog opened, so a newer change is never overwritten. */
  plan: TunnelPlanRecord;
}) {
  const { dashboard } = useConsole();
  const saved = plan.connection_assessment ?? "automatic";
  const savedNote = plan.connection_assessment_note ?? "";
  const [mark, setMark] = useState<TunnelConnectionAssessment>(saved);
  const [note, setNote] = useState(savedNote);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const byHand = mark !== "automatic";
  const missingNote = byHand && note.trim() === "";
  const unchanged =
    mark === saved && (!byHand || note.trim() === savedNote.trim());

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await dashboard.updateTunnelConnectionAssessment(plan.id, {
        assessment: mark,
        expected_revision: plan.revision,
        note: byHand ? note.trim() : null,
      });
      toast({ title: byHand ? "Mark saved" : "Mark removed" });
      onClose();
    } catch (failure) {
      setError(tunnelConnectionAssessmentError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      closeDisabled={busy}
      description="Use this when the tunnel cannot be pinged. It changes only what is shown, never routing or the tunnel itself."
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            busy={busy}
            disabledReason={
              missingNote
                ? "Say how you know"
                : unchanged
                  ? "Nothing has changed"
                  : null
            }
            onClick={() => void save()}
            variant="primary"
          >
            {byHand || saved === "automatic" ? "Save mark" : "Remove mark"}
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={onClose}
      open
      title={`Mark ${plan.name} by hand`}
    >
      <div className="netForm">
        <ChoiceCards
          label="State"
          onChange={setMark}
          options={[
            {
              description: "Show what pings and reports say.",
              label: "Go by the tests",
              value: "automatic",
            },
            {
              description: "Shown as working, even without a good ping.",
              label: "It works",
              value: "connected",
            },
            {
              description: "Shown as a problem, even if tests pass.",
              label: "It does not work",
              value: "disconnected",
            },
          ]}
          value={mark}
        />
        {byHand && (
          <Field
            hint="Shown beside the mark, with your name and the time."
            label="How do you know?"
          >
            <TextArea
              maxLength={NOTE_LIMIT}
              onChange={(event) => setNote(event.target.value)}
              placeholder="For example: application traffic works, the provider blocks ICMP"
              rows={3}
              value={note}
            />
          </Field>
        )}
        {error && <Notice tone="bad">{error}</Notice>}
      </div>
    </Dialog>
  );
}
