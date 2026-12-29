import { useEffect, useRef, useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import {
  buildPrivilegeAssertion,
  canonicalDbPrivilegeIntent,
} from "../../privilege";
import { serverCount } from "../../runTargets";
import type {
  ApplyConfigurationSourceOverrideResponse,
  ConfigurationBehavior,
  ConfigurationSourceOverridePreview,
  ConfigurationSourceOverrideRequest,
} from "../../types";
import { configErrorText } from "./configErrors";

export type PresetChange = {
  behavior: ConfigurationBehavior;
  /** Servers named one by one. */
  clientIds?: readonly string[];
  /** Servers found by an expression. Both together are combined. */
  expression?: string;
  /** Null goes back to the default preset. */
  presetId: string | null;
};

export type PresetReview = {
  /** Sends the same settings again on purpose. */
  again: boolean;
  preview: ConfigurationSourceOverridePreview;
  request: ConfigurationSourceOverrideRequest;
};

/** From choosing a preset to the review and the signed apply, for any number of servers. */
export function usePresetChange(
  onApplied: (response: ApplyConfigurationSourceOverrideResponse) => void,
) {
  const { dashboard, privilege } = useConsole();
  const { name } = useServers();
  const [review, setReview] = useState<PresetReview | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current = -1;
    },
    [],
  );

  /** Late answers for an older choice must not open a review. */
  function reset() {
    generation.current += 1;
    setReviewing(false);
    setReviewError(null);
    setReview(null);
  }

  async function open(change: PresetChange, { again = false } = {}) {
    const current = ++generation.current;
    setReviewing(true);
    setReviewError(null);
    try {
      const request: ConfigurationSourceOverrideRequest = {
        action: change.presetId ? "set" : "reset",
        behavior: change.behavior,
        preset_id: change.presetId,
        selector_expression: change.expression?.trim() ?? "",
        target_client_ids: [...new Set(change.clientIds ?? [])].sort(),
      };
      const preview =
        await dashboard.previewConfigurationSourceOverride(request);
      if (current !== generation.current) return;
      if (preview.target_count === 0) {
        throw new Error("No server matches this choice.");
      }
      if (!again && preview.targets.every(sameChoice)) {
        throw new Error(
          preview.target_count === 1
            ? `${name(preview.targets[0].client_id)} already uses this. Nothing would change.`
            : "All of these servers already use this. Nothing would change.",
        );
      }
      setApplyError(null);
      setReview({
        again,
        preview,
        request: { ...request, selector_expression: preview.selector_expression },
      });
    } catch (error) {
      if (current === generation.current) setReviewError(configErrorText(error));
    } finally {
      if (current === generation.current) setReviewing(false);
    }
  }

  async function apply() {
    if (!review) return;
    const { preview, request } = review;
    const targets = preview.targets.map((target) => target.client_id);
    setApplying(true);
    setApplyError(null);
    try {
      const material = await privilege.ensure(
        `to change ${targets.length === 1 ? name(targets[0]) : serverCount(targets.length)}`,
      );
      if (!material) return;
      const response = await dashboard.applyConfigurationSourceOverride({
        ...request,
        preview_hash: preview.preview_hash,
        privilege_assertion: await buildPrivilegeAssertion({
          intent: canonicalDbPrivilegeIntent({
            action: "configuration_source_override.apply",
            confirmed: true,
            payloadHash: preview.preview_hash,
            resolvedTargets: targets,
            selectorExpression: request.selector_expression || null,
            target:
              request.action === "set"
                ? `configuration_preset:${request.preset_id}`
                : `configuration_behavior:${request.behavior}`,
          }),
          privilegeMaterial: material,
        }),
        target_client_ids: targets,
      });
      setReview(null);
      onApplied(response);
    } catch (error) {
      setApplyError(configErrorText(error));
    } finally {
      setApplying(false);
    }
  }

  return {
    apply,
    applyError,
    applying,
    close: () => setReview(null),
    open,
    reset,
    review,
    reviewError,
    reviewing,
  };
}

export type PresetChangeFlow = ReturnType<typeof usePresetChange>;

export function sameChoice(
  target: ConfigurationSourceOverridePreview["targets"][number],
): boolean {
  return (
    target.before_preset_id === target.after_preset_id &&
    target.before_origin === target.after_origin
  );
}
