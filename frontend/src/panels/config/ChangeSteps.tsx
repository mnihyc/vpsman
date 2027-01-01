import { useEffect, useRef, useState } from "react";
import { NumberedTextarea } from "../../components/NumberedTextarea";
import { useConsole } from "../../console/ConsoleContext";
import type {
  ConfigurationBehavior,
  RuntimeConfigDispatchRecord,
} from "../../types";
import { Button, Field, Select } from "../../ui/controls";
import { LoadingRows, Notice } from "../../ui/display";
import { useLastOf } from "../../useLastOf";
import { BulkChangeProblem, BulkChangeReview } from "./BulkChangeReview";
import { BulkSettingsForm } from "./BulkSettingsForm";
import { configErrorText } from "./configErrors";
import { withoutServers } from "./findBlockers";
import { PresetChangeReview } from "./PresetChangeReview";
import { behaviorDetail, behaviorLabel, BEHAVIORS } from "./presetDefinitions";
import { PresetPicker } from "./PresetPicker";
import { ReviewFoot } from "./ReviewFoot";
import {
  bulkEditProblems,
  bulkPatch,
  type BulkEdit,
} from "./settingsChange";
import {
  TemplateForm,
  templateChoice,
  templateProblems,
  type TemplateChoice,
} from "./TemplateForm";
import { useBulkChange, type BulkChangeFlow } from "./useBulkChange";
import { sameChoice, usePresetChange } from "./usePresetChange";

export type ChangeStepProps = {
  /** Servers the choice matches right now, as far as the console can tell. */
  clientIds: readonly string[];
  expression: string;
  onDraft: (draft: boolean) => void;
  onSaved: (
    title: string,
    changing: string[],
    outcomes: RuntimeConfigDispatchRecord[],
  ) => void;
  onServers: (expression: string) => void;
  /** Marks the servers field and answers false while the choice is unusable. */
  serversReady: () => boolean;
};

/** A review belongs to one choice of servers; another choice ends it. */
export function useResetWith(expression: string, reset: () => void): void {
  const latest = useRef(reset);
  latest.current = reset;
  useEffect(() => latest.current(), [expression]);
}

/** The review of one patch for one choice of servers. */
function useBulkStep(
  { expression, onSaved }: Pick<ChangeStepProps, "expression" | "onSaved">,
  patch = "",
): BulkChangeFlow {
  const flow = useBulkChange((response, summary) =>
    onSaved("Settings saved", summary.changing, response.sync),
  );
  useResetWith(JSON.stringify([expression, patch]), flow.reset);
  return flow;
}

/** What went wrong, and the review once nothing did. */
function BulkOutcome({
  clientIds,
  expression,
  flow,
  onServers,
}: Pick<ChangeStepProps, "clientIds" | "expression" | "onServers"> & {
  flow: BulkChangeFlow;
}) {
  return (
    <>
      <BulkChangeProblem
        clientIds={clientIds}
        flow={flow}
        onLeaveOut={(ids) => onServers(withoutServers(expression, ids))}
      />
      <BulkChangeReview flow={flow} />
    </>
  );
}

export function SettingsStep({
  edits,
  onEdits,
  ...props
}: Omit<ChangeStepProps, "onDraft"> & {
  edits: readonly BulkEdit[];
  onEdits: (edits: BulkEdit[]) => void;
}) {
  const { clientIds, expression, serversReady } = props;
  const patch = bulkPatch(edits);
  const flow = useBulkStep(props, patch);
  const [tried, setTried] = useState(false);

  function review() {
    const ready = serversReady();
    setTried(true);
    if (
      !ready ||
      edits.length === 0 ||
      Object.keys(bulkEditProblems(edits)).length > 0
    ) {
      return;
    }
    void flow.open({ expression, patch, reason: null });
  }

  return (
    <>
      <BulkSettingsForm edits={edits} onChange={onEdits} showProblems={tried} />
      <BulkOutcome {...props} flow={flow} />
      <ReviewFoot
        busy={flow.reviewing}
        onReview={review}
        problem={tried && edits.length === 0 ? "Choose a setting first" : null}
        servers={clientIds.length}
      />
    </>
  );
}

export function PresetStep({
  clientIds,
  expression,
  onDraft,
  onSaved,
  serversReady,
  startWith,
}: ChangeStepProps & {
  /** The preset somebody came here with. */
  startWith: string | null;
}) {
  const { dashboard } = useConsole();
  const [chosen, setChosen] = useState<{
    behavior: ConfigurationBehavior;
    presetId: string | null;
  } | null>(null);
  // The list of presets may arrive after this page has opened.
  const given = dashboard.configurationPresets.find(
    (preset) => preset.id === startWith,
  );
  const { behavior, presetId } = chosen ?? {
    behavior: given?.behavior ?? "host_metrics",
    presetId: given?.id ?? null,
  };
  const flow = usePresetChange((response) =>
    onSaved(
      "Preset saved",
      response.targets
        .filter((target) => !sameChoice(target))
        .map((target) => target.client_id),
      response.sync,
    ),
  );
  useResetWith(expression, flow.reset);
  const lastOf = useLastOf(presetId, behavior);

  function choose(next: ConfigurationBehavior, id: string | null) {
    flow.reset();
    setChosen({ behavior: next, presetId: id });
    onDraft(id !== null);
  }

  // Before that, the form would show another choice than the one asked for.
  if (dashboard.configurationPresetsLoadedAt === null) {
    return dashboard.configurationPresetsError ? (
      <Notice
        action={
          <Button
            busy={dashboard.configurationPresetsLoading}
            onClick={() => void dashboard.loadConfigurationPresets()}
            size="sm"
          >
            Try again
          </Button>
        }
        title="The presets cannot be loaded"
        tone="bad"
      >
        {dashboard.configurationPresetsError}
      </Notice>
    ) : (
      <LoadingRows label="Loading presets" rows={4} />
    );
  }

  return (
    <>
      {startWith && !given && !chosen && (
        <Notice title="That preset no longer exists" tone="warn">
          Choose another one.
        </Notice>
      )}
      <Field hint={behaviorDetail(behavior)} label="How servers handle">
        <Select
          onChange={(event) =>
            choose(
              event.target.value as ConfigurationBehavior,
              lastOf(event.target.value) ?? null,
            )
          }
          options={BEHAVIORS.map((value) => ({
            label: behaviorLabel(value),
            value,
          }))}
          value={behavior}
        />
      </Field>
      <PresetPicker
        behavior={behavior}
        loading={dashboard.configurationPresetsLoading}
        onChange={(id) => choose(behavior, id)}
        presets={dashboard.configurationPresets}
        value={presetId}
      />
      {flow.reviewError && (
        <Notice title="The change cannot be reviewed" tone="bad">
          {flow.reviewError}
        </Notice>
      )}
      <PresetChangeReview flow={flow} />
      <ReviewFoot
        busy={flow.reviewing}
        onReview={() => {
          if (serversReady()) void flow.open({ behavior, expression, presetId });
        }}
        problem={null}
        servers={clientIds.length}
      />
    </>
  );
}

export function TemplateStep(props: ChangeStepProps) {
  const { dashboard } = useConsole();
  const { clientIds, expression, onDraft, serversReady } = props;
  const flow = useBulkStep(props);
  const [choice, setChoice] = useState<TemplateChoice>(() =>
    templateChoice(undefined),
  );
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filling, setFilling] = useState(false);
  const generation = useRef(0);
  const template = dashboard.runtimeConfigPatchGenerators.find(
    (entry) => entry.id === choice.id,
  );
  useResetWith(expression, () => {
    generation.current += 1;
    setFilling(false);
    setError(null);
  });

  function change(next: TemplateChoice) {
    generation.current += 1;
    flow.reset();
    setFilling(false);
    setError(null);
    setChoice(next);
    onDraft(next.id !== null);
  }

  async function review() {
    const ready = serversReady();
    setTried(true);
    setError(null);
    if (
      !ready ||
      !template ||
      Object.keys(templateProblems(template, choice.values)).length > 0
    ) {
      return;
    }
    const current = ++generation.current;
    setFilling(true);
    try {
      const filled = await dashboard.renderRuntimeConfigPatchGenerator(
        template.id,
        { values: choice.values },
      );
      // An edit in the meantime makes this answer worthless.
      if (current !== generation.current) return;
      await flow.open({ expression, patch: filled.toml, reason: template.name });
    } catch (failure) {
      if (current === generation.current) setError(configErrorText(failure));
    } finally {
      if (current === generation.current) setFilling(false);
    }
  }

  return (
    <>
      <TemplateForm choice={choice} onChange={change} showProblems={tried} />
      {error && (
        <Notice title="The template cannot be used" tone="bad">
          {error}
        </Notice>
      )}
      <BulkOutcome {...props} flow={flow} />
      <ReviewFoot
        busy={filling || flow.reviewing}
        onReview={() => void review()}
        problem={tried && !template ? "Choose a template first" : null}
        servers={clientIds.length}
      />
    </>
  );
}

export function TextStep({
  onText,
  text,
  ...props
}: Omit<ChangeStepProps, "onDraft"> & {
  onText: (text: string) => void;
  text: string;
}) {
  const { clientIds, expression, serversReady } = props;
  const [tried, setTried] = useState(false);
  const patch = text.trim();
  const flow = useBulkStep(props, patch);
  return (
    <>
      <Field
        error={tried && !patch ? "Enter at least one line" : null}
        hint={
          <>
            One line per setting, for example{" "}
            <code>network.latency_down_windows = 5</code>, or a section such as{" "}
            <code>[network]</code> with its settings below. A minus goes back to
            the default: <code>-telemetry_interval_secs</code>.
          </>
        }
        label="Changes as text"
      >
        <NumberedTextarea
          onChange={(event) => onText(event.target.value)}
          rows={Math.min(24, Math.max(8, text.split("\n").length + 1))}
          spellCheck={false}
          value={text}
        />
      </Field>
      <BulkOutcome {...props} flow={flow} />
      <ReviewFoot
        busy={flow.reviewing}
        onReview={() => {
          const ready = serversReady();
          setTried(true);
          if (ready && patch) {
            void flow.open({ expression, patch, reason: null });
          }
        }}
        problem={null}
        servers={clientIds.length}
      />
    </>
  );
}
