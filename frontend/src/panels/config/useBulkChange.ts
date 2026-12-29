import { useEffect, useRef, useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import {
  buildPrivilegeAssertion,
  canonicalDbPrivilegeIntent,
} from "../../privilege";
import { serverCount } from "../../runTargets";
import type {
  ApplyRuntimeConfigBulkOverrideResponse,
  RuntimeConfigBulkOverridePreview,
} from "../../types";
import { bulkReview, samePreview, type BulkReview } from "./bulkReview";
import { configErrorText } from "./configErrors";
import { findBlockers, mayBeOneServer, type Blocker } from "./findBlockers";

export type BulkChange = {
  expression: string;
  patch: string;
  /** What the change is called in history when nobody leaves a note. */
  reason: string | null;
};

export type BulkChangeReviewData = {
  change: BulkChange;
  preview: RuntimeConfigBulkOverridePreview;
  summary: BulkReview;
};

/**
 * One change of agent settings for many servers. The control plane resolves
 * the servers once, for the review; the apply works on exactly those.
 */
export function useBulkChange(
  onApplied: (
    response: ApplyRuntimeConfigBulkOverrideResponse,
    summary: BulkReview,
  ) => void,
) {
  const { dashboard, privilege } = useConsole();
  const { applyRuntimeConfigBulkOverride, previewRuntimeConfigBulkOverride } =
    dashboard;
  const [review, setReview] = useState<BulkChangeReviewData | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [error, setError] = useState<{
    /** The change that failed, when one of its servers may be the reason. */
    blocked: BulkChange | null;
    text: string;
  } | null>(null);
  const [blockers, setBlockers] = useState<Blocker[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current = -1;
    },
    [],
  );

  /** Every edit makes an earlier review and its late answers worthless. */
  function reset() {
    generation.current += 1;
    setReview(null);
    setReviewing(false);
    setSearching(false);
    setError(null);
    setBlockers(null);
  }

  async function open(change: BulkChange) {
    reset();
    const current = generation.current;
    setReviewing(true);
    try {
      const preview = await previewRuntimeConfigBulkOverride({
        patch: change.patch,
        reason: change.reason,
        selector_expression: change.expression,
        target_client_ids: [],
      });
      if (current !== generation.current) return;
      if (preview.target_client_ids.length === 0) {
        throw new Error("No server matches this choice.");
      }
      const summary = bulkReview(preview);
      if (summary.unchanged.length === preview.targets.length) {
        throw new Error(
          preview.targets.length === 1
            ? "These settings are already saved for this server. Nothing would change."
            : "These settings are already saved for all selected servers. Nothing would change.",
        );
      }
      setApplyError(null);
      setNote("");
      setReview({ change, preview, summary });
    } catch (failure) {
      if (current !== generation.current) return;
      setError({
        blocked: mayBeOneServer(failure) ? change : null,
        text: configErrorText(failure),
      });
    } finally {
      if (current === generation.current) setReviewing(false);
    }
  }

  async function searchBlockers(clientIds: readonly string[]) {
    const change = error?.blocked;
    if (!change) return;
    const current = generation.current;
    setSearching(true);
    try {
      const found = await findBlockers(clientIds, (ids) =>
        previewRuntimeConfigBulkOverride({
          patch: change.patch,
          reason: change.reason,
          selector_expression: "",
          target_client_ids: ids,
        }),
      );
      if (current === generation.current) setBlockers(found);
    } catch (failure) {
      if (current === generation.current) {
        setError({ blocked: change, text: configErrorText(failure) });
      }
    } finally {
      if (current === generation.current) setSearching(false);
    }
  }

  async function apply() {
    if (!review) return;
    const { change, preview: shown, summary } = review;
    const ids = shown.target_client_ids;
    const reason = note.trim() || change.reason;
    setApplying(true);
    setApplyError(null);
    try {
      const material = await privilege.ensure(
        `to change settings on ${serverCount(summary.changing.length + summary.savedOnly.length)}`,
      );
      if (!material) return;
      const fresh = await previewRuntimeConfigBulkOverride({
        patch: change.patch,
        reason,
        selector_expression: change.expression,
        target_client_ids: ids,
      });
      if (!samePreview(shown, fresh)) {
        throw new Error(
          "One of these servers changed since you reviewed this. Close this and review it again.",
        );
      }
      const response = await applyRuntimeConfigBulkOverride({
        confirmed: true,
        patch: change.patch,
        preview_hash: shown.preview_hash,
        privilege_assertion: await buildPrivilegeAssertion({
          intent: canonicalDbPrivilegeIntent({
            action: "runtime_config.override.bulk_apply",
            confirmed: true,
            payloadHash: shown.preview_hash,
            resolvedTargets: ids,
            selectorExpression: change.expression || null,
            target: "runtime_config",
          }),
          privilegeMaterial: material,
        }),
        reason,
        selector_expression: change.expression,
        target_client_ids: ids,
      });
      setReview(null);
      onApplied(response, summary);
    } catch (failure) {
      setApplyError(configErrorText(failure));
    } finally {
      setApplying(false);
    }
  }

  return {
    apply,
    applyError,
    applying,
    blockers,
    close: () => setReview(null),
    error,
    note,
    open,
    reset,
    review,
    reviewing,
    searchBlockers,
    searching,
    setNote,
  };
}

export type BulkChangeFlow = ReturnType<typeof useBulkChange>;
