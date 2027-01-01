import { useRef, useState, type FormEvent } from "react";
import {
  createPlanRequest,
  draftFromPlan,
  freezePlan,
  NEW_PLAN,
  planDraftProblems,
  signPlanSave,
  updatePlanRequest,
  type PlanDraft,
} from "../../backups/planDraft";
import { ServerPicker } from "../../components/ServerPicker";
import { useConsole } from "../../console/ConsoleContext";
import { useDiscard } from "../../hooks/useDiscard";
import { useSaveReview } from "../../hooks/useSaveReview";
import { useServerResolution } from "../../hooks/useServerResolution";
import type { BackupPolicyRecord } from "../../types";
import { Button, Checkbox, Field, TextInput } from "../../ui/controls";
import { Notice } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { focusFirstMistake } from "../../ui/firstMistake";
import "../../ui/pages/automation.css";
import { CadenceField } from "../automation/CadenceField";
import { FormPart } from "../automation/FormPart";
import { RunOptionsField } from "../automation/RunOptions";
import {
  SavedServersNote,
  serversProblem,
} from "../automation/SavedServersNote";
import { PlanReview } from "./PlanReview";
import { ScopeField } from "./ScopeField";

/** Creates or changes a backup plan in a sheet over the page it came from. */
export function PlanEditor({
  base = null,
  copyOf,
  initial,
  onClose,
  onSaved = onClose,
  servers = "",
}: {
  /** The plan being changed. */
  base?: BackupPolicyRecord | null;
  /** The plan a new one starts from. */
  copyOf?: BackupPolicyRecord;
  /** A backup command can seed a plan without inventing a retention policy for the command. */
  initial?: Pick<PlanDraft, "name" | "scope">;
  onClose: () => void;
  /** Where a saved one leads, when that is not where closing does. */
  onSaved?: () => void;
  /** A selector expression a new plan starts with. */
  servers?: string;
}) {
  const { dashboard } = useConsole();
  // The list keeps refreshing behind the sheet; the editor does not. A change
  // somebody else made meanwhile is refused by the control plane.
  const [opened] = useState(() => ({
    base,
    draft: { ...startDraft(base, copyOf, servers), ...initial },
  }));
  const [draft, setDraft] = useState<PlanDraft>(opened.draft);
  const [attempted, setAttempted] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const resolution = useServerResolution(draft.servers);
  const problems = planDraftProblems(
    draft,
    serversProblem(draft, opened.base, resolution),
  );
  const shown = attempted ? problems : {};

  const review = useSaveReview({
    freeze: () => freezePlan(draft, opened.base, dashboard.resolveJobTargets),
    onSaved,
    save: async (snapshot, privilegeMaterial) => {
      const assertion = await signPlanSave(snapshot, privilegeMaterial);
      await (snapshot.scheduleId
        ? dashboard.updateBackupPolicy(
            snapshot.scheduleId,
            updatePlanRequest(snapshot, assertion),
          )
        : dashboard.createBackupPolicy(createPlanRequest(snapshot, assertion)));
      // Its state and its next run come from the schedule behind it.
      void dashboard.loadSchedules();
    },
    savedText: (snapshot) =>
      snapshot.scheduleId ? "Plan saved" : "Plan created",
    unlockReason: "to save this backup plan",
  });

  const changed = JSON.stringify(draft) !== JSON.stringify(opened.draft);
  const discard = useDiscard({
    detail: opened.base ? "The saved plan stays as it is." : undefined,
    // On its way it is not unsaved any more; if it fails, a message says so.
    dirty: changed && review.step !== "saving",
    title: opened.base ? "Discard your changes?" : "Discard this plan?",
    unsaved: "This backup plan has not been saved.",
  });

  function change(next: Partial<PlanDraft>) {
    review.cancel();
    setDraft((current) => ({ ...current, ...next }));
  }

  const close = () =>
    discard(() => {
      review.cancel();
      onClose();
    });

  function submit(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    if (Object.keys(problems).length > 0) {
      focusFirstMistake(formRef.current);
      return;
    }
    review.prepare();
  }

  const number = (
    key: "keepDays" | "keepNewest",
    label: string,
    unit: string,
  ) => (
    <Field error={shown[key]} label={label}>
      <TextInput
        inputMode="numeric"
        onChange={(event) =>
          change({
            [key]:
              event.target.value.trim() === ""
                ? Number.NaN
                : Number(event.target.value),
          })
        }
        unit={unit}
        value={Number.isNaN(draft[key]) ? "" : String(draft[key])}
      />
    </Field>
  );

  return (
    <>
      <Sheet
        closeDisabled={review.step === "saving"}
        footer={
          <>
            <span data-align="start">
              <Checkbox
                checked={draft.enabled}
                label={opened.base ? "On" : "Turn on after saving"}
                onChange={(enabled) => change({ enabled })}
              />
            </span>
            <Button onClick={() => void close()}>Cancel</Button>
            <Button
              busy={review.step === "preparing"}
              disabledReason={
                opened.base && !changed ? "Nothing has changed" : null
              }
              form="plan-form"
              type="submit"
              variant="primary"
            >
              {opened.base ? "Review changes" : "Review plan"}
            </Button>
          </>
        }
        keepOnOutsideClick
        onClose={() => void close()}
        open
        size="xl"
        title={opened.base ? `Edit ${opened.base.name}` : "New backup plan"}
      >
        <form
          className="autoForm"
          id="plan-form"
          noValidate
          onSubmit={submit}
          ref={formRef}
        >
          {initial && (
            <p className="muted">
              Files and servers come from your command. Scheduled backups use
              the default time limit. All selected servers receive the job
              together. Offline servers can pick it up when they reconnect.
            </p>
          )}
          <div className="columns">
            <div className="autoForm">
              <Field error={shown.name} label="Name">
                <TextInput
                  autoComplete="off"
                  maxLength={120}
                  onChange={(event) => change({ name: event.target.value })}
                  value={draft.name}
                />
              </Field>
              <FormPart title="What to back up">
                <ScopeField
                  error={shown.scope}
                  onChange={(scope) => change({ scope })}
                  scope={draft.scope}
                />
              </FormPart>
            </div>
            <div className="autoForm">
              <div className="autoPart">
                <ServerPicker
                  error={shown.servers}
                  onChange={(next) => change({ servers: next })}
                  value={draft.servers}
                />
                <SavedServersNote
                  base={opened.base}
                  draft={draft}
                  onRefreshChange={(refreshServers) =>
                    change({ refreshServers })
                  }
                  resolution={resolution}
                />
              </div>
              <FormPart title="When">
                <CadenceField
                  error={shown.when}
                  onChange={(cron) => change({ cron })}
                  value={draft.cron}
                />
              </FormPart>
              <FormPart title="How long to keep them">
                <div className="formGrid">
                  {number("keepDays", "Keep for", "days")}
                  {number("keepNewest", "Always keep the newest", "backups")}
                </div>
              </FormPart>
              <RunOptionsField
                onChange={change}
                options={draft}
                problems={shown}
                trigger="cron"
              >
                <Field
                  error={shown.label}
                  hint="A note stored with the plan; it changes nothing"
                  label="Label"
                  optional
                >
                  <TextInput
                    autoComplete="off"
                    onChange={(event) => change({ label: event.target.value })}
                    value={draft.label}
                  />
                </Field>
              </RunOptionsField>
            </div>
          </div>
          {review.error && (
            <Notice
              title={
                opened.base
                  ? "The changes could not be reviewed"
                  : "The plan could not be reviewed"
              }
              tone="bad"
            >
              {review.error}
            </Notice>
          )}
        </form>
      </Sheet>
      <PlanReview base={opened.base} review={review} />
    </>
  );
}

function startDraft(
  base: BackupPolicyRecord | null,
  copyOf: BackupPolicyRecord | undefined,
  servers: string,
): PlanDraft {
  if (base) return draftFromPlan(base);
  // A copy is made to be changed, so it does not start by itself.
  return copyOf
    ? { ...draftFromPlan(copyOf), enabled: false, name: `${copyOf.name} copy` }
    : { ...NEW_PLAN, servers };
}
