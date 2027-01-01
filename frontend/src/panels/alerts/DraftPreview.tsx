import { useEffect, useRef, useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import type { WebhookRuleDryRunRecord } from "../../types";
import { Button } from "../../ui/controls";
import { Notice } from "../../ui/display";
import { Disclosure } from "../../ui/page";
import { alertErrorText } from "./alertErrors";
import { MessagePreview } from "./MessagePreview";
import { TestEventFields } from "./TestEventFields";
import { useTestEvents } from "./useTestEvents";
import {
  draftExpression,
  webhookPreviewRequest,
  type WebhookDraft,
} from "./webhookDraft";
import { previewOutcome, type TestOutcome } from "./webhookTest";

type Shown = { outcome: TestOutcome; preview: WebhookRuleDryRunRecord };

/** Shows what the webhook would send as it is written now. Nothing is sent. */
export function DraftPreview({
  draft,
  onIncomplete,
}: {
  draft: WebhookDraft;
  /** True when the form still has mistakes, which it then shows. */
  onIncomplete: () => boolean;
}) {
  const { dashboard } = useConsole();
  const { choice, event, events, setChoice } = useTestEvents({
    expression: draftExpression(draft),
    filter: draft.filter,
    webhookId: draft.id,
  });
  const generation = useRef(0);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);
  const [error, setError] = useState<string | null>(null);
  const request = webhookPreviewRequest(draft, event.kind, event.id);
  const key = JSON.stringify(request);
  // Any change makes the shown message outdated.
  useEffect(() => {
    generation.current += 1;
    setBusy(false);
    setShown(null);
    setError(null);
  }, [key]);

  async function preview() {
    if (onIncomplete()) return;
    const mine = ++generation.current;
    setBusy(true);
    setError(null);
    try {
      const result = await dashboard.dryRunWebhookRule(request);
      if (mine !== generation.current) return;
      setShown({ outcome: previewOutcome(result, event), preview: result });
    } catch (failure) {
      if (mine === generation.current) setError(alertErrorText(failure));
    } finally {
      if (mine === generation.current) setBusy(false);
    }
  }

  return (
    <Disclosure
      daily="webhook.preview"
      label="Preview"
      summary="Shows a message, sends nothing"
    >
      <div className="alertForm">
        <TestEventFields choice={choice} events={events} onChange={setChoice} />
        <div>
          <Button busy={busy} onClick={() => void preview()} size="sm">
            Show message
          </Button>
        </div>
        {error && <Notice tone="bad">{error}</Notice>}
        {shown?.outcome.reason && (
          <Notice tone={shown.outcome.matched ? "info" : "warn"}>
            {shown.outcome.reason}
          </Notice>
        )}
        {shown?.outcome.matched && (
          <MessagePreview
            message={shown.preview.rendered_message}
            payload={shown.preview.payload_context}
            servers={shown.preview.matched_vps}
          />
        )}
      </div>
    </Disclosure>
  );
}
