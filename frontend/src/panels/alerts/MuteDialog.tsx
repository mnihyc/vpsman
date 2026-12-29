import { useEffect, useState } from "react";
import { ConfirmationPrompt } from "../../components/ConfirmationPrompt";
import { RouteLink } from "../../console/navigation";
import type { FleetAlertRecord } from "../../types";
import {
  DurationInput,
  Field,
  Segmented,
  TextInput,
} from "../../ui/controls";
import {
  DEFAULT_MUTE,
  MUTE_CHOICES,
  muteProblem,
  noteProblem,
} from "./alertActions";
import { alertErrorText } from "./alertErrors";
import { alertRule, alertSummary } from "./alertSummary";
import { timeWords } from "./checkWords";

const STORAGE_KEY = "vpsman.alerts.muteSeconds";
const OTHER = "other";

/** Hides alerts until a time. Says what muting does not do. */
export function MuteDialog({
  alerts,
  onClose,
  onMute,
}: {
  /** Null while nothing is being muted. */
  alerts: FleetAlertRecord[] | null;
  onClose: () => void;
  onMute: (seconds: number, note: string) => Promise<void>;
}) {
  const open = alerts !== null;
  const [seconds, setSeconds] = useState<number | null>(DEFAULT_MUTE);
  const [custom, setCustom] = useState(false);
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    const last = Number(localStorage.getItem(STORAGE_KEY));
    const known = MUTE_CHOICES.some((choice) => choice === last);
    setSeconds(known ? last : DEFAULT_MUTE);
    setCustom(false);
    setNote("");
    setError(null);
  }, [open]);

  const count = alerts?.length ?? 0;
  const only = count === 1 ? alerts?.[0] : null;
  const rule = only && alertRule(only);
  const problem = muteProblem(seconds) ?? noteProblem(note);

  async function mute() {
    if (problem || seconds === null) return;
    setPending(true);
    setError(null);
    try {
      await onMute(seconds, note);
      localStorage.setItem(STORAGE_KEY, String(seconds));
    } catch (failure) {
      setError(alertErrorText(failure));
    } finally {
      setPending(false);
    }
  }

  return (
    <ConfirmationPrompt
      confirmDisabled={problem !== null}
      confirmLabel={
        seconds !== null && !problem ? `Mute for ${timeWords(seconds)}` : "Mute"
      }
      detail={
        <>
          Hides {count === 1 ? "it" : "them"} here until then. Webhooks still
          send, and a problem that clears and comes back is a new alert.
          {rule?.ruleId && (
            <>
              {" "}
              To quiet it for good,{" "}
              <RouteLink
                item={rule.ruleId}
                onClick={onClose}
                subpage="alerts"
                tab="edit"
                view="Observability"
              >
                change the rule
              </RouteLink>
              .
            </>
          )}
        </>
      }
      error={error}
      onCancel={onClose}
      onConfirm={() => void mute()}
      open={open}
      pending={pending}
      size="md"
      title={
        only ? `Mute "${alertSummary(only).title}"?` : `Mute ${count} alerts?`
      }
    >
      <div className="alertForm">
        <Segmented
          label="How long"
          onChange={(value) => {
            setCustom(value === OTHER);
            if (value !== OTHER) setSeconds(Number(value));
          }}
          options={[
            ...MUTE_CHOICES.map((choice) => ({
              label: timeWords(choice),
              value: String(choice),
            })),
            { label: "Other", value: OTHER },
          ]}
          value={custom ? OTHER : String(seconds)}
        />
        {custom && (
          <Field error={muteProblem(seconds)} label="Mute for">
            <DurationInput
              minUnit="minutes"
              onChange={setSeconds}
              value={seconds}
            />
          </Field>
        )}
        <Field error={noteProblem(note)} label="Note" optional>
          <TextInput
            autoComplete="off"
            onChange={(event) => setNote(event.target.value)}
            placeholder="Why, for the others"
            value={note}
          />
        </Field>
      </div>
    </ConfirmationPrompt>
  );
}
