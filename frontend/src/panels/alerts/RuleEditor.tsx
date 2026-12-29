import { useMemo, useRef, useState, type FormEvent } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { useUnsavedGuard } from "../../console/navigation";
import { ConfirmationPrompt } from "../../components/ConfirmationPrompt";
import { ServerPicker } from "../../components/ServerPicker";
import type { FleetAlertPolicyRecord } from "../../types";
import { Button, Checkbox, Field, TextArea, TextInput } from "../../ui/controls";
import { Empty, LoadingRows, Notice } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { Disclosure, ListRow } from "../../ui/page";
import { focusFirstMistake } from "../../ui/firstMistake";
import {
  alertErrorField,
  alertErrorText,
  alertProblemText,
} from "./alertErrors";
import { ChecksField } from "./ChecksField";
import {
  ChangedMeanwhile,
  SaveProblem,
  useDiscardQuestion,
} from "./formHelpers";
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
import { useRuleSave, type CheckedRule } from "./useRuleSave";

type EditorProps = {
  onClose: () => void;
  onSaved: (rule: FleetAlertPolicyRecord) => void;
};

/** "turn-off" and "turn-on" are "edit" with the switch already moved. */
export type RuleEditorMode = "copy" | "edit" | "new" | "turn-off" | "turn-on";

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
        switchTo={
          mode === "turn-on" ? true : mode === "turn-off" ? false : null
        }
      />
    );
  }
  const loaded =
    dashboard.fleetAlertPolicies.length > 0 ||
    dashboard.fleetAlertsEvidenceAvailable;
  return (
    <Sheet onClose={rest.onClose} open size="lg" title="Rule">
      {loaded ? (
        <Empty
          actions={<Button onClick={rest.onClose}>Show all rules</Button>}
          title="This rule does not exist"
        >
          It may have been deleted.
        </Empty>
      ) : (
        <LoadingRows label="Loading the rule" rows={4} />
      )}
    </Sheet>
  );
}

function RuleForm({
  copyOf,
  onClose,
  onSaved,
  rule,
  switchTo,
}: EditorProps & {
  copyOf: FleetAlertPolicyRecord | null;
  rule: FleetAlertPolicyRecord | null;
  /** Opened to turn the rule on or off; the person still saves it. */
  switchTo: boolean | null;
}) {
  const { dashboard } = useConsole();
  const mayDiscard = useDiscardQuestion();
  const rules = dashboard.fleetAlertPolicies;
  const [base, setBase] = useState(rule);
  const otherNames = useMemo(
    () =>
      new Set(rules.filter(({ id }) => id !== base?.id).map(({ name }) => name)),
    [base?.id, rules],
  );
  const [start, setStart] = useState<RuleDraft | null>(() =>
    rule
      ? draftFromRule(rule)
      : copyOf
        ? duplicateDraft(copyOf, otherNames)
        : null,
  );
  const [draft, setDraft] = useState<RuleDraft>(() => {
    const first = start ?? newRuleDraft([newCheck("cpu")]);
    return { ...first, enabled: switchTo ?? first.enabled };
  });
  const [attempted, setAttempted] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const save = useRuleSave({ base, onSaved });

  // Only what would be stored counts as a change, not how it is shown.
  const dirty =
    start !== null &&
    JSON.stringify(previewRequest(draft)) !==
      JSON.stringify(previewRequest(start));
  useUnsavedGuard(dirty, "This rule has not been saved.");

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

  async function close() {
    if (!(await mayDiscard(dirty, "rule", base !== null))) return;
    save.cancel();
    onClose();
  }

  /** Shows what has to be corrected first. True when there is nothing. */
  function complete(found: RuleProblems): boolean {
    if (!hasProblems(found)) return true;
    setAttempted(true);
    const wrong = draft.checks.find(({ key }) => found.checks[key]);
    if (wrong) setOpenKey(wrong.key);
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
            <Button disabled={saving} onClick={() => void close()}>
              Cancel
            </Button>
            <Button
              busy={save.step === "preparing" || saving}
              form="alert-rule-form"
              type="submit"
              variant="primary"
            >
              {base ? "Save rule" : "Create rule"}
            </Button>
          </>
        }
        keepOnOutsideClick
        onClose={() => void close()}
        open
        size="lg"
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
          {draft.enabled === switchTo && start.enabled !== switchTo && (
            <Notice tone="info">
              {switchTo
                ? "This rule is still off. Save it to turn it on."
                : "This rule is still on. Save it to turn it off."}
            </Notice>
          )}
          <Field error={shown.problems.name} label="Name">
            <TextInput
              autoComplete="off"
              autoFocus={!base}
              onChange={(event) =>
                change((current) => ({ ...current, name: event.target.value }))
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
          <ChecksField
            checks={draft.checks}
            onAdd={(check) => {
              change((current) => ({
                ...current,
                checks: [...current.checks, check],
              }));
              setOpenKey(check.key);
            }}
            onChange={changeCheck}
            onOpen={setOpenKey}
            onRemove={(key) =>
              change((current) => ({
                ...current,
                checks: current.checks.filter((check) => check.key !== key),
              }))
            }
            openKey={openKey}
            problems={shown.problems.checks}
            stored={start.checks}
          />
          <section aria-label="Right now" className="alertNow">
            <Button
              busy={save.step === "checking"}
              onClick={() => {
                if (complete(trialProblems(problems))) void save.checkNow(draft);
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
          <RuleListeners draft={draft} />
          <NotesField
            error={shown.problems.notes}
            notes={draft.notes}
            onChange={(notes) => change((current) => ({ ...current, notes }))}
          />
          {Boolean(shownInForm) && (
            <SaveProblem
              text={alertErrorText(save.error)}
              title={base ? "The rule was not saved" : "The rule was not created"}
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
          title={`${base ? "Save" : "Create"} "${save.checked.request.name}"?`}
          tone="warning"
        />
      )}
    </>
  );
}

function NotesField({
  error,
  notes,
  onChange,
}: {
  error: string | undefined;
  notes: string;
  onChange: (notes: string) => void;
}) {
  return (
    <Disclosure label="Notes" needed={notes !== "" || Boolean(error)}>
      <Field error={error} label="Notes for your team">
        <TextArea
          onChange={(event) => onChange(event.target.value)}
          rows={3}
          value={notes}
        />
      </Field>
    </Disclosure>
  );
}

function asksBefore({ coming, impact }: CheckedRule): boolean {
  return coming.count > 0 || (impact?.ends.length ?? 0) > 0;
}

function WhatHappens({ checked }: { checked: CheckedRule }) {
  const { coming, impact, request } = checked;
  return (
    <>
      {coming.count > 0 && (
        <p>
          {coming.immediate
            ? `Starts ${alertCount(coming.count)} right away, because the condition is already true.`
            : `The condition is already true, so ${alertCount(coming.count)} will start unless it goes back to normal first.`}
        </p>
      )}
      {impact && impact.ends.length > 0 && (
        <p>
          <Consequences impact={impact} what="Saving" />
          {request.enabled !== false &&
            "If the problem is still there, a new alert starts."}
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
  if (draft.id !== null || draft.checks.length > 1 || !was || !is || was === is) {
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
    servers: problems.servers?.startsWith("Jobs") ? problems.servers : undefined,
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
  if (field === "name") return { placed: true, problems: { ...next, name: text ?? undefined } };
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
