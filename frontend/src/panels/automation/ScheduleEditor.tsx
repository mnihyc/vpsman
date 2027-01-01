import { useRef, useState, type FormEvent } from "react";
import { ServerPicker } from "../../components/ServerPicker";
import { useInitialServers } from "../../console/useScopedServers";
import { useConsole } from "../../console/ConsoleContext";
import { useDiscard } from "../../hooks/useDiscard";
import { useSaveReview } from "../../hooks/useSaveReview";
import { useServerResolution } from "../../hooks/useServerResolution";
import {
  createScheduleRequest,
  draftChanged,
  draftFromSchedule,
  freezeSchedule,
  NEW_SCHEDULE,
  scheduleDraftProblems,
  signScheduleSave,
  updateScheduleRequest,
  type ScheduleDraft,
} from "../../schedules/scheduleDraft";
import type { ScheduleRecord } from "../../types";
import { Button, Checkbox, Field, TextInput } from "../../ui/controls";
import { Notice } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { focusFirstMistake } from "../../ui/firstMistake";
import { CommandField } from "./CommandField";
import { FormPart } from "./FormPart";
import { RunOptionsField } from "./RunOptions";
import { SavedServersNote, serversProblem } from "./SavedServersNote";
import { ScheduleReview } from "./ScheduleReview";
import { TriggerField } from "./TriggerField";

/**
 * Creates or changes a schedule in a sheet over the page it was opened from.
 * `initial` fills in what is already known, such as a saved command.
 */
export function ScheduleEditor({
  base = null,
  copyOf,
  initial,
  oneOffOptions = false,
  onClose,
  onSaved = onClose,
}: {
  /** The schedule being changed. */
  base?: ScheduleRecord | null;
  /** The schedule a new one starts from. */
  copyOf?: ScheduleRecord;
  initial?: Partial<ScheduleDraft>;
  oneOffOptions?: boolean;
  onClose: () => void;
  /** Where a saved one leads, when that is not where closing does. */
  onSaved?: () => void;
}) {
  const { dashboard, permissions } = useConsole();
  const servers = useInitialServers();
  // The list keeps refreshing behind the sheet; the editor does not. A change
  // somebody else made meanwhile is refused by the control plane.
  const [opened] = useState(() => ({
    base,
    draft: startDraft(
      base,
      copyOf,
      servers ? { servers, ...initial } : initial,
    ),
    kept: (base ?? copyOf)?.operation ?? null,
  }));
  const [draft, setDraft] = useState<ScheduleDraft>(opened.draft);
  const [attempted, setAttempted] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const resolution = useServerResolution(draft.servers);
  const problems = scheduleDraftProblems(draft, {
    kept: opened.kept,
    mayUseAlerts: permissions.manageAlertSchedules,
    serversProblem: serversProblem(draft, opened.base, resolution),
    templates: dashboard.commandTemplates,
  });
  const shown = attempted ? problems : {};

  const review = useSaveReview({
    freeze: () =>
      freezeSchedule(draft, {
        base: opened.base,
        kept: opened.kept,
        previewAlertCommand: dashboard.previewEventScheduleTemplate,
        resolveServers: dashboard.resolveJobTargets,
        templates: dashboard.commandTemplates,
      }),
    onSaved,
    save: async (snapshot, privilegeMaterial) => {
      const assertion = await signScheduleSave(snapshot, privilegeMaterial);
      return snapshot.scheduleId
        ? dashboard.updateSchedule(
            snapshot.scheduleId,
            updateScheduleRequest(snapshot, assertion),
          )
        : dashboard.createSchedule(createScheduleRequest(snapshot, assertion));
    },
    savedText: (snapshot) =>
      snapshot.scheduleId ? "Schedule saved" : "Schedule created",
    unlockReason: "to save this schedule",
  });

  const changed = draftChanged(draft, opened.draft);
  const discard = useDiscard({
    detail: opened.base ? "The saved schedule stays as it is." : undefined,
    // On its way it is not unsaved any more; if it fails, a message says so.
    dirty: changed && review.step !== "saving",
    title: opened.base ? "Discard your changes?" : "Discard this schedule?",
    unsaved: "This schedule has not been saved.",
  });

  function change(next: Partial<ScheduleDraft>) {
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
              form="schedule-form"
              type="submit"
              variant="primary"
            >
              {opened.base ? "Review changes" : "Review schedule"}
            </Button>
          </>
        }
        keepOnOutsideClick
        onClose={() => void close()}
        open
        size="xl"
        title={opened.base ? `Edit ${opened.base.name}` : "New schedule"}
      >
        <form
          className="autoForm"
          id="schedule-form"
          noValidate
          onSubmit={submit}
          ref={formRef}
        >
          <Field error={shown.name} label="Name">
            <TextInput
              autoComplete="off"
              autoFocus={!opened.base}
              maxLength={120}
              onChange={(event) => change({ name: event.target.value })}
              value={draft.name}
            />
          </Field>
          <div className="autoColumns">
            <div>
              <FormPart title="When">
                <TriggerField
                  draft={draft}
                  error={shown.when}
                  onChange={change}
                />
              </FormPart>
              <FormPart title="What to run">
                <CommandField
                  draft={draft}
                  error={shown.what}
                  kept={opened.kept}
                  onChange={change}
                  templates={dashboard.commandTemplates}
                  templatesTruncated={dashboard.commandTemplatesTruncated}
                />
              </FormPart>
            </div>
            <div>
              <FormPart title="Where">
                {oneOffOptions && draft.trigger === "cron" && (
                  <Notice tone="info">
                    Timed runs use all the servers you save here together.
                    Stages and skipping offline servers apply only to the
                    one-off run.
                  </Notice>
                )}
                <ServerPicker
                  error={shown.servers}
                  onChange={(servers) => change({ servers })}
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
              </FormPart>
              <div className="autoFormPart">
                <RunOptionsField
                  onChange={change}
                  options={draft}
                  problems={shown}
                  timeLimit={{
                    onChange: (timeLimitSecs) => change({ timeLimitSecs }),
                    value: draft.timeLimitSecs,
                  }}
                  trigger={draft.trigger}
                />
              </div>
            </div>
          </div>
          {review.error && <Notice tone="bad">{review.error}</Notice>}
        </form>
      </Sheet>
      <ScheduleReview base={opened.base} review={review} />
    </>
  );
}

function startDraft(
  base: ScheduleRecord | null,
  copyOf: ScheduleRecord | undefined,
  initial: Partial<ScheduleDraft> | undefined,
): ScheduleDraft {
  if (base) return draftFromSchedule(base);
  if (copyOf) {
    return {
      ...draftFromSchedule(copyOf),
      enabled: false,
      name: `${copyOf.name} copy`,
    };
  }
  return { ...NEW_SCHEDULE, ...initial };
}
