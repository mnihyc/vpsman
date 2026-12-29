import { useCallback, useMemo, useRef, useState } from "react";
import { useConsole } from "../../../console/ConsoleContext";
import type {
  PortForwardMutationResponse,
  PortForwardRuleInput,
  PortForwardRuleRecord,
} from "../../../types";
import {
  buildForwardRequest,
  draftOfRule,
  forwardProblems,
  suggestedRuleName,
  type ForwardDraft,
  type ForwardField,
} from "./forwardDraft";
import { forwardRefusal } from "./forwardErrors";
import { useTargetLookup } from "./useTargetLookup";

/** The exact request that was shown. Nothing is built again when it is sent. */
export type ForwardReviewState = {
  clientId: string;
  request: PortForwardRuleInput;
};

export const forwardFieldId = (field: ForwardField) => `forward-${field}`;

/**
 * State of the rule editor. `editing` is the rule as it was when the editor
 * opened: saving is refused if somebody changed it since, and the draft stays.
 */
export function useForwardEditor({
  editing,
  initial,
  onSaved,
}: {
  editing: PortForwardRuleRecord | null;
  initial: ForwardDraft;
  onSaved: (response: PortForwardMutationResponse) => void;
}) {
  const { dashboard } = useConsole();
  const { createPortForwardRule, portForwardRules, updatePortForwardRule } =
    dashboard;
  const [draft, setDraft] = useState(initial);
  const [touched, setTouched] = useState(false);
  const [tried, setTried] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [review, setReview] = useState<ForwardReviewState | null>(null);
  const [saving, setSaving] = useState(false);
  const [refusal, setRefusal] = useState<ReturnType<
    typeof forwardRefusal
  > | null>(null);
  // The name follows the ports until somebody types or clears it.
  const nameTyped = useRef(initial.name !== "");
  const rules = useRef(portForwardRules);
  rules.current = portForwardRules;

  const merge = useCallback((patch: Partial<ForwardDraft>) => {
    setReview(null);
    setRefusal(null);
    setTouched(true);
    if ("name" in patch) nameTyped.current = true;
    setDraft((current) => {
      const next = { ...current, ...patch };
      return nameTyped.current
        ? next
        : { ...next, name: suggestedRuleName(next, rules.current) };
    });
  }, []);
  const lookup = useTargetLookup(draft, merge);
  const { cancel: cancelLookup } = lookup;
  const change = useCallback(
    (patch: Partial<ForwardDraft>) => {
      // The answer for another name, or another kind of rule, is void.
      if ("mode" in patch || "targetInput" in patch) cancelLookup();
      merge(patch);
    },
    [cancelLookup, merge],
  );

  const problems = useMemo(() => forwardProblems(draft), [draft]);
  const problemAt = (field: ForwardField) =>
    refusal?.field === field
      ? refusal.message
      : tried
        ? problems.find((problem) => problem.field === field)?.message
        : undefined;
  const waitReason = lookup.busy
    ? "The name is still being looked up"
    : choosing
      ? "Choose the addresses first, or cancel the choice"
      : null;

  const requestFor = (value: ForwardDraft, enabled: boolean) =>
    buildForwardRequest(value, {
      confirmed: enabled || (editing?.enabled ?? false),
      enabled,
      hadPool: Boolean(editing?.pool),
    });
  const unchanged = (enabled: boolean) => {
    if (!editing || enabled !== editing.enabled || problems.length > 0) {
      return false;
    }
    return (
      JSON.stringify(requestFor(draft, enabled)) ===
      JSON.stringify(requestFor(draftOfRule(editing), enabled))
    );
  };

  async function send({ clientId, request }: ForwardReviewState) {
    if (saving) return;
    setSaving(true);
    setRefusal(null);
    try {
      const response = editing
        ? await updatePortForwardRule(editing.id, {
            ...request,
            expected_revision: editing.revision,
          })
        : await createPortForwardRule({ ...request, client_id: clientId });
      setTouched(false);
      setReview(null);
      onSaved(response);
    } catch (error) {
      setRefusal(forwardRefusal(error));
    } finally {
      setSaving(false);
    }
  }

  function startSave(enabled: boolean) {
    if (waitReason || saving) return;
    setTried(true);
    setRefusal(null);
    if (problems.length > 0) {
      // Some problems only have a place on the page once they are shown.
      window.requestAnimationFrame(() =>
        window.requestAnimationFrame(() => {
          const field = document.getElementById(
            forwardFieldId(problems[0].field),
          );
          field?.scrollIntoView({ block: "center" });
          field?.focus({ preventScroll: true });
        }),
      );
      return;
    }
    const next = {
      clientId: draft.clientId,
      request: requestFor(draft, enabled),
    };
    // A rule that is off, and was off, concerns no server yet.
    if (next.request.confirmed) setReview(next);
    else void send(next);
  }

  return {
    change,
    closeReview: () => setReview(null),
    dirty: touched && !unchanged(editing?.enabled ?? false),
    draft,
    editing,
    lookup,
    problemAt,
    problemCount: tried ? problems.length : 0,
    refusal,
    review,
    save: () => {
      if (review) void send(review);
    },
    saving,
    setChoosing,
    startSave,
    unchanged,
    waitReason,
  };
}

export type ForwardEditorState = ReturnType<typeof useForwardEditor>;
