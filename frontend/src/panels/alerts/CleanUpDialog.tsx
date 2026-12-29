import { useRef, useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { WEBHOOK_RULE_DELIVERY_HISTORY_STATUSES } from "../../generated/protocolContracts";
import type {
  WebhookDeliveryRotationResponse,
  WebhookRuleDeliveryHistoryStatus,
} from "../../types";
import { Button, Field, Select, TextInput } from "../../ui/controls";
import { Notice, toast } from "../../ui/display";
import { Dialog } from "../../ui/overlays";
import { formatFullTime } from "../../utils";
import { alertErrorText } from "./alertErrors";
import { messageLook, messageState } from "./messages";

const NOT_DELIVERED_YET = new Set(["failed", "in_progress", "queued"]);
/** Delivered messages first: they are what fills the log. */
const STATUSES = [...WEBHOOK_RULE_DELIVERY_HISTORY_STATUSES].reverse();

/** Deletes old webhook messages. Counts them first, then deletes exactly those. */
export function CleanUpDialog({ onClose }: { onClose: () => void }) {
  const { dashboard } = useConsole();
  const [days, setDays] = useState("90");
  const [status, setStatus] =
    useState<WebhookRuleDeliveryHistoryStatus>("delivered");
  const [webhookId, setWebhookId] = useState("");
  const [counted, setCounted] =
    useState<WebhookDeliveryRotationResponse | null>(null);
  const [busy, setBusy] = useState<"count" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  const deleting = useRef(false);
  const age = Number(days);
  const validAge = days.trim() !== "" && Number.isInteger(age) && age >= 1;

  /** Another choice means other messages, so they have to be counted again. */
  function choose(apply: () => void) {
    generation.current += 1;
    apply();
    setBusy(null);
    setCounted(null);
    setError(null);
  }

  async function count() {
    const mine = ++generation.current;
    setBusy("count");
    setError(null);
    try {
      const response = await dashboard.rotateWebhookDeliveryHistory({
        older_than_days: age,
        status,
        rule_id: webhookId || null,
        confirmed: false,
        preview_hash: null,
      });
      if (mine === generation.current) setCounted(response);
    } catch (failure) {
      if (mine === generation.current) setError(alertErrorText(failure));
    } finally {
      if (mine === generation.current) setBusy(null);
    }
  }

  async function remove(reviewed: WebhookDeliveryRotationResponse) {
    if (deleting.current) return;
    deleting.current = true;
    setBusy("delete");
    setError(null);
    try {
      const response = await dashboard.rotateWebhookDeliveryHistory({
        // The exact moment that was counted, not "90 days" from now.
        older_than: reviewed.older_than,
        status,
        rule_id: webhookId || null,
        confirmed: true,
        preview_hash: reviewed.preview_hash,
      });
      toast({ title: `${messages(response.deleted_count)} deleted` });
      onClose();
    } catch (failure) {
      setCounted(null);
      setError(alertErrorText(failure));
      setBusy(null);
    } finally {
      deleting.current = false;
    }
  }

  const found = counted?.matched_count ?? 0;
  return (
    <Dialog
      closeDisabled={busy === "delete"}
      footer={
        <>
          <Button disabled={busy === "delete"} onClick={onClose}>
            Cancel
          </Button>
          <Button
            busy={busy === "delete"}
            disabledReason={
              !counted
                ? "Count the messages first"
                : found === 0 && "There is nothing to delete"
            }
            onClick={() => counted && void remove(counted)}
            variant="danger"
          >
            {found > 0 ? `Delete ${messages(found)}` : "Delete messages"}
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={onClose}
      open
      title="Clean up webhook messages"
    >
      <form
        className="alertForm"
        onSubmit={(event) => {
          event.preventDefault();
          if (validAge && !busy) void count();
        }}
      >
        <Field
          error={!validAge && "Enter a whole number of days"}
          label="Older than"
        >
          <TextInput
            inputMode="numeric"
            onChange={(event) => choose(() => setDays(event.target.value))}
            unit="days"
            value={days}
          />
        </Field>
        <div className="alertPair">
          <Field label="State">
            <Select
              onChange={(event) =>
                choose(() =>
                  setStatus(
                    event.target.value as WebhookRuleDeliveryHistoryStatus,
                  ),
                )
              }
              options={STATUSES.map((value) => ({
                label: messageLook(messageState(value)).label,
                value,
              }))}
              value={status}
            />
          </Field>
          <Field label="Webhook">
            <Select
              onChange={(event) => choose(() => setWebhookId(event.target.value))}
              options={[
                { label: "All webhooks", value: "" },
                ...dashboard.webhookRules.map(({ id, name }) => ({
                  label: name,
                  value: id,
                })),
              ]}
              value={webhookId}
            />
          </Field>
        </div>
        {NOT_DELIVERED_YET.has(status) && (
          <Notice tone="warn">
            These messages have not been delivered yet. Deleted, they never will
            be.
          </Notice>
        )}
        <div className="alertNow">
          <Button busy={busy === "count"} disabled={!validAge} size="sm" type="submit">
            Count messages
          </Button>
          <p aria-live="polite" className={counted ? undefined : "muted"}>
            {counted
              ? found === 0
                ? "No message matches."
                : `${messages(found)} from before ${formatFullTime(counted.older_than ?? "")}. This cannot be undone.`
              : "Webhooks themselves are not touched."}
          </p>
        </div>
        {error && <Notice tone="bad">{error}</Notice>}
      </form>
    </Dialog>
  );
}

function messages(count: number): string {
  return `${count.toLocaleString("en")} ${count === 1 ? "message" : "messages"}`;
}
