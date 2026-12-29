import { useEffect, useState, type FormEvent } from "react";
import { errorText } from "../../errorText";
import {
  fromWallTime,
  pauseChoices,
  pauseProblem,
  PAUSE_REASON_MAX_LENGTH,
  toWallTime,
} from "../../schedules/pauseUntil";
import type { ScheduleRecord } from "../../types";
import { Button, Field, TextInput } from "../../ui/controls";
import { Notice } from "../../ui/display";
import { Dialog } from "../../ui/overlays";
import { formatMoment, getPreferredTimeZone } from "../../utils";
import { timeZoneName } from "./CadenceField";

/** Asks how long to pause. The button carries the date, so nothing else asks. */
export function PauseUntilDialog({
  onClose,
  onPause,
  schedule,
}: {
  onClose: () => void;
  /** Resolves false when the person did not unlock the console. */
  onPause: (
    schedule: ScheduleRecord,
    until: string,
    reason: string,
  ) => Promise<boolean>;
  schedule: ScheduleRecord | null;
}) {
  const zone = getPreferredTimeZone();
  const [until, setUntil] = useState("");
  const [reason, setReason] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");

  useEffect(() => {
    if (!schedule) return;
    const current = schedule.deferred_until
      ? new Date(schedule.deferred_until)
      : null;
    setUntil(
      current && current.getTime() > Date.now()
        ? toWallTime(current, zone)
        : (pauseChoices(zone).find((choice) => choice.label.includes("Tomorrow"))
            ?.value ?? ""),
    );
    setReason("");
    setAttempted(false);
    setError(null);
    setName(schedule.name);
  }, [schedule, zone]);

  const problems = pauseProblem(until, reason, zone);
  const instant = fromWallTime(until, zone);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    if (!schedule || !instant || problems.until || problems.reason) return;
    setPending(true);
    setError(null);
    try {
      if (await onPause(schedule, instant.toISOString(), reason)) onClose();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      closeDisabled={pending}
      footer={
        <>
          <Button disabled={pending} onClick={onClose}>
            Cancel
          </Button>
          <Button
            busy={pending}
            form="pause-until-form"
            type="submit"
            variant="primary"
          >
            {instant && !problems.until
              ? `Pause until ${formatMoment(instant.toISOString())}`
              : "Pause"}
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={onClose}
      open={schedule !== null}
      title={`Pause ${name}`}
    >
      <form
        className="autoPart"
        id="pause-until-form"
        noValidate
        onSubmit={(event) => void submit(event)}
      >
        <div aria-label="Usual choices" className="btnRow" role="group">
          {pauseChoices(zone).map((choice) => (
            <Button
              key={choice.label}
              onClick={() => setUntil(choice.value)}
              pressed={choice.value === until}
              size="sm"
            >
              {choice.label}
            </Button>
          ))}
        </div>
        <Field
          error={attempted ? problems.until : undefined}
          hint={`Your time zone, ${timeZoneName()}`}
          label="Until"
        >
          <TextInput
            onChange={(event) => setUntil(event.target.value)}
            type="datetime-local"
            value={until}
          />
        </Field>
        <Field
          error={attempted ? problems.reason : undefined}
          hint="Kept in the activity log"
          label="Reason"
          optional
        >
          <TextInput
            maxLength={PAUSE_REASON_MAX_LENGTH}
            onChange={(event) => setReason(event.target.value)}
            value={reason}
          />
        </Field>
        <p className="autoHint">
          {schedule?.trigger_kind === "event"
            ? "Alerts that change until then are ignored. They are not run later."
            : "A run that falls into the pause starts as soon as the pause ends."}
        </p>
        {error && <Notice tone="bad">{error}</Notice>}
      </form>
    </Dialog>
  );
}
