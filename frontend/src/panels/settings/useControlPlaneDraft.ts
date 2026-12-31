import { useEffect, useMemo, useRef, useState } from "react";
import { useHistoryEntryState } from "../../historyEntryState";
import { useConsole } from "../../console/ConsoleContext";
import {
  buildPrivilegeAssertion,
  canonicalDbPrivilegeIntent,
  textPayloadHashHex,
  type PrivilegeMaterial,
} from "../../privilege";
import type { JsonValue, SuiteConfigValidationRecord } from "../../types";
import { toast } from "../../ui/display";
import { configErrorText } from "../config/configErrors";
import { getAtPath, splitPath } from "../config/jsonPaths";
import { settingProblem } from "../config/settingValues";
import {
  controlPlaneCombinedProblems,
  controlPlaneSetting,
  restartNeeded,
  serviceNames,
  type ControlPlaneService,
} from "./controlPlaneSettings";
import {
  editSuiteDocument,
  restoreSuiteValue,
  suiteDifferences,
  suiteTextProblem,
  suiteValues,
  type SuiteDifference,
} from "./suiteDocument";

const CHANGED_MEANWHILE =
  "Somebody else changed the file since you opened it. Close this and check your changes again.";
const NOT_READ_AGAIN =
  "The file could not be read again, so nobody knows whether it changed. Try again.";

type Draft = {
  /** The file these edits were made on. */
  base: string;
  /** Fields that are empty right now, which the file cannot express. */
  blank: readonly string[];
  keptComments: boolean;
  text: string;
};

export type ControlPlaneReview = {
  /** The version that was read, which the save must still find. */
  revision: string;
  changes: SuiteDifference[];
  keptComments: boolean;
  restart: ReadonlyMap<ControlPlaneService, string[]>;
  text: string;
};

export type ControlPlaneSaved = {
  /** The file was written, but its entry in Activity is incomplete. */
  auditIncomplete: boolean;
  changedKeys: string[];
  restart: ReadonlyMap<ControlPlaneService, string[]>;
};

/**
 * Edits of the control plane's own file. The API accepts whatever it is sent
 * last, so the file is read again before the review and before saving.
 */
export function useControlPlaneDraft() {
  const { dashboard, privilege } = useConsole();
  const { loadSuiteConfig, suiteConfig: config } = dashboard;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [review, setReview] = useState<ControlPlaneReview | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useHistoryEntryState<ControlPlaneSaved | null>(
    `settings.activation.${dashboard.operator?.id}`,
    // Opening the deployment drawer creates a history entry in this editor.
    // Carry worker and gateway steps along with the API's own startup check.
    (shown) => shown ?? null,
    Boolean(dashboard.operator),
  );
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current = -1;
    },
    [],
  );

  const current = config?.toml ?? "";
  const base = draft?.base ?? current;
  const text = draft?.text ?? base;
  const blank = draft?.blank ?? [];
  const textProblem = useMemo(() => suiteTextProblem(text), [text]);
  const values = useMemo(
    () => (textProblem ? {} : suiteValues(text)),
    [text, textProblem],
  );
  const savedValues = useMemo(
    () => (suiteTextProblem(base) ? {} : suiteValues(base)),
    [base],
  );
  const differences = useMemo(
    () => (textProblem ? [] : suiteDifferences(savedValues, values)),
    [savedValues, textProblem, values],
  );
  const edited = new Set([
    ...differences.map((change) => change.key),
    ...blank,
  ]);
  const changed = draft !== null;

  function wantedValue(key: string): JsonValue | null | undefined {
    if (blank.includes(key)) return null;
    return (
      getAtPath(values, splitPath(key)) ??
      controlPlaneSetting(key)?.defaultValue
    );
  }

  const problems: Record<string, string> = {};
  if (edited.size > 0 && !textProblem) {
    const combined = controlPlaneCombinedProblems(
      (key) => wantedValue(key) ?? undefined,
      config?.api_environment,
    );
    for (const key of edited) {
      const spec = controlPlaneSetting(key);
      const value = wantedValue(key);
      // Services read an empty text without a default like a missing one.
      const unset =
        !blank.includes(key) &&
        (getAtPath(values, splitPath(key)) === undefined ||
          (value === "" && spec?.defaultValue === undefined));
      const problem = !unset
        ? spec && settingProblem(spec, value ?? undefined)
        : spec?.required &&
          !config?.api_environment[key] &&
          `Enter a value. Without it ${serviceNames(spec.restart ?? [])} cannot start.`;
      const text = problem || combined[key];
      if (text) problems[key] = text;
    }
  }

  /** Every edit makes an earlier review and its late answers worthless. */
  function edit(next: Draft) {
    generation.current += 1;
    setReviewing(false);
    setReviewError(null);
    setReview(null);
    setDraft(next.text === next.base && next.blank.length === 0 ? null : next);
  }

  function change(
    key: string,
    update: () => { keptComments: boolean; text: string },
  ) {
    const result = update();
    edit({
      base,
      blank: blank.filter((entry) => entry !== key),
      keptComments:
        ((draft?.keptComments ?? true) && result.keptComments) ||
        result.text === base,
      text: result.text,
    });
  }

  /** Puts these edits into the file as it is now. */
  function takeOver() {
    let next = current;
    let keptComments = true;
    for (const difference of differences) {
      const result = editSuiteDocument(next, difference.key, difference.after);
      next = result.text;
      keptComments &&= result.keptComments;
    }
    edit({ base: current, blank, keptComments, text: next });
  }

  /** Comments or line order were changed as text, which `takeOver` drops. */
  function dropsText(): boolean {
    return (
      differences.reduce(
        (file, { after, key }) => editSuiteDocument(file, key, after).text,
        base,
      ) !== text
    );
  }

  function discard() {
    generation.current += 1;
    setReviewing(false);
    setReviewError(null);
    setReview(null);
    setDraft(null);
  }

  async function openReview() {
    const run = ++generation.current;
    setReviewing(true);
    setReviewError(null);
    try {
      const fresh = await loadSuiteConfig();
      if (run !== generation.current) return;
      if (!fresh) throw new Error(NOT_READ_AGAIN);
      // The page then shows by itself that there is a newer file.
      if (fresh.toml !== base) return;
      const answer = await dashboard.validateSuiteConfig(text);
      if (run !== generation.current) return;
      setSaveError(null);
      setReview({
        revision: fresh.revision,
        changes: differences,
        keptComments: draft?.keptComments ?? true,
        restart: restartsFor(differences, answer.validation),
        text,
      });
    } catch (failure) {
      if (run === generation.current) setReviewError(configErrorText(failure));
    } finally {
      if (run === generation.current) setReviewing(false);
    }
  }

  /**
   * Writes the reviewed file. An answer that got lost is looked up in the file
   * instead of being asked for again, also when an earlier try wrote it.
   */
  async function write(
    { revision, text: next }: ControlPlaneReview,
    material: PrivilegeMaterial,
  ) {
    const fresh = await loadSuiteConfig();
    if (!fresh) throw new Error(NOT_READ_AGAIN);
    if (fresh.toml === next) return fresh;
    if (fresh.revision !== revision) throw new Error(CHANGED_MEANWHILE);
    try {
      return await dashboard.updateSuiteConfig(
        next,
        await buildPrivilegeAssertion({
          intent: canonicalDbPrivilegeIntent({
            action: "suite_config.update",
            confirmed: true,
            payloadHash: await textPayloadHashHex(
              JSON.stringify([revision, await textPayloadHashHex(next)]),
            ),
            target: "suite_config",
          }),
          privilegeMaterial: material,
        }),
        revision,
      );
    } catch (failure) {
      const now = await loadSuiteConfig();
      if (now?.toml === next) return now;
      throw failure;
    }
  }

  async function save() {
    if (!review) return;
    setSaving(true);
    setSaveError(null);
    try {
      const material = await privilege.ensure("to change the control plane");
      if (!material) return;
      const answer = await write(review, material);
      const changedKeys = [
        ...new Set([
          ...(saved?.changedKeys ?? []),
          ...review.changes.map((change) => change.key),
        ]),
      ];
      const outcome = {
        changedKeys,
        auditIncomplete:
          ("audit_status" in answer &&
            answer.audit_status !== "applied_recorded") ||
          Boolean(saved?.auditIncomplete),
        restart: restartsFor(
          changedKeys.map((key) => ({ key })),
          answer.validation,
        ),
      };
      discard();
      if (
        outcome.auditIncomplete ||
        outcome.restart.size > 0 ||
        changedKeys.some((key) => config?.api_environment[key])
      ) {
        setSaved(outcome);
      } else {
        toast({
          detail: "Services read live settings on their next refresh.",
          title: "Settings saved",
        });
      }
    } catch (failure) {
      setSaveError(configErrorText(failure));
    } finally {
      setSaving(false);
    }
  }

  return {
    changed,
    config,
    closeReview: () => setReview(null),
    differences,
    discard,
    dismissSaved: () => setSaved(null),
    dropsText,
    edited,
    /** The file on the control plane is another one than these edits are for. */
    newer: changed && config !== null && current !== base,
    openReview: () => void openReview(),
    problems,
    review,
    reviewError,
    reviewing,
    save: () => void save(),
    saveError,
    saved,
    savedValue: (key: string) =>
      getAtPath(savedValues, splitPath(key)) ??
      controlPlaneSetting(key)?.defaultValue,
    saving,
    setText: (next: string) =>
      edit({ base, blank: [], keptComments: true, text: next }),
    setValue: (key: string, value: JsonValue | null) => {
      if (value === null) {
        edit({
          base,
          blank: [...new Set([...blank, key])],
          keptComments: draft?.keptComments ?? true,
          text,
        });
      } else change(key, () => editSuiteDocument(text, key, value));
    },
    takeOver,
    text,
    textProblem,
    undo: (key: string) =>
      change(key, () => restoreSuiteValue(text, base, key)),
    useDefault: (key: string) =>
      change(key, () => editSuiteDocument(text, key, undefined)),
    values,
    wantedValue,
  };
}

export type ControlPlaneDraft = ReturnType<typeof useControlPlaneDraft>;

/** Which services have to be restarted, and for which settings. */
export function restartsFor(
  changes: readonly Pick<SuiteDifference, "key">[],
  validation: SuiteConfigValidationRecord | null,
): ReadonlyMap<ControlPlaneService, string[]> {
  const services = new Map<ControlPlaneService, string[]>();
  for (const { key } of changes) {
    for (const service of restartNeeded(key, validation)) {
      services.set(service, [...(services.get(service) ?? []), key]);
    }
  }
  return services;
}
