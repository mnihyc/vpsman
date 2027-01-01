import { AlertDefinitions } from "./AlertDefinitions";
import { useMemo, useRef, useState, type FormEvent } from "react";
import { useInitialServers } from "../../console/useScopedServers";
import { useConsole } from "../../console/ConsoleContext";
import { ConfirmationPrompt } from "../../components/ConfirmationPrompt";
import { ServerPicker } from "../../components/ServerPicker";
import { useDiscard } from "../../hooks/useDiscard";
import type { FleetAlertPolicyRecord } from "../../types";
import {
  Button,
  Checkbox,
  Field,
  TextArea,
  TextInput,
} from "../../ui/controls";
import { Empty } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { ListRow } from "../../ui/page";
import { focusFirstMistake } from "../../ui/firstMistake";
import {
  alertErrorField,
  alertErrorText,
  alertProblemText,
} from "./alertErrors";
import { ChecksField } from "./ChecksField";
import { ChangedMeanwhile, SaveProblem } from "./formHelpers";
import { RuleCheckResult } from "./RuleCheckResult";
import {
  checkMeasure,
  defaultTexts,
  draftFromRule,
  duplicateDraft,
  freeName,
  newCheck,
  newRuleDraft,
  previewRequest,
  ruleSelector,
  type CheckDraft,
  type RuleDraft,
} from "./ruleDraft";
import { RuleListeners } from "./RuleListeners";
import {
  hasProblems,
  ruleProblems,
  trialProblems,
  type CheckProblems,
  type RuleProblems,
} from "./ruleProblems";
import { STARTERS, type Starter } from "./starters";
import { alertCount } from "./useAlertActions";
import { Consequences } from "./useRuleActions";
import { asksBefore, useRuleSave, type CheckedRule } from "./useRuleSave";

type EditorProps = {
  onClose: () => void;
  onSaved: (rule: FleetAlertPolicyRecord) => void;
};

export type RuleEditorMode = "copy" | "edit" | "new";

/** Creates, copies or changes a rule in a sheet over the list. */
export function RuleEditor({
  mode,
  ruleId,
  ...rest
}: EditorProps & {
  mode: RuleEditorMode;
  ruleId: string | null;
}) {
  const { dashboard } = useConsole();
  const current = dashboard.fleetAlertPolicies.find(({ id }) => id === ruleId);
  // The list keeps refreshing behind the sheet; the editor keeps what it opened.
  const opened = useRef(current);
  opened.current ??= current;
  if (mode === "new" || opened.current) {
    return (
      <RuleForm
        {...rest}
        copyOf={mode === "copy" ? (opened.current ?? null) : null}
        rule={
          mode === "copy" || mode === "new" ? null : (opened.current ?? null)
        }
      />
    );
  }
  return (
    <Sheet onClose={rest.onClose} open size="lg" title="Rule">
      <AlertDefinitions source="fleet alert policies" requireCurrent>
        <Empty
          actions={<Button onClick={rest.onClose}>Show all rules</Button>}
          title="This rule does not exist"
        >
          It may have been deleted.
        </Empty>
      </AlertDefinitions>
    </Sheet>
  );
}

function RuleForm({
  copyOf,
  onClose,
  onSaved,
  rule,
}: EditorProps & {
  copyOf: FleetAlertPolicyRecord | null;
  rule: FleetAlertPolicyRecord | null;
}) {
  const { dashboard } = useConsole();
  const rules = dashboard.fleetAlertPolicies;
  const [base, setBase] = useState(rule);
  const otherNames = useMemo(
    () =>
      new Set(
        rules.filter(({ id }) => id !== base?.id).map(({ name }) => name),
      ),
    [base?.id, rules],
  );
  const [start, setStart] = useState<RuleDraft | null>(() =>
    rule
      ? draftFromRule(rule)
      : copyOf
        ? duplicateDraft(copyOf, otherNames)
        : null,
  );
  const initialServers = useInitialServers();
  const [draft, setDraft] = useState<RuleDraft>(
    () => start ?? newRuleDraft([newCheck("cpu")]),
  );
  const [attempted, setAttempted] = useState(false);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const form = useRef<HTMLFormElement>(null);
  const save = useRuleSave({ base, onSaved });

  // Only what would be stored counts as a change, not how it is shown.
  const dirty =
    start !== null &&
    JSON.stringify(previewRequest(draft)) !==
      JSON.stringify(previewRequest(start));
  const discard = useDiscard({
    detail: base ? "The saved rule stays as it is." : undefined,
    dirty,
    title: base ? "Discard your changes?" : "Discard this rule?",
    unsaved: "This rule has not been saved.",
  });

  const problems = ruleProblems(draft, otherNames);
  const shown = withAnswers(
    attempted ? problems : earlyProblems(problems),
    draft,
    save,
  );
  const saving = save.step === "saving";
  const stored = rules.find(({ id }) => id === base?.id);
  const changedMeanwhile =
    base && stored && stored.updated_at !== base.updated_at && !saving;

  function change(next: (current: RuleDraft) => RuleDraft) {
    save.cancel();
    setDraft(next);
  }

  function changeCheck(check: CheckDraft) {
    change((current) => {
      const before = current.checks.find(({ key }) => key === check.key);
      return {
        ...current,
        checks: current.checks.map((other) =>
          other.key === check.key ? check : other,
        ),
        name: nameAfter(current, before, check, otherNames),
      };
    });
  }

  function choose(starter: Starter) {
    const next = newRuleDraft(
      [starter.check()],
      starter.id === "blank" ? "" : freeName(starter.label, otherNames),
    );
    // A job result has no server, so its rule always covers the fleet.
    if (initialServers && starter.id !== "job")
      next.servers = ruleSelector(initialServers);
    setStart(next);
    setDraft(next);
  }

  function loadTheirs(theirs: FleetAlertPolicyRecord) {
    const next = draftFromRule(theirs);
    save.cancel();
    setAttempted(false);
    setBase(theirs);
    setStart(next);
    setDraft(next);
  }

  const close = () =>
    void discard(() => {
      save.cancel();
      onClose();
    });

  /** Shows what has to be corrected first. True when there is nothing. */
  function complete(found: RuleProblems): boolean {
    if (!hasProblems(found)) return true;
    setAttempted(true);
    setFolded(
      (current) => new Set([...current].filter((key) => !found.checks[key])),
    );
    focusFirstMistake(form.current);
    return false;
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (complete(problems)) void save.save(draft);
  }

  if (!start) {
    return (
      <Sheet
        description="Start with a common problem. Everything can be changed."
        onClose={onClose}
        open
        size="lg"
        title="New rule"
      >
        <div className="listRows">
          {STARTERS.map((starter) => (
            <ListRow
              detail={starter.description}
              key={starter.id}
              onClick={() => choose(starter)}
              title={starter.label}
            />
          ))}
        </div>
      </Sheet>
    );
  }

  const shownInForm = save.step !== "asking" && !shown.placed && save.error;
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
                onChange={(enabled) =>
                  change((current) => ({ ...current, enabled }))
                }
              />
            </span>
            <Button disabled={saving} onClick={close}>
              Cancel
            </Button>
            <Button
              busy={save.step === "preparing" || saving}
              disabledReason={base && !dirty ? "Nothing has changed" : null}
              form="alert-rule-form"
              type="submit"
              variant="primary"
            >
              {base ? "Save rule" : "Create rule"}
            </Button>
          </>
        }
        keepOnOutsideClick
        onClose={close}
        open
        size="xl"
        title={base ? `Edit ${base.name}` : "New rule"}
      >
        <form
          className="alertForm"
          id="alert-rule-form"
          noValidate
          onSubmit={submit}
          ref={form}
        >
          {changedMeanwhile && (
            <ChangedMeanwhile noun="rule" onLoad={() => loadTheirs(stored)} />
          )}
          <div className="columns">
            <Field error={shown.problems.name} label="Name">
              <TextInput
                autoComplete="off"
                autoFocus={!base}
                onChange={(event) =>
                  change((current) => ({
                    ...current,
                    name: event.target.value,
                  }))
                }
                value={draft.name}
              />
            </Field>
            <ServerPicker
              error={shown.problems.servers}
              onChange={(picked) =>
                change((current) => ({
                  ...current,
                  servers: ruleSelector(picked),
                }))
              }
              value={draft.servers}
            />
          </div>
          <ChecksField
            checks={draft.checks}
            folded={folded}
            onAdd={(check) =>
              change((current) => ({
                ...current,
                checks: [...current.checks, check],
              }))
            }
            onChange={changeCheck}
            onFold={(key, fold) =>
              setFolded(
                (current) =>
                  new Set(
                    fold
                      ? [...current, key]
                      : [...current].filter((entry) => entry !== key),
                  ),
              )
            }
            onRemove={(key) =>
              change((current) => ({
                ...current,
                checks: current.checks.filter((check) => check.key !== key),
              }))
            }
            problems={shown.problems.checks}
            stored={start.checks}
          />
          <section aria-label="Right now" className="alertNow">
            <Button
              busy={save.step === "checking"}
              onClick={() => {
                if (complete(trialProblems(problems)))
                  void save.checkNow(draft);
              }}
              size="sm"
            >
              Check now
            </Button>
            {save.checked ? (
              <RuleCheckResult
                request={save.checked.request}
                response={save.checked.response}
              />
            ) : (
              <p className="muted">
                Shows which servers would be affected. Nothing is saved.
              </p>
            )}
          </section>
          <div className="columns">
            <RuleListeners draft={draft} />
            <Field
              error={shown.problems.notes}
              label="Notes for your team"
              optional
            >
              <TextArea
                onChange={(event) =>
                  change((current) => ({
                    ...current,
                    notes: event.target.value,
                  }))
                }
                rows={2}
                value={draft.notes}
              />
            </Field>
          </div>
          {Boolean(shownInForm) && (
            <SaveProblem
              text={alertErrorText(save.error)}
              title={
                base ? "The rule was not saved" : "The rule was not created"
              }
            />
          )}
        </form>
      </Sheet>
      {save.checked && (
        <ConfirmationPrompt
          cancelLabel="Back"
          confirmLabel={base ? "Save rule" : "Create rule"}
          detail={<WhatHappens checked={save.checked} />}
          error={save.error ? alertErrorText(save.error) : undefined}
          onCancel={save.stay}
          onConfirm={save.confirm}
          open={save.step === "asking" || (saving && asksBefore(save.checked))}
          pending={saving}
          title={
            base
              ? `Save the changes to ${base.name}?`
              : `Create ${save.checked.request.name}?`
          }
          tone="warning"
        />
      )}
    </>
  );
}

function WhatHappens({ checked }: { checked: CheckedRule }) {
  const { coming, closing, request } = checked;
  return (
    <>
      {coming.count > 0 && (
        <p>
          {coming.immediate
            ? `Starts ${alertCount(coming.count)} right away, because the condition is already true.`
            : `The condition is already true, so ${alertCount(coming.count)} will start unless it goes back to normal first.`}
        </p>
      )}
      {closing && (
        <p>
          <Consequences
            changes={[closing]}
            what="Saving"
            canRestart={request.enabled !== false}
          />
        </p>
      )}
    </>
  );
}

/** Keeps the suggested name in step with what a new rule watches. */
function nameAfter(
  draft: RuleDraft,
  before: CheckDraft | undefined,
  after: CheckDraft,
  taken: ReadonlySet<string>,
): string {
  const was = before && checkMeasure(before);
  const is = checkMeasure(after);
  if (
    draft.id !== null ||
    draft.checks.length > 1 ||
    !was ||
    !is ||
    was === is
  ) {
    return draft.name;
  }
  return draft.name === freeName(defaultTexts(was).name, taken)
    ? freeName(defaultTexts(is).name, taken)
    : draft.name;
}

/** Job results and a narrower choice of servers exclude each other at once. */
function earlyProblems(problems: RuleProblems): RuleProblems {
  return {
    checks: {},
    servers: problems.servers?.startsWith("Jobs")
      ? problems.servers
      : undefined,
  };
}

/** Adds what the control plane said at the field it is about, if there is one. */
function withAnswers(
  problems: RuleProblems,
  draft: RuleDraft,
  save: { error: unknown; problems: ReadonlyMap<number, string> },
): { placed: boolean; problems: RuleProblems } {
  const checks: Record<string, CheckProblems> = { ...problems.checks };
  for (const [index, problem] of save.problems) {
    const check = draft.checks[index];
    if (check) {
      checks[check.key] = {
        when: alertProblemText(problem),
        ...checks[check.key],
      };
    }
  }
  const next = { ...problems, checks };
  const field = save.error ? alertErrorField(save.error) : null;
  const text = field && alertErrorText(save.error);
  if (field === "name")
    return { placed: true, problems: { ...next, name: text ?? undefined } };
  if (field === "servers") {
    return { placed: true, problems: { ...next, servers: text ?? undefined } };
  }
  const [only] = draft.checks;
  if (field === "condition" && draft.checks.length === 1 && only) {
    checks[only.key] = { ...checks[only.key], when: text ?? undefined };
    return { placed: true, problems: next };
  }
  return { placed: false, problems: next };
}
