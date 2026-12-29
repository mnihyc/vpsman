import { AlertDefinitions } from "./AlertDefinitions";
import { useMemo, useRef, useState, type FormEvent } from "react";
import { ConfirmationPrompt } from "../../components/ConfirmationPrompt";
import { useConsole } from "../../console/ConsoleContext";
import { useUnsavedGuard } from "../../console/navigation";
import type { WebhookRuleRecord, WebhookRuleRequest } from "../../types";
import {
  Button,
  Checkbox,
  DurationInput,
  Field,
  TextArea,
  TextInput,
} from "../../ui/controls";
import { Empty, Notice, toast } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { Disclosure } from "../../ui/page";
import { focusFirstMistake } from "../../ui/firstMistake";
import { alertErrorField, alertErrorText } from "./alertErrors";
import { DraftPreview } from "./DraftPreview";
import {
  ChangedMeanwhile,
  SaveProblem,
  useDiscardQuestion,
} from "./formHelpers";
import { freeName } from "./ruleDraft";
import { SignatureFields } from "./SignatureFields";
import {
  addressHost,
  draftFromWebhook,
  duplicateWebhook,
  newWebhookDraft,
  webhookProblems,
  webhookRequest,
  type WebhookDraft,
  type WebhookProblems,
} from "./webhookDraft";
import { defaultWebhookFilter } from "./webhookFilter";
import { WebhookFilterFields } from "./WebhookFilterFields";
import { WebhookTextFields } from "./WebhookTextFields";
import { WebhookWhen } from "./WebhookWhen";

type EditorProps = {
  onClose: () => void;
  onSaved: (webhook: WebhookRuleRecord) => void;
};

/** Creates, copies or changes a webhook in a sheet over the list. */
export function WebhookEditor({
  mode,
  id,
  ...rest
}: EditorProps & {
  /** The webhook to change or copy; for a new one the rule it is about. */
  id: string | null;
  mode: "copy" | "edit" | "new";
}) {
  const { dashboard } = useConsole();
  const { webhookRules } = dashboard;
  const current = webhookRules.find((webhook) => webhook.id === id);
  // The list keeps refreshing behind the sheet; the editor keeps what it opened.
  const opened = useRef(current);
  opened.current ??= current;
  // A rule-specific link must never turn into a webhook for every alert
  // if the list has not loaded, is unavailable or the rule disappeared.
  const sourceRule = dashboard.fleetAlertPolicies.find(
    (rule) => rule.id === id,
  );
  const startedWithRule = useRef(false);
  if (
    sourceRule &&
    dashboard.fleetListReads["fleet alert policies"]?.error === null
  )
    startedWithRule.current = true;
  if (mode === "new" && id && !startedWithRule.current) {
    return (
      <Sheet title="New webhook" open size="lg" onClose={rest.onClose}>
        <AlertDefinitions source="fleet alert policies" requireCurrent>
          <Empty
            title="This rule is no longer available"
            actions={<Button onClick={rest.onClose}>Show all webhooks</Button>}
          >
            Choose an existing rule to add a webhook for it.
          </Empty>
        </AlertDefinitions>
      </Sheet>
    );
  }
  if (mode === "new" || opened.current) {
    return (
      <WebhookForm
        {...rest}
        ruleId={mode === "new" ? id : null}
        source={mode === "new" ? null : (opened.current ?? null)}
        stored={mode === "edit"}
      />
    );
  }
  return (
    <Sheet onClose={rest.onClose} open size="lg" title="Webhook">
      <AlertDefinitions source="webhook rules" requireCurrent>
        <Empty
          actions={<Button onClick={rest.onClose}>Show all webhooks</Button>}
          title="This webhook does not exist"
        >
          It may have been deleted.
        </Empty>
      </AlertDefinitions>
    </Sheet>
  );
}

function WebhookForm({
  onClose,
  onSaved,
  ruleId,
  source,
  stored,
}: EditorProps & {
  ruleId: string | null;
  /** The webhook that is changed, or the one a copy starts from. */
  source: WebhookRuleRecord | null;
  stored: boolean;
}) {
  const { dashboard } = useConsole();
  const mayDiscard = useDiscardQuestion();
  const webhooks = dashboard.webhookRules;
  const [base, setBase] = useState(stored ? source : null);
  const otherNames = useMemo(
    () =>
      new Set(
        webhooks.filter(({ id }) => id !== base?.id).map(({ name }) => name),
      ),
    [base?.id, webhooks],
  );
  const [start, setStart] = useState<WebhookDraft>(() => {
    if (base) return draftFromWebhook(base);
    if (source) {
      return duplicateWebhook(
        source,
        freeName(`${source.name} copy`, otherNames),
      );
    }
    const rule = dashboard.fleetAlertPolicies.find(({ id }) => id === ruleId);
    const filter = defaultWebhookFilter("alerts");
    return rule && filter.topic === "alerts"
      ? {
          ...newWebhookDraft({
            ...filter,
            rule: { id: rule.id, kind: "rule" },
          }),
          name: freeName(rule.name, otherNames),
        }
      : newWebhookDraft();
  });
  const [draft, setDraft] = useState(start);
  const [attempted, setAttempted] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState<WebhookRuleRequest | null>(null);
  const running = useRef(false);
  const form = useRef<HTMLFormElement>(null);

  // Only what would be stored counts as a change, not how it is shown.
  const dirty = !sameRequest(draft, start);
  useUnsavedGuard(dirty, "This webhook has not been saved.");
  const problems = webhookProblems(draft, otherNames);
  const shown = withAnswer(attempted ? problems : {}, error);
  const theirs = webhooks.find(({ id }) => id === base?.id);
  const alertsOnly = draft.filter.topic === "alerts";

  function change(part: Partial<WebhookDraft>) {
    setError(null);
    setDraft((current) => ({ ...current, ...part }));
  }

  /** Shows the mistakes, if there are any. */
  function incomplete(): boolean {
    setAttempted(true);
    if (Object.keys(problems).length === 0) return false;
    focusFirstMistake(form.current);
    return true;
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (running.current || incomplete()) return;
    const request = webhookRequest(draft);
    // From here on data leaves the console, or goes somewhere else than before.
    const starts =
      draft.enabled &&
      (!base || !base.enabled || base.target !== request.target);
    if (starts) setAsking(request);
    else void save(request);
  }

  async function save(request: WebhookRuleRequest) {
    if (running.current) return;
    running.current = true;
    setSaving(true);
    setError(null);
    try {
      const saved = await dashboard.upsertWebhookRule(request);
      // The key must not stay in memory longer than it takes to send it.
      setDraft((current) => ({ ...current, signing: { action: "keep" } }));
      toast({ title: base ? "Webhook saved" : "Webhook added" });
      onSaved(saved);
    } catch (failure) {
      setError(failure);
      // A mistake in a field is corrected in the form, not in the question.
      if (alertErrorField(failure)) setAsking(null);
    } finally {
      running.current = false;
      setSaving(false);
    }
  }

  async function close() {
    if (await mayDiscard(dirty, "webhook", base !== null)) onClose();
  }

  return (
    <>
      <Sheet
        closeDisabled={saving}
        footer={
          <>
            <span data-align="start">
              <Checkbox
                checked={draft.enabled}
                label={base ? "On" : "Turn on now"}
                onChange={(enabled) => change({ enabled })}
              />
            </span>
            <Button disabled={saving} onClick={() => void close()}>
              Cancel
            </Button>
            <Button
              busy={saving}
              form="alert-webhook-form"
              type="submit"
              variant="primary"
            >
              {base ? "Save webhook" : "Add webhook"}
            </Button>
          </>
        }
        keepOnOutsideClick
        onClose={() => void close()}
        open
        size="lg"
        title={base ? `Edit ${base.name}` : "New webhook"}
      >
        <form
          className="alertForm"
          id="alert-webhook-form"
          noValidate
          onSubmit={submit}
          ref={form}
        >
          {base &&
            theirs &&
            theirs.updated_at !== base.updated_at &&
            !saving && (
              <ChangedMeanwhile
                noun="webhook"
                onLoad={() => {
                  const next = draftFromWebhook(theirs);
                  setBase(theirs);
                  setStart(next);
                  setDraft(next);
                  setAttempted(false);
                  setError(null);
                }}
              />
            )}
          {source?.signing_secret_set && !base && (
            <Notice tone="info">
              The signing key is not copied. Add one below if the receiver
              checks it.
            </Notice>
          )}
          <Field error={shown.name} label="Name">
            <TextInput
              autoComplete="off"
              onChange={(event) => change({ name: event.target.value })}
              value={draft.name}
            />
          </Field>
          <WebhookFilterFields
            draft={draft}
            onChange={change}
            problem={shown.when}
          />
          <Field
            error={shown.address}
            hint="A public https address. The control plane sends the message there as a POST request with JSON."
            label="Address"
          >
            <TextInput
              autoComplete="off"
              code
              inputMode="url"
              onChange={(event) => change({ address: event.target.value })}
              placeholder="https://hooks.example.net/alerts"
              value={draft.address}
            />
          </Field>
          <WebhookTextFields
            name={draft.name}
            onChange={(template) => change({ template })}
            problem={shown.template}
            template={draft.template}
            topic={draft.filter.topic}
          />
          <DraftPreview draft={draft} onIncomplete={incomplete} />
          <SignatureFields
            onChange={(signing) => change({ signing })}
            problem={shown.key}
            signed={base?.signing_secret_set ?? false}
            signing={draft.signing}
          />
          <MoreFields
            alertsOnly={alertsOnly}
            draft={draft}
            onChange={change}
            problems={shown}
          />
          {Boolean(error) && !asking && !alertErrorField(error) && (
            <SaveProblem
              text={alertErrorText(error)}
              title={
                base ? "The webhook was not saved" : "The webhook was not added"
              }
            />
          )}
        </form>
      </Sheet>
      {asking && (
        <ConfirmationPrompt
          cancelLabel="Back"
          confirmLabel={base ? "Save webhook" : "Add webhook"}
          detail={
            <>
              <p>
                From now on messages leave this console, with names of servers
                and what happened to them:
              </p>
              <p>
                <WebhookWhen expression={asking.expression} />
              </p>
            </>
          }
          error={error ? alertErrorText(error) : undefined}
          onCancel={() => {
            setAsking(null);
            setError(null);
          }}
          onConfirm={() => void save(asking)}
          open
          pending={saving}
          title={`Send messages to ${addressHost(asking.target)}?`}
          tone="warning"
        />
      )}
    </>
  );
}

function MoreFields({
  alertsOnly,
  draft,
  onChange,
  problems,
}: {
  alertsOnly: boolean;
  draft: WebhookDraft;
  onChange: (part: Partial<WebhookDraft>) => void;
  problems: WebhookProblems;
}) {
  return (
    <Disclosure
      label={alertsOnly ? "Notes" : "Limit and notes"}
      needed={
        draft.notes !== "" ||
        (!alertsOnly && draft.minimumInterval !== 0) ||
        Boolean(problems.notes || problems.minimumInterval)
      }
    >
      <div className="alertForm">
        {!alertsOnly && (
          <Field
            error={problems.minimumInterval}
            hint="Events in between are dropped. Alerts are always sent. 0 means no limit."
            label="At most one message every"
          >
            <DurationInput
              onChange={(minimumInterval) => onChange({ minimumInterval })}
              value={draft.minimumInterval}
            />
          </Field>
        )}
        <Field error={problems.notes} label="Notes for your team">
          <TextArea
            onChange={(event) => onChange({ notes: event.target.value })}
            rows={3}
            value={draft.notes}
          />
        </Field>
      </div>
    </Disclosure>
  );
}

function sameRequest(left: WebhookDraft, right: WebhookDraft): boolean {
  return (
    JSON.stringify(webhookRequest(left)) ===
      JSON.stringify(webhookRequest(right)) &&
    left.signing.action === right.signing.action
  );
}

const FIELD_OF_ERROR = {
  address: "address",
  condition: "when",
  message: "template",
  name: "name",
  secret: "key",
  servers: "when",
} as const;

/** Adds what the control plane said at the field it is about. */
function withAnswer(
  problems: WebhookProblems,
  error: unknown,
): WebhookProblems {
  const field = error ? alertErrorField(error) : null;
  return field
    ? { ...problems, [FIELD_OF_ERROR[field]]: alertErrorText(error) }
    : problems;
}
