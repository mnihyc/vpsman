import { AlertDefinitions } from "./AlertDefinitions";
import { useMemo, useRef, useState, type FormEvent } from "react";
import {
  alertCategoryLabel,
  alertOperatorStateLabel,
} from "../../alertPresentation";
import { TagInput } from "../../components/TagInput";
import { VpsCombobox } from "../../components/VpsCombobox";
import { useConsole } from "../../console/ConsoleContext";
import { useUnsavedGuard } from "../../console/navigation";
import { ALERT_EVENT_CATEGORIES } from "../../generated/protocolContracts";
import type { FleetAlertNotificationChannelRecord } from "../../types";
import {
  Button,
  Checkbox,
  DurationInput,
  Field,
  Segmented,
  Select,
  TextArea,
  TextInput,
} from "../../ui/controls";
import { Empty, toast } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { Disclosure } from "../../ui/page";
import { focusFirstMistake } from "../../ui/firstMistake";
import { alertErrorField, alertErrorText } from "./alertErrors";
import {
  destinationProblems,
  destinationRequest,
  draftFromDestination,
  NEW_DESTINATION,
  type DestinationDraft,
  type DestinationProblems,
  type DestinationScope,
} from "./destinationDraft";
import {
  ChangedMeanwhile,
  SaveProblem,
  useDiscardQuestion,
} from "./formHelpers";
import { FormRow, MultiChoice } from "./FormRow";
import { WhatIsSent } from "./WhatIsSent";

const SCOPES: ReadonlyArray<{ label: string; value: DestinationScope }> = [
  { label: "All servers", value: "global" },
  { label: "Servers with a tag", value: "tag" },
  { label: "Servers at a provider", value: "provider" },
  { label: "One server", value: "client" },
];
const SEVERITIES = [
  { label: "Critical only", value: "critical" },
  { label: "Critical and warning", value: "warning" },
  { label: "All", value: "info" },
];
const STATES = ["open", "acknowledged", "escalated", "muted"];

type EditorProps = {
  onClose: () => void;
  onSaved: (destination: FleetAlertNotificationChannelRecord) => void;
};

/** Adds or changes a destination for manual sends. */
export function DestinationEditor({
  id,
  ...rest
}: EditorProps & {
  /** Null: a new destination. */
  id: string | null;
}) {
  const { dashboard } = useConsole();
  const destinations = dashboard.fleetAlertNotificationChannels;
  const current = destinations.find((destination) => destination.id === id);
  // The list keeps refreshing behind the sheet; the editor keeps what it opened.
  const opened = useRef(current);
  opened.current ??= current;
  if (id === null || opened.current) {
    return <DestinationForm {...rest} stored={opened.current ?? null} />;
  }
  return (
    <Sheet onClose={rest.onClose} open size="lg" title="Destination">
      <AlertDefinitions source="notification channels" requireCurrent>
        <Empty
          actions={
            <Button onClick={rest.onClose}>Show all destinations</Button>
          }
          title="This destination does not exist"
        >
          It may have been deleted.
        </Empty>
      </AlertDefinitions>
    </Sheet>
  );
}

function DestinationForm({
  onClose,
  onSaved,
  stored,
}: EditorProps & { stored: FleetAlertNotificationChannelRecord | null }) {
  const { dashboard } = useConsole();
  const mayDiscard = useDiscardQuestion();
  const destinations = dashboard.fleetAlertNotificationChannels;
  const [base, setBase] = useState(stored);
  const [start, setStart] = useState<DestinationDraft>(() =>
    stored ? draftFromDestination(stored) : NEW_DESTINATION,
  );
  const [draft, setDraft] = useState(start);
  const [attempted, setAttempted] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const running = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const otherNames = useMemo(
    () =>
      new Set(
        destinations
          .filter(({ id }) => id !== base?.id)
          .map(({ name }) => name),
      ),
    [base?.id, destinations],
  );

  const dirty =
    JSON.stringify(destinationRequest(draft)) !==
    JSON.stringify(destinationRequest(start));
  useUnsavedGuard(dirty, "This destination has not been saved.");
  const problems = destinationProblems(draft, otherNames);
  const shown = withAnswer(attempted ? problems : {}, error);
  const theirs = destinations.find(({ id }) => id === base?.id);

  function change(part: Partial<DestinationDraft>) {
    setError(null);
    setDraft((current) => ({ ...current, ...part }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (running.current) return;
    setAttempted(true);
    if (Object.keys(problems).length > 0) {
      focusFirstMistake(form.current);
      return;
    }
    running.current = true;
    setSaving(true);
    setError(null);
    try {
      const saved = await dashboard.upsertFleetAlertNotificationChannel(
        destinationRequest(draft),
      );
      toast({ title: base ? "Destination saved" : "Destination added" });
      onSaved(saved);
    } catch (failure) {
      setError(failure);
    } finally {
      running.current = false;
      setSaving(false);
    }
  }

  async function close() {
    if (await mayDiscard(dirty, "destination", base !== null)) onClose();
  }

  return (
    <Sheet
      closeDisabled={saving}
      footer={
        <>
          <span data-align="start">
            <Checkbox
              checked={draft.enabled}
              label="On"
              onChange={(enabled) => change({ enabled })}
            />
          </span>
          <Button disabled={saving} onClick={() => void close()}>
            Cancel
          </Button>
          <Button
            busy={saving}
            form="alert-destination-form"
            type="submit"
            variant="primary"
          >
            {base ? "Save destination" : "Add destination"}
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={() => void close()}
      open
      size="lg"
      title={base ? `Edit ${base.name}` : "New destination"}
    >
      <form
        className="alertForm"
        id="alert-destination-form"
        noValidate
        onSubmit={(event) => void submit(event)}
        ref={form}
      >
        {base && theirs && theirs.updated_at !== base.updated_at && !saving && (
          <ChangedMeanwhile
            noun="destination"
            onLoad={() => {
              const next = draftFromDestination(theirs);
              setBase(theirs);
              setStart(next);
              setDraft(next);
              setAttempted(false);
              setError(null);
            }}
          />
        )}
        <Field error={shown.name} label="Name">
          <TextInput
            autoComplete="off"
            onChange={(event) => change({ name: event.target.value })}
            value={draft.name}
          />
        </Field>
        <Field
          error={shown.address}
          hint="A public https address. It gets alerts only when someone presses Send now."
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
        <FormRow label="Severity">
          <Segmented
            label="Severity"
            onChange={(severity) => change({ severity })}
            options={SEVERITIES}
            value={draft.severity}
          />
        </FormRow>
        <div className="alertPair">
          <Field label="Alerts about">
            <Select
              onChange={(event) =>
                change({
                  scope: event.target.value as DestinationScope,
                  scopeValue: "",
                })
              }
              options={SCOPES}
              value={draft.scope}
            />
          </Field>
          <ScopeValue
            draft={draft}
            onChange={(scopeValue) => change({ scopeValue })}
            problem={shown.scopeValue}
          />
        </div>
        <Disclosure
          label="More filters"
          needed={draft.categories.length > 0 || draft.states.length > 0}
          summary={
            draft.categories.length === 0 && draft.states.length === 0
              ? "none"
              : undefined
          }
        >
          <div className="alertForm">
            <FormRow
              hint={draft.categories.length === 0 && "None chosen means any."}
              label="Kind of alert"
            >
              <MultiChoice
                label="Kinds of alert"
                onChange={(categories) => change({ categories })}
                options={ALERT_EVENT_CATEGORIES.map((value) => ({
                  label: alertCategoryLabel(value),
                  value: value as string,
                }))}
                value={draft.categories}
              />
            </FormRow>
            <FormRow
              hint={
                draft.states.includes("muted")
                  ? "Muted alerts are only sent when Send now includes them."
                  : draft.states.length === 0 && "None chosen means any."
              }
              label="State of the alert"
            >
              <MultiChoice
                label="States"
                onChange={(states) => change({ states })}
                options={STATES.map((value) => ({
                  label: alertOperatorStateLabel(value),
                  value,
                }))}
                value={draft.states}
              />
            </FormRow>
          </div>
        </Disclosure>
        <Field
          error={shown.repeatAfter}
          hint="An alert that was sent here a shorter time ago is left out. 0 sends it every time."
          label="Send the same alert again after"
        >
          <DurationInput
            onChange={(repeatAfter) => change({ repeatAfter })}
            value={draft.repeatAfter}
          />
        </Field>
        <WhatIsSent />
        <Disclosure
          label="Notes"
          needed={draft.notes !== "" || Boolean(shown.notes)}
        >
          <Field error={shown.notes} label="Notes for your team">
            <TextArea
              onChange={(event) => change({ notes: event.target.value })}
              rows={3}
              value={draft.notes}
            />
          </Field>
        </Disclosure>
        {Boolean(error) && !alertErrorField(error) && (
          <SaveProblem
            text={alertErrorText(error)}
            title={
              base
                ? "The destination was not saved"
                : "The destination was not added"
            }
          />
        )}
      </form>
    </Sheet>
  );
}

function ScopeValue({
  draft,
  onChange,
  problem,
}: {
  draft: DestinationDraft;
  onChange: (value: string) => void;
  problem: string | undefined;
}) {
  const { agents } = useConsole();
  const providers = useMemo(
    () =>
      [
        ...new Set(
          agents.flatMap(({ tags }) =>
            tags
              .filter((tag) => tag.startsWith("provider:"))
              .map((tag) => tag.slice("provider:".length)),
          ),
        ),
      ].sort(),
    [agents],
  );
  switch (draft.scope) {
    case "global":
      return null;
    case "client":
      return (
        <Field error={problem} label="Server">
          <VpsCombobox
            agents={agents}
            ariaLabel="Server"
            onChange={onChange}
            value={draft.scopeValue}
          />
        </Field>
      );
    case "tag":
      return (
        <Field error={problem} label="Tag">
          <TagInput
            // Only one tag fits, so a new one takes the place of the old one.
            onChange={(tags) => onChange(tags[tags.length - 1] ?? "")}
            value={draft.scopeValue ? [draft.scopeValue] : []}
          />
        </Field>
      );
    case "provider":
      return (
        <Field
          error={problem}
          hint="As in the tag provider:<name> of the servers."
          label="Provider"
        >
          <Select
            onChange={(event) => onChange(event.target.value)}
            options={[
              { label: "Choose a provider", value: "" },
              ...[
                ...new Set(
                  draft.scopeValue
                    ? [...providers, draft.scopeValue]
                    : providers,
                ),
              ].map((provider) => ({ label: provider, value: provider })),
            ]}
            value={draft.scopeValue}
          />
        </Field>
      );
  }
}

/** Adds what the control plane said at the field it is about. */
function withAnswer(
  problems: DestinationProblems,
  error: unknown,
): DestinationProblems {
  const field = error ? alertErrorField(error) : null;
  if (field !== "name" && field !== "address") return problems;
  return { ...problems, [field]: alertErrorText(error) };
}
