import { useEffect, useMemo, useState } from "react";
import { ConfirmationPrompt } from "../../components/ConfirmationPrompt";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import type { FleetAlertRecord } from "../../types";
import { Field, TextArea } from "../../ui/controls";
import { noteProblem } from "./alertActions";
import { alertErrorText } from "./alertErrors";
import { AlertNames } from "./AlertNames";
import { alertSummary } from "./alertSummary";
import { ReactionWords } from "./ReactionWords";
import { closingImpact } from "./ruleImpact";

/** Ends one-time alerts for good. The reason is stored and sent along. */
export function CloseAlertsDialog({
  alerts,
  onClose,
  onConfirm,
}: {
  /** Null while nothing is being closed. */
  alerts: FleetAlertRecord[] | null;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const { dashboard } = useConsole();
  const { byId } = useServers();
  const open = alerts !== null;
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setReason("");
    setError(null);
  }, [open]);
  const { fleetAlertPolicies, schedules, webhookRules } = dashboard;
  const impact = useMemo(
    () =>
      alerts
        ? closingImpact(alerts, fleetAlertPolicies, webhookRules, schedules, byId)
        : null,
    [alerts, byId, fleetAlertPolicies, schedules, webhookRules],
  );
  const count = alerts?.length ?? 0;
  const problem = noteProblem(reason);

  async function confirm() {
    if (!reason.trim() || problem) return;
    setPending(true);
    setError(null);
    try {
      await onConfirm(reason);
    } catch (failure) {
      setError(alertErrorText(failure));
    } finally {
      setPending(false);
    }
  }

  return (
    <ConfirmationPrompt
      confirmDisabled={!reason.trim() || problem !== null}
      confirmLabel={count === 1 ? "Close alert" : `Close ${count} alerts`}
      detail={
        <>
          This cannot be undone.{" "}
          {impact && <ReactionWords {...impact} what="Closing" />}
        </>
      }
      error={error}
      onCancel={onClose}
      onConfirm={() => void confirm()}
      open={open}
      pending={pending}
      size="md"
      title={
        count === 1 && alerts
          ? `Close "${alertSummary(alerts[0]).title}"?`
          : `Close ${count} alerts?`
      }
    >
      <div className="alertForm">
        {count > 1 && alerts && <AlertNames alerts={alerts} />}
        <Field
          error={problem}
          hint="Kept in the history and sent to webhooks"
          label="What was the cause, or what did you do?"
        >
          <TextArea
            onChange={(event) => setReason(event.target.value)}
            rows={3}
            value={reason}
          />
        </Field>
      </div>
    </ConfirmationPrompt>
  );
}
