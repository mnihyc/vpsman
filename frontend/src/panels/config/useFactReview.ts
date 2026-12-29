import { useEffect, useRef, useState } from "react";
import { configErrorText } from "./configErrors";
import {
  reviewChanges,
  reviewFactChange,
  reviewProblems,
  saveFactChange,
  type FactChange,
  type FactReview,
  type FactReviewRow,
} from "./trafficFacts";
import { useFactApi } from "./useServerFacts";

/** The same facts for many servers: always reviewed before they are saved. */
export function useFactReview(onSaved: (servers: number) => void) {
  const api = useFactApi();
  const [review, setReview] = useState<FactReview | null>(null);
  const [refused, setRefused] = useState<FactReviewRow[]>([]);
  const [reviewing, setReviewing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current = -1;
    },
    [],
  );

  function reset() {
    generation.current += 1;
    setReview(null);
    setReviewing(false);
    setRefused([]);
    setError(null);
  }

  async function open(expression: string, change: FactChange) {
    reset();
    const current = generation.current;
    setReviewing(true);
    try {
      const next = await reviewFactChange(api, expression, change);
      if (current !== generation.current) return;
      if (next.matchedServers === 0) {
        throw new Error("No server matches this choice.");
      }
      const problems = reviewProblems(next);
      if (problems.length > 0) {
        setRefused(problems);
        return;
      }
      if (next.rows.length === 0) {
        throw new Error(
          "These servers already have these values. Nothing would change.",
        );
      }
      setSaveError(null);
      setReview(next);
    } catch (failure) {
      if (current === generation.current) setError(configErrorText(failure));
    } finally {
      if (current === generation.current) setReviewing(false);
    }
  }

  async function save() {
    if (!review) return;
    setSaving(true);
    setSaveError(null);
    try {
      await saveFactChange(api, review);
      const servers = new Set(
        reviewChanges(review).map((row) => row.clientId),
      ).size;
      setReview(null);
      onSaved(servers);
    } catch (failure) {
      setSaveError(configErrorText(failure));
    } finally {
      setSaving(false);
    }
  }

  return {
    close: () => setReview(null),
    error,
    open,
    refused,
    reset,
    review,
    reviewing,
    save,
    saveError,
    saving,
  };
}

export type FactReviewFlow = ReturnType<typeof useFactReview>;
